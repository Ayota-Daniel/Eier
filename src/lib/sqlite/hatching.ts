import {
  applyHatchChange, emptyHatching, type HatchChange, type HatchClosure, type HatchCycle, type HatchEvent,
  type HatchMortality, type HatchTransfer, type NonHatched, type WaveHatching,
} from '../hatching';
import { utf8Size } from '../backupSize';
import { trackingToday, type Tracking } from '../tracking';
import { inTransaction, type BindValue, type SqlConnection } from './schema';

const dates = 'occurred_at AS occurredAt, note, created_at AS createdAt, updated_at AS updatedAt';
type WaveRow<T> = T & { waveId: string };
type ClosureRow = Omit<HatchClosure, 'nonHatched' | 'zeroConfirmed' | 'snapshot' | 'endCorrection'> & {
  known: 0 | 1; zeroConfirmed: 0 | 1; snapshot: string | null; endCorrection: string | null;
};

async function readCycles(db: SqlConnection, waveId?: string): Promise<WaveHatching[]> {
  const filter = waveId === undefined ? '' : ' WHERE wave_id = ?';
  const params = waveId === undefined ? [] : [waveId];
  const [transfers, events, mortalities, closures, eggs] = await Promise.all([
    db.getAllAsync<WaveRow<HatchTransfer>>(`SELECT wave_id AS waveId, mode, transferred_count AS count, ${dates} FROM wave_hatch_transfers${filter}`, ...params),
    db.getAllAsync<WaveRow<Omit<HatchEvent, 'afterTransfer'> & { afterTransfer: 0 | 1 }>>(`SELECT wave_id AS waveId,id,minute,hatched_alive_count AS alive,
      hatched_dead_count AS dead, after_transfer AS afterTransfer, ${dates} FROM wave_hatch_events${filter} ORDER BY occurred_at,minute,id`, ...params),
    db.getAllAsync<WaveRow<Omit<HatchMortality, 'afterSameDayHatches'> & { afterSameDayHatches: 0 | 1 }>>(`SELECT wave_id AS waveId,id,quantity AS count,
      after_same_day_hatches AS afterSameDayHatches, ${dates} FROM wave_hatch_mortalities${filter} ORDER BY occurred_at,id`, ...params),
    db.getAllAsync<WaveRow<ClosureRow>>(`SELECT wave_id AS waveId,id,actual_end AS actualEnd,closed_at AS closedAt,reopened_at AS reopenedAt,
      reopen_note AS reopenNote,note,completeness,non_hatched_known AS known,zero_confirmed AS zeroConfirmed,
      snapshot,end_correction AS endCorrection
      FROM wave_closures${filter} ORDER BY wave_id, position`, ...params),
    db.getAllAsync<NonHatched & { closureId: string }>(`SELECT closure_id AS closureId,category_key AS category,quantity AS count,e.note FROM wave_closure_eggs e
      JOIN wave_closures c ON c.id = e.closure_id${filter} ORDER BY category_key`, ...params),
  ]);
  const byWave = new Map<string, WaveHatching>();
  const byClosure = new Map<string, NonHatched[]>();
  function group(id: string) {
    const known = byWave.get(id);
    if (known) return known;
    const created = { waveId: id, ...emptyHatching() };
    byWave.set(id, created);
    return created;
  }
  for (const { waveId: id, ...transfer } of transfers) group(id).transfer = transfer;
  for (const { waveId: id, afterTransfer, ...entry } of events) group(id).events.push({ ...entry, afterTransfer: afterTransfer === 1 });
  for (const { waveId: id, afterSameDayHatches, ...entry } of mortalities) group(id).mortalities.push({ ...entry, afterSameDayHatches: afterSameDayHatches === 1 });
  for (const { closureId, ...entry } of eggs) {
    let list = byClosure.get(closureId);
    if (!list) {
      list = [];
      byClosure.set(closureId, list);
    }
    list.push(entry);
  }
  for (const { waveId: id, known, zeroConfirmed, snapshot, endCorrection, ...entry } of closures) {
    group(id).closures.push({
      ...entry, zeroConfirmed: zeroConfirmed === 1, nonHatched: known ? byClosure.get(entry.id) ?? [] : null,
      snapshot: snapshot === null ? null : JSON.parse(snapshot), endCorrection: endCorrection === null ? null : JSON.parse(endCorrection),
    });
  }
  return [...byWave.values()].sort((a, b) => a.waveId < b.waveId ? -1 : a.waveId > b.waveId ? 1 : 0);
}

async function readCycle(db: SqlConnection, waveId: string): Promise<HatchCycle> {
  const [found] = await readCycles(db, waveId);
  if (!found) return emptyHatching();
  const { transfer, events, mortalities, closures } = found;
  return { transfer, events, mortalities, closures };
}

const json = (value: object | null) => value === null ? null : JSON.stringify(value);

async function writeCycle(db: SqlConnection, id: string, before: HatchCycle, after: HatchCycle) {
  function values(record: HatchEvent | HatchMortality | HatchTransfer): BindValue[] {
    return [record.occurredAt, record.note, record.createdAt, record.updatedAt];
  }
  if (before.transfer !== after.transfer) {
    const entry = after.transfer;
    if (!entry) await db.runAsync('DELETE FROM wave_hatch_transfers WHERE wave_id = ?', id);
    else await db.runAsync(`INSERT INTO wave_hatch_transfers(wave_id,occurred_at,note,created_at,updated_at,mode,transferred_count) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(wave_id) DO UPDATE SET occurred_at=excluded.occurred_at,note=excluded.note,updated_at=excluded.updated_at,mode=excluded.mode,transferred_count=excluded.transferred_count`,
    id, ...values(entry), entry.mode, entry.count);
  }
  async function writeEvents<T extends HatchEvent | HatchMortality>(
    table: 'wave_hatch_events' | 'wave_hatch_mortalities', previous: T[], next: T[], fields: string[], entryValues: (entry: T) => BindValue[],
  ) {
    const ids = new Set(next.map((record) => record.id));
    const old = new Map(previous.map((record) => [record.id, record]));
    for (const entry of previous) {
      if (!ids.has(entry.id)) await db.runAsync(`DELETE FROM ${table} WHERE wave_id = ? AND id = ?`, id, entry.id);
    }
    const columns = ['occurred_at', 'note', 'created_at', 'updated_at', ...fields];
    for (const entry of next) {
      const match = old.get(entry.id);
      if (match === entry) continue;
      if (match) await db.runAsync(`UPDATE ${table} SET ${columns.map((column) => `${column}=?`).join(',')} WHERE wave_id=? AND id=?`,
        ...values(entry), ...entryValues(entry), id, entry.id);
      else await db.runAsync(`INSERT INTO ${table}(id,wave_id,${columns.join(',')}) VALUES (?,?,${columns.map(() => '?').join(',')})`,
        entry.id, id, ...values(entry), ...entryValues(entry));
    }
  }
  await writeEvents('wave_hatch_events', before.events, after.events, ['minute', 'hatched_alive_count', 'hatched_dead_count', 'after_transfer'],
    (entry) => [entry.minute, entry.alive, entry.dead, Number(entry.afterTransfer)]);
  await writeEvents('wave_hatch_mortalities', before.mortalities, after.mortalities, ['quantity', 'after_same_day_hatches'],
    (entry) => [entry.count, Number(entry.afterSameDayHatches)]);
  const oldClosures = new Map(before.closures.map((entry) => [entry.id, entry]));
  for (const [position, entry] of after.closures.entries()) {
    const previous = oldClosures.get(entry.id);
    if (previous === entry) continue;
    if (previous) {
      // Seules la réouverture et la correction de la fin réelle évoluent ; le bilan figé reste intact.
      await db.runAsync('UPDATE wave_closures SET reopened_at=?,reopen_note=?,end_correction=? WHERE wave_id=? AND id=?',
        entry.reopenedAt, entry.reopenNote, json(entry.endCorrection), id, entry.id);
    } else {
      await db.runAsync(`INSERT INTO wave_closures(id,wave_id,position,actual_end,closed_at,reopened_at,reopen_note,note,completeness,zero_confirmed,
        non_hatched_known,snapshot,end_correction) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, entry.id, id, position, entry.actualEnd, entry.closedAt,
      entry.reopenedAt, entry.reopenNote, entry.note, entry.completeness, Number(entry.zeroConfirmed), Number(entry.nonHatched !== null),
      json(entry.snapshot), json(entry.endCorrection));
      for (const egg of entry.nonHatched ?? []) {
        await db.runAsync('INSERT INTO wave_closure_eggs(closure_id,category_key,quantity,note) VALUES (?,?,?,?)', entry.id, egg.category, egg.count, egg.note);
      }
    }
  }
}

export function createHatchingRepository(db: SqlConnection, loadTracking: (id: string) => Promise<Tracking>, checkGrowth: (closing?: boolean) => Promise<void>,
  onChange: (id: string, change: HatchChange, next: HatchCycle, now: string) => Promise<void> = async () => undefined) {
  async function load(id: string) {
    const wave = await db.getFirstAsync<{ j0: string }>('SELECT j0 FROM incubation_waves WHERE id = ?', id);
    if (!wave) throw new Error('Cette vague n’existe plus.');
    const [cycle, tracking] = await Promise.all([readCycle(db, id), loadTracking(id)]);
    return { cycle, tracking, j0: wave.j0 };
  }
  return {
    load,
    readCycle: (id: string) => readCycle(db, id),
    readAll: () => readCycles(db),
    change: (id: string, change: HatchChange, entryId: string, now: string) => inTransaction(db, async () => {
      const { cycle, tracking, j0 } = await load(id);
      const next = applyHatchChange(cycle, tracking, change, entryId, now, { j0, today: trackingToday(new Date(now)) });
      await writeCycle(db, id, cycle, next);
      // Même transaction : une clôture refusée par le stock n’est pas enregistrée.
      await onChange(id, change, next, now);
      if (change.kind === 'close' || change.kind === 'reopen' || utf8Size(JSON.stringify(next)) > utf8Size(JSON.stringify(cycle))) {
        await checkGrowth(change.kind === 'close');
      }
      return load(id);
    }),
    async replaceAll(records: WaveHatching[]) {
      for (const table of ['wave_hatch_transfers', 'wave_hatch_events', 'wave_hatch_mortalities', 'wave_closures']) {
        await db.runAsync(`DELETE FROM ${table}`);
      }
      for (const record of records) await writeCycle(db, record.waveId, emptyHatching(), record);
    },
  };
}

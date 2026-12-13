import {
  applyTrackingChange, emptyTracking, type Assessment, type Discard, type Observation,
  type Tracking, type TrackingChange, type TrackingRecords, type WaveRecords,
} from '../tracking';
import { inTransaction, type BindValue, type SqlConnection } from './schema';

const common = 'id, wave_id AS waveId, stage_key AS stage, occurred_at AS occurredAt, created_at AS createdAt, updated_at AS updatedAt';
const tables = ['wave_assessments', 'egg_discard_events', 'wave_observations'] as const;

async function readRecords(db: SqlConnection, waveId?: string): Promise<WaveRecords[]> {
  const filter = waveId === undefined ? '' : ' WHERE wave_id = ?';
  const params = waveId === undefined ? [] : [waveId];
  const order = ' ORDER BY wave_id, occurred_at, id';
  const [assessments, discards, observations] = await Promise.all([
    db.getAllAsync<Assessment & { waveId: string }>(`SELECT ${common}, qualifying_count AS qualifyingCount, note FROM wave_assessments${filter}${order}`, ...params),
    db.getAllAsync<Discard & { waveId: string }>(`SELECT ${common}, category_key AS category, quantity, note FROM egg_discard_events${filter}${order}`, ...params),
    db.getAllAsync<Observation & { waveId: string }>(`SELECT ${common}, content FROM wave_observations${filter}${order}`, ...params),
  ]);
  const groups = new Map<string, WaveRecords>();
  function collect<K extends keyof TrackingRecords>(key: K, rows: (TrackingRecords[K][number] & { waveId: string })[]) {
    for (const { waveId, ...entry } of rows) {
      let group = groups.get(waveId);
      if (!group) {
        group = { waveId, assessments: [], discards: [], observations: [] };
        groups.set(waveId, group);
      }
      (group[key] as unknown[]).push(entry);
    }
  }
  collect('assessments', assessments);
  collect('discards', discards);
  collect('observations', observations);
  return [...groups.values()].sort((a, b) => a.waveId < b.waveId ? -1 : a.waveId > b.waveId ? 1 : 0);
}

async function load(db: SqlConnection, waveId: string): Promise<Tracking> {
  const wave = await db.getFirstAsync<{ initial_egg_count: number | null }>('SELECT initial_egg_count FROM incubation_waves WHERE id = ?', waveId);
  if (!wave) throw new Error('Cette vague n’existe plus.');
  const [records] = await readRecords(db, waveId);
  return records ? {
    initialEggCount: wave.initial_egg_count, assessments: records.assessments, discards: records.discards, observations: records.observations,
  } : emptyTracking(wave.initial_egg_count);
}

async function writeChanges(db: SqlConnection, waveId: string, before: TrackingRecords, after: TrackingRecords) {
  async function save<T extends Assessment | Discard | Observation>(
    table: typeof tables[number], entries: T[], previous: T[], columns: string[], fields: (entry: T) => BindValue[],
  ) {
    const old = new Map(previous.map((entry) => [entry.id, entry]));
    const retained = new Set(entries.map(({ id }) => id));
    for (const { id } of previous) {
      if (!retained.has(id)) await db.runAsync(`DELETE FROM ${table} WHERE wave_id = ? AND id = ?`, waveId, id);
    }
    const writable = ['stage_key', 'occurred_at', 'updated_at', ...columns];
    for (const entry of entries) {
      const match = old.get(entry.id);
      if (match === entry) continue;
      const params = [entry.stage, entry.occurredAt, entry.updatedAt, ...fields(entry)];
      if (match) {
        await db.runAsync(`UPDATE ${table} SET ${writable.map((column) => `${column} = ?`).join(', ')} WHERE wave_id = ? AND id = ?`,
          ...params, waveId, entry.id);
      } else {
        const insert = ['id', 'wave_id', 'created_at', ...writable];
        await db.runAsync(`INSERT INTO ${table} (${insert.join(', ')}) VALUES (${insert.map(() => '?').join(', ')})`,
          entry.id, waveId, entry.createdAt, ...params);
      }
    }
  }
  await save('wave_assessments', after.assessments, before.assessments, ['qualifying_count', 'note'], (item) => [item.qualifyingCount, item.note]);
  await save('egg_discard_events', after.discards, before.discards, ['category_key', 'quantity', 'note'], (item) => [item.category, item.quantity, item.note]);
  await save('wave_observations', after.observations, before.observations, ['content'], (item) => [item.content]);
}

export function createTrackingRepository(db: SqlConnection) {
  return {
    load: (waveId: string) => load(db, waveId),
    readAll: () => readRecords(db),
    async change(waveId: string, change: TrackingChange, id: string, now: string) {
      return inTransaction(db, async () => {
        const before = await load(db, waveId);
        const after = applyTrackingChange(before, change, id, now);
        if (change.kind === 'quantity') {
          await db.runAsync('UPDATE incubation_waves SET initial_egg_count = ? WHERE id = ?', after.initialEggCount, waveId);
        } else {
          await writeChanges(db, waveId, before, after);
        }
        return load(db, waveId);
      });
    },
    // Appelé dans la transaction de restauration, après la mise à jour des vagues parentes.
    async replaceAll(records: WaveRecords[]) {
      for (const table of tables) await db.runAsync(`DELETE FROM ${table}`);
      for (const group of records) await writeChanges(db, group.waveId, emptyTracking(), group);
    },
  };
}

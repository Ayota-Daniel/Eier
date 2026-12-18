import {
  balanceAt, checkDay, checkLabel, checkNote, checkQuantity, checkTimeline, entryOrigin, integrate, inventoryRemaining,
  ENTRY_TYPES, EXIT_TYPES, lotTotals, MOVEMENT_TYPES, planClosure, PRODUCTION_TYPES, StockError, validateStock, type ClosurePlan, type ClosurePlanInput, type EntryType,
  type ExitType, type LotTotals, type ProductionLink, type StockData, type StockInventory, type StockLot, type StockMeta, type StockMovement,
  type StockWave,
} from '../stock';
import { activeClosure, firstHatchDate, type HatchChange, type HatchCycle } from '../hatching';
import { SPECIES } from '../species';
import { trackingToday } from '../tracking';
import { inTransaction, type SqlConnection } from './schema';

const LOT = `SELECT id, species_id AS speciesId, origin, wave_id AS waveId, origin_date AS originDate, hatch_date AS hatchDate,
  label, note, created_at AS createdAt, archived_at AS archivedAt FROM stock_lots`;
const MOVEMENT = `SELECT id, seq, lot_id AS lotId, type, direction, quantity, effective_date AS effectiveDate, recorded_at AS recordedAt,
  note, wave_id AS waveId, closure_id AS closureId, corrects_id AS correctsId, inventory_id AS inventoryId FROM stock_movements`;
const LINK = 'SELECT wave_id AS waveId, lot_id AS lotId, state, closure_id AS closureId, quantity, updated_at AS updatedAt FROM stock_production_links';
const INVENTORY = `SELECT id, species_id AS speciesId, lot_id AS lotId, counted_on AS countedOn, recorded_at AS recordedAt,
  theoretical, observed, note FROM stock_inventories`;

/**
 * Vide le stock (restauration). Les clés `RESTRICT` sont vérifiées ligne par ligne : les
 * corrections (enfants) sont supprimées avant les mouvements qu’elles corrigent, puis les
 * mouvements avant les inventaires et les lots qu’ils référencent.
 */
async function deleteAllStock(db: SqlConnection) {
  await db.runAsync('DELETE FROM stock_production_links');
  await db.runAsync('DELETE FROM stock_movements WHERE corrects_id IS NOT NULL');
  await db.runAsync('DELETE FROM stock_movements');
  await db.runAsync('DELETE FROM stock_inventories');
  await db.runAsync('DELETE FROM stock_lots');
}

let counter = 0;
/** Identifiant stable, unique sur l’appareil (horodatage, compteur et aléa). */
export function newStockId(prefix: string): string {
  counter = (counter + 1) % 1_679_616;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36).padStart(4, '0')}${Math.floor(Math.random() * 46_656).toString(36)}`;
}

export async function readMeta(db: SqlConnection): Promise<StockMeta | null> {
  const row = await db.getFirstAsync<{ activatedAt: string | null; activationDay: string | null }>(
    'SELECT stock_activated_at AS activatedAt, stock_activation_day AS activationDay FROM app_metadata WHERE singleton = 1');
  return row?.activatedAt && row.activationDay ? { activatedAt: row.activatedAt, activationDay: row.activationDay } : null;
}

export async function readStock(db: SqlConnection): Promise<StockData> {
  const [meta, lots, movements, links, inventories] = await Promise.all([
    readMeta(db),
    db.getAllAsync<StockLot>(`${LOT} ORDER BY created_at, id`),
    db.getAllAsync<StockMovement>(`${MOVEMENT} ORDER BY seq`),
    db.getAllAsync<ProductionLink>(`${LINK} ORDER BY wave_id`),
    db.getAllAsync<StockInventory>(`${INVENTORY} ORDER BY recorded_at, id`),
  ]);
  return { meta, lots, movements, links, inventories };
}

async function insertLot(db: SqlConnection, lot: StockLot) {
  await db.runAsync(`INSERT INTO stock_lots(id,species_id,origin,wave_id,origin_date,hatch_date,label,note,created_at,archived_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, lot.id, lot.speciesId, lot.origin, lot.waveId, lot.originDate, lot.hatchDate, lot.label, lot.note, lot.createdAt, lot.archivedAt);
}

async function updateLot(db: SqlConnection, lot: StockLot) {
  await db.runAsync('UPDATE stock_lots SET hatch_date=?, label=?, note=?, archived_at=? WHERE id=?', lot.hatchDate, lot.label, lot.note, lot.archivedAt, lot.id);
}

async function insertMovement(db: SqlConnection, m: StockMovement) {
  await db.runAsync(`INSERT INTO stock_movements(id,seq,lot_id,type,direction,quantity,effective_date,recorded_at,note,wave_id,closure_id,corrects_id,inventory_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, m.id, m.seq, m.lotId, m.type, m.direction, m.quantity, m.effectiveDate, m.recordedAt, m.note,
  m.waveId, m.closureId, m.correctsId, m.inventoryId);
}

async function saveLink(db: SqlConnection, link: ProductionLink) {
  await db.runAsync(`INSERT INTO stock_production_links(wave_id,lot_id,state,closure_id,quantity,updated_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(wave_id) DO UPDATE SET lot_id=excluded.lot_id,state=excluded.state,closure_id=excluded.closure_id,
    quantity=excluded.quantity,updated_at=excluded.updated_at`, link.waveId, link.lotId, link.state, link.closureId, link.quantity, link.updatedAt);
}

async function insertInventory(db: SqlConnection, entry: StockInventory) {
  await db.runAsync(`INSERT INTO stock_inventories(id,species_id,lot_id,counted_on,recorded_at,theoretical,observed,note) VALUES (?,?,?,?,?,?,?,?)`,
    entry.id, entry.speciesId, entry.lotId, entry.countedOn, entry.recordedAt, entry.theoretical, entry.observed, entry.note);
}

async function nextSeq(db: SqlConnection): Promise<number> {
  return ((await db.getFirstAsync<{ seq: number | null }>('SELECT max(seq) AS seq FROM stock_movements'))?.seq ?? 0) + 1;
}

async function lotMovements(db: SqlConnection, lotId: string): Promise<StockMovement[]> {
  return db.getAllAsync<StockMovement>(`${MOVEMENT} WHERE lot_id = ? ORDER BY effective_date, seq`, lotId);
}

async function findLot(db: SqlConnection, lotId: string): Promise<StockLot> {
  const lot = await db.getFirstAsync<StockLot>(`${LOT} WHERE id = ?`, lotId);
  if (!lot) throw new StockError('Ce lot n’existe plus.');
  return lot;
}

async function requireMeta(db: SqlConnection): Promise<StockMeta> {
  const meta = await readMeta(db);
  if (!meta) throw new StockError('Initialisez d’abord le stock.');
  return meta;
}

async function readLink(db: SqlConnection, waveId: string) {
  return db.getFirstAsync<ProductionLink>(`${LINK} WHERE wave_id = ?`, waveId);
}

async function productionLot(db: SqlConnection, waveId: string) {
  return db.getFirstAsync<StockLot>(`${LOT} WHERE wave_id = ? AND origin = 'incubation'`, waveId);
}

/** Totaux de tous les lots en une requête (les écritures annulées par une correction sont exclues des flux). */
const TOTALS = `SELECT m.lot_id AS lotId,
  sum(m.direction * m.quantity) AS balance,
  sum(CASE WHEN m.type <> 'correction' AND c.id IS NULL AND m.direction = 1 THEN m.quantity ELSE 0 END) AS entries,
  sum(CASE WHEN m.type <> 'correction' AND c.id IS NULL AND m.direction = -1 THEN m.quantity ELSE 0 END) AS exits,
  sum(CASE WHEN m.type = 'mortality' AND c.id IS NULL THEN m.quantity ELSE 0 END) AS mortality,
  sum(CASE WHEN m.type = 'sale' AND c.id IS NULL THEN m.quantity ELSE 0 END) AS sold,
  sum(CASE WHEN m.type IN ('adjust_in','adjust_out') AND c.id IS NULL THEN m.direction * m.quantity ELSE 0 END) AS adjustments,
  sum(CASE WHEN m.type = 'correction' THEN m.direction * m.quantity ELSE 0 END) AS corrections,
  max(m.effective_date) AS lastDate
  FROM stock_movements m LEFT JOIN stock_movements c ON c.corrects_id = m.id`;

export type LotSummary = StockLot & LotTotals & { lastDate: string };
export type StockAlert =
  | { kind: 'pending'; waveId: string; lotId: string | null; quantity: number; speciesId: string; j0: string }
  | { kind: 'decision'; waveId: string; speciesId: string; j0: string; end: string | null; alive: number | null }
  | { kind: 'inventory'; inventoryId: string; speciesId: string; countedOn: string; remaining: number };
export type JournalEntry = StockMovement & { speciesId: string; lotLabel: string | null; origin: StockLot['origin']; lotOriginDate: string; corrected: boolean };

async function readSummaries(db: SqlConnection): Promise<LotSummary[]> {
  const [lots, totals] = await Promise.all([
    db.getAllAsync<StockLot>(`${LOT} ORDER BY origin_date DESC, created_at DESC, id`),
    db.getAllAsync<LotTotals & { lotId: string; lastDate: string }>(`${TOTALS} GROUP BY m.lot_id`),
  ]);
  const byLot = new Map(totals.map((row) => [row.lotId, row]));
  return lots.map((lot) => {
    const { lotId: _lotId, ...row } = byLot.get(lot.id) ?? { lotId: lot.id, balance: 0, entries: 0, exits: 0, mortality: 0, sold: 0, adjustments: 0, corrections: 0, lastDate: lot.originDate };
    return { ...lot, ...row };
  });
}

async function readAlerts(db: SqlConnection): Promise<StockAlert[]> {
  const [links, inventories, adjustments] = await Promise.all([
    db.getAllAsync<ProductionLink & { speciesId: string; j0: string }>(`SELECT l.wave_id AS waveId, l.lot_id AS lotId, l.state, l.closure_id AS closureId,
      l.quantity, l.updated_at AS updatedAt, w.species_id AS speciesId, w.j0 FROM stock_production_links l JOIN incubation_waves w ON w.id = l.wave_id
      WHERE l.state IN ('pending','decision') ORDER BY w.j0, w.id`),
    db.getAllAsync<StockInventory>(`${INVENTORY} WHERE lot_id IS NULL AND observed <> theoretical ORDER BY counted_on, id`),
    db.getAllAsync<{ inventoryId: string; total: number }>(`SELECT inventory_id AS inventoryId, sum(direction * quantity) AS total
      FROM stock_movements WHERE inventory_id IS NOT NULL GROUP BY inventory_id`),
  ]);
  const settled = new Map(adjustments.map((row) => [row.inventoryId, row.total]));
  const alerts: StockAlert[] = [];
  for (const link of links) {
    if (link.state === 'pending') alerts.push({ kind: 'pending', waveId: link.waveId, lotId: link.lotId, quantity: link.quantity ?? 0, speciesId: link.speciesId, j0: link.j0 });
    else {
      const closure = link.closureId ? await db.getFirstAsync<{ end: string; correction: string | null; snapshot: string | null }>(
        'SELECT actual_end AS end, end_correction AS correction, snapshot FROM wave_closures WHERE id = ?', link.closureId) : null;
      const end = closure ? (closure.correction ? JSON.parse(closure.correction).actualEnd : closure.end) : null;
      const alive = closure?.snapshot ? JSON.parse(closure.snapshot).alive ?? null : null;
      alerts.push({ kind: 'decision', waveId: link.waveId, speciesId: link.speciesId, j0: link.j0, end, alive });
    }
  }
  for (const entry of inventories) {
    const remaining = entry.observed - entry.theoretical - (settled.get(entry.id) ?? 0);
    if (remaining) alerts.push({ kind: 'inventory', inventoryId: entry.id, speciesId: entry.speciesId, countedOn: entry.countedOn, remaining });
  }
  return alerts;
}

export type OpeningLotInput = { speciesId: string; quantity: number; hatchDate: string | null; label: string | null; note: string | null; waveId: string | null };
export type EntryInput = { type: EntryType; speciesId: string; quantity: number; effectiveDate: string; hatchDate: string | null; label: string | null; note: string | null };
export type ExitInput = { type: ExitType; lotId: string; quantity: number; effectiveDate: string; note: string | null };
export type CorrectionInput = { movementId: string; reason: string; replacement: { quantity: number; effectiveDate: string } | null };
export type InventoryInput = {
  speciesId: string; lotId: string | null; countedOn: string; observed: number; note: string | null;
  /** Répartition explicite d’un écart d’espèce entre ses lots (quantités signées). */
  allocations: { lotId: string; quantity: number }[];
};
export type LotInfoInput = { lotId: string; label: string | null; note: string | null; hatchDate: string | null; archived: boolean };

const SPECIES_IDS = new Set(SPECIES.map(({ id }) => id));

export function createStockRepository(db: SqlConnection, checkGrowth: () => Promise<void>) {
  /** Écritures d’ajustement : vérifiées lot par lot sur leurs soldes de fin de journée. */
  async function adjust(lot: StockLot, entries: Omit<StockMovement, 'seq' | 'lotId'>[], seq: number): Promise<number> {
    const list = await lotMovements(db, lot.id);
    const added = entries.map((entry, index) => ({ ...entry, lotId: lot.id, seq: seq + index }));
    checkTimeline([...list, ...added], lot);
    for (const movement of added) await insertMovement(db, movement);
    return seq + added.length;
  }

  async function write<T>(work: (today: string) => Promise<T>, now = new Date()): Promise<T> {
    return inTransaction(db, async () => {
      const result = await work(trackingToday(now));
      await checkGrowth();
      return result;
    });
  }

  async function planFor(waveId: string, cycle: HatchCycle, now: string): Promise<ClosurePlanInput | null> {
    const closure = activeClosure(cycle);
    if (!closure) return null;
    const wave = await db.getFirstAsync<{ id: string; speciesId: string }>('SELECT id, species_id AS speciesId FROM incubation_waves WHERE id = ?', waveId);
    if (!wave) throw new StockError('Cette vague n’existe plus.');
    const lot = await productionLot(db, waveId);
    return {
      meta: await readMeta(db), link: await readLink(db, waveId), lot, lotMovements: lot ? await lotMovements(db, lot.id) : [],
      wave, closure, firstHatch: firstHatchDate(cycle.events), now, newId: () => newStockId('s'), nextSeq: await nextSeq(db),
    };
  }

  async function apply(plan: ClosurePlan) {
    if (plan.lot) {
      if (await db.getFirstAsync('SELECT 1 FROM stock_lots WHERE id = ?', plan.lot.id)) await updateLot(db, plan.lot);
      else await insertLot(db, plan.lot);
    }
    if (plan.movement) await insertMovement(db, plan.movement);
    if (plan.link) await saveLink(db, plan.link);
  }

  /** Quantité théorique d’un lot ou d’une espèce en fin de journée `day` (inventaire). */
  async function theoretical(speciesId: string, lotId: string | null, day: string) {
    const lots = lotId ? [await findLot(db, lotId)] : await db.getAllAsync<StockLot>(`${LOT} WHERE species_id = ? ORDER BY origin_date, id`, speciesId);
    const rows = await db.getAllAsync<{ lotId: string; atDay: number; current: number }>(`SELECT lot_id AS lotId,
      sum(CASE WHEN effective_date <= ? THEN direction * quantity ELSE 0 END) AS atDay, sum(direction * quantity) AS current
      FROM stock_movements WHERE lot_id IN (SELECT id FROM stock_lots WHERE species_id = ?) GROUP BY lot_id`, day, speciesId);
    const byLot = new Map(rows.map((row) => [row.lotId, row]));
    const list = lots.map((lot) => ({ lot, atDay: byLot.get(lot.id)?.atDay ?? 0, current: byLot.get(lot.id)?.current ?? 0 }));
    return { lots: list, total: list.reduce((sum, item) => sum + item.atDay, 0), meta: await readMeta(db) };
  }

  return {
    read: () => readStock(db),
    readMeta: () => readMeta(db),

    async overview() {
      const [meta, lots, alerts, recent] = await Promise.all([
        readMeta(db), readSummaries(db), readAlerts(db),
        db.getAllAsync<JournalEntry>(`SELECT m.id, m.seq, m.lot_id AS lotId, m.type, m.direction, m.quantity, m.effective_date AS effectiveDate,
          m.recorded_at AS recordedAt, m.note, m.wave_id AS waveId, m.closure_id AS closureId, m.corrects_id AS correctsId, m.inventory_id AS inventoryId,
          l.species_id AS speciesId, l.label AS lotLabel, l.origin, l.origin_date AS lotOriginDate,
          EXISTS(SELECT 1 FROM stock_movements c WHERE c.corrects_id = m.id) AS corrected
          FROM stock_movements m JOIN stock_lots l ON l.id = m.lot_id ORDER BY m.effective_date DESC, m.seq DESC LIMIT 8`),
      ]);
      return { meta, lots, alerts, recent: recent.map((entry) => ({ ...entry, corrected: !!entry.corrected })) };
    },

    alerts: () => readAlerts(db),

    /** Inventaire d’espèce dont l’écart reste à répartir, avec les lots de l’espèce. */
    async inventory(id: string) {
      const inventory = await db.getFirstAsync<StockInventory>(`${INVENTORY} WHERE id = ?`, id);
      if (!inventory) throw new StockError('Cet inventaire n’existe plus.');
      const done = await db.getAllAsync<StockMovement>(`${MOVEMENT} WHERE inventory_id = ?`, id);
      const context = await theoretical(inventory.speciesId, null, inventory.countedOn);
      return { inventory, remaining: inventoryRemaining(inventory, done), lots: context.lots };
    },

    async movement(id: string) {
      const movement = await db.getFirstAsync<StockMovement>(`${MOVEMENT} WHERE id = ?`, id);
      if (!movement) throw new StockError('Ce mouvement n’existe plus.');
      const corrected = !!(await db.getFirstAsync('SELECT 1 FROM stock_movements WHERE corrects_id = ?', id));
      return { movement, lot: await findLot(db, movement.lotId), corrected, meta: await readMeta(db) };
    },

    async lot(lotId: string) {
      const lot = await findLot(db, lotId);
      const movements = await lotMovements(db, lotId);
      const link = lot.waveId ? await readLink(db, lot.waveId) : null;
      const wave = lot.waveId ? await db.getFirstAsync<{ j0: string; open: number; reopened: number }>(`SELECT w.j0,
        NOT EXISTS(SELECT 1 FROM wave_closures c WHERE c.wave_id = w.id AND c.reopened_at IS NULL) AS open,
        EXISTS(SELECT 1 FROM wave_closures c WHERE c.wave_id = w.id) AS reopened FROM incubation_waves w WHERE w.id = ?`, lot.waveId) : null;
      const corrected = new Set(movements.filter((m) => m.correctsId).map((m) => m.correctsId!));
      return {
        lot, link, movements, totals: lotTotals(movements), corrected,
        wave: wave ? { id: lot.waveId!, j0: wave.j0, correcting: !!wave.open && !!wave.reopened } : null,
      };
    },

    async waveStock(waveId: string) {
      const [link, lot] = await Promise.all([readLink(db, waveId), db.getFirstAsync<StockLot>(`${LOT} WHERE wave_id = ? ORDER BY origin = 'incubation' DESC LIMIT 1`, waveId)]);
      const balance = lot ? (await db.getFirstAsync<{ balance: number }>('SELECT coalesce(sum(direction * quantity), 0) AS balance FROM stock_movements WHERE lot_id = ?', lot.id))!.balance : null;
      return { meta: await readMeta(db), link, lot, balance };
    },

    /** Page du journal, du plus récent au plus ancien (pagination par clé, sans OFFSET). */
    async journal(options: { before: { effectiveDate: string; seq: number } | null; limit: number; lotId?: string | null }) {
      const filters: string[] = [];
      const params: (string | number)[] = [];
      if (options.before) {
        filters.push('(m.effective_date < ? OR (m.effective_date = ? AND m.seq < ?))');
        params.push(options.before.effectiveDate, options.before.effectiveDate, options.before.seq);
      }
      if (options.lotId) {
        filters.push('m.lot_id = ?');
        params.push(options.lotId);
      }
      const rows = await db.getAllAsync<JournalEntry>(`SELECT m.id, m.seq, m.lot_id AS lotId, m.type, m.direction, m.quantity, m.effective_date AS effectiveDate,
        m.recorded_at AS recordedAt, m.note, m.wave_id AS waveId, m.closure_id AS closureId, m.corrects_id AS correctsId, m.inventory_id AS inventoryId,
        l.species_id AS speciesId, l.label AS lotLabel, l.origin, l.origin_date AS lotOriginDate,
        EXISTS(SELECT 1 FROM stock_movements c WHERE c.corrects_id = m.id) AS corrected
        FROM stock_movements m JOIN stock_lots l ON l.id = m.lot_id ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}
        ORDER BY m.effective_date DESC, m.seq DESC LIMIT ?`, ...params, options.limit);
      return rows.map((entry) => ({ ...entry, corrected: !!entry.corrected }));
    },

    /** Mouvements d’une période, pour les statistiques du stock (agrégés en SQL). */
    async flows(range: { from: string | null; to: string | null }) {
      // Flux : une écriture annulée par une correction et cette correction s’annulent ; elles
      // sont exclues des flux (le solde, lui, compte tous les mouvements).
      const where: string[] = ["m.type <> 'correction'", 'NOT EXISTS(SELECT 1 FROM stock_movements c WHERE c.corrects_id = m.id)'];
      const params: string[] = [];
      if (range.from) { where.push('m.effective_date >= ?'); params.push(range.from); }
      if (range.to) { where.push('m.effective_date <= ?'); params.push(range.to); }
      const clause = `WHERE ${where.join(' AND ')}`;
      const [byType, balances] = await Promise.all([
        db.getAllAsync<{ speciesId: string; type: StockMovement['type']; direction: 1 | -1; quantity: number; count: number }>(`SELECT l.species_id AS speciesId, m.type,
          m.direction, sum(m.quantity) AS quantity, count(*) AS count FROM stock_movements m JOIN stock_lots l ON l.id = m.lot_id ${clause}
          GROUP BY l.species_id, m.type, m.direction`, ...params),
        db.getAllAsync<{ speciesId: string; current: number; atEnd: number; atStart: number }>(`SELECT l.species_id AS speciesId,
          sum(m.direction * m.quantity) AS current,
          sum(CASE WHEN ? IS NULL OR m.effective_date <= ? THEN m.direction * m.quantity ELSE 0 END) AS atEnd,
          sum(CASE WHEN ? IS NOT NULL AND m.effective_date < ? THEN m.direction * m.quantity ELSE 0 END) AS atStart
          FROM stock_movements m JOIN stock_lots l ON l.id = m.lot_id GROUP BY l.species_id`, range.to, range.to, range.from, range.from),
      ]);
      return { byType, balances };
    },

    theoretical,

    /** Vagues proposées au rattachement lors de l’initialisation, et production antérieure concernée. */
    async setupContext() {
      const waves = await db.getAllAsync<{ id: string; speciesId: string; j0: string; closures: number; snapshot: string | null; closed: number }>(`SELECT w.id,
        w.species_id AS speciesId, w.j0, (SELECT count(*) FROM wave_closures c WHERE c.wave_id = w.id) AS closures,
        (SELECT c.snapshot FROM wave_closures c WHERE c.wave_id = w.id AND c.reopened_at IS NULL) AS snapshot,
        EXISTS(SELECT 1 FROM wave_closures c WHERE c.wave_id = w.id AND c.reopened_at IS NULL) AS closed
        FROM incubation_waves w ORDER BY w.j0 DESC, w.id`);
      return {
        meta: await readMeta(db),
        waves: waves.map((wave) => ({
          id: wave.id, speciesId: wave.speciesId, j0: wave.j0, closed: !!wave.closed, everClosed: wave.closures > 0,
          alive: wave.snapshot ? (JSON.parse(wave.snapshot) as { alive: number | null }).alive : null,
        })),
      };
    },

    initialize: (lots: OpeningLotInput[], confirmZero: boolean, now = new Date()) => write(async (today) => {
      if (await readMeta(db)) throw new StockError('Le stock est déjà initialisé.');
      if (!lots.length && !confirmZero) throw new StockError('Déclarez au moins un lot, ou confirmez explicitement qu’aucun poussin n’est présent.');
      if (lots.length && confirmZero) throw new StockError('Un stock initial nul ne peut pas contenir de lot.');
      const stamp = now.toISOString();
      const waves = await db.getAllAsync<{ id: string; speciesId: string; closures: number }>(`SELECT w.id, w.species_id AS speciesId,
        (SELECT count(*) FROM wave_closures c WHERE c.wave_id = w.id) AS closures FROM incubation_waves w`);
      const waveById = new Map(waves.map((wave) => [wave.id, wave]));
      const attached = new Map<string, string>();
      let seq = await nextSeq(db);
      await db.runAsync('UPDATE app_metadata SET stock_activated_at = ?, stock_activation_day = ? WHERE singleton = 1', stamp, today);
      for (const input of lots) {
        if (!SPECIES_IDS.has(input.speciesId)) throw new StockError('Choisissez une espèce pour chaque lot.');
        const quantity = checkQuantity(input.quantity);
        if (input.waveId !== null) {
          const wave = waveById.get(input.waveId);
          if (!wave) throw new StockError('La vague rattachée n’existe plus.');
          if (wave.speciesId !== input.speciesId) throw new StockError('Un lot ne peut être rattaché qu’à une vague de la même espèce.');
          if (attached.has(input.waveId)) throw new StockError('Une vague ne peut être rattachée qu’à un seul lot.');
        }
        const lot: StockLot = {
          id: newStockId('l'), speciesId: input.speciesId, origin: 'opening', waveId: input.waveId, originDate: today,
          hatchDate: input.hatchDate === null ? null : checkDay(input.hatchDate, 'La date d’éclosion', { today }),
          label: checkLabel(input.label), note: checkNote(input.note, false), createdAt: stamp, archivedAt: null,
        };
        await insertLot(db, lot);
        await insertMovement(db, {
          id: newStockId('m'), seq: seq++, lotId: lot.id, type: 'opening', direction: 1, quantity, effectiveDate: today, recordedAt: stamp,
          note: null, waveId: input.waveId, closureId: null, correctsId: null, inventoryId: null,
        });
        if (input.waveId !== null) attached.set(input.waveId, lot.id);
      }
      // Toute production antérieure reçoit un traitement historique explicite : jamais d’entrée automatique.
      for (const wave of waves) {
        const lotId = attached.get(wave.id);
        if (lotId) await saveLink(db, { waveId: wave.id, lotId, state: 'opening', closureId: null, quantity: null, updatedAt: stamp });
        else if (wave.closures) await saveLink(db, { waveId: wave.id, lotId: null, state: 'historical', closureId: null, quantity: null, updatedAt: stamp });
      }
    }, now),

    recordEntry: (input: EntryInput, now = new Date()) => write(async (today) => {
      const meta = await requireMeta(db);
      if (!SPECIES_IDS.has(input.speciesId)) throw new StockError('Choisissez une espèce.');
      const spec = MOVEMENT_TYPES[input.type];
      if (!spec || !(ENTRY_TYPES as readonly string[]).includes(input.type)) throw new StockError('Type d’entrée invalide.');
      const quantity = checkQuantity(input.quantity);
      const day = checkDay(input.effectiveDate, 'La date d’entrée', { from: meta.activationDay, today });
      const stamp = now.toISOString();
      const lot: StockLot = {
        id: newStockId('l'), speciesId: input.speciesId, origin: entryOrigin(input.type), waveId: null, originDate: day,
        hatchDate: input.hatchDate === null ? null : checkDay(input.hatchDate, 'La date d’éclosion', { today }),
        label: checkLabel(input.label), note: null, createdAt: stamp, archivedAt: null,
      };
      if (lot.hatchDate && lot.hatchDate > day) throw new StockError('La date d’éclosion ne peut pas suivre l’entrée en stock.');
      await insertLot(db, lot);
      await insertMovement(db, {
        id: newStockId('m'), seq: await nextSeq(db), lotId: lot.id, type: input.type, direction: 1, quantity, effectiveDate: day, recordedAt: stamp,
        note: checkNote(input.note, spec.note), waveId: null, closureId: null, correctsId: null, inventoryId: null,
      });
      return lot.id;
    }, now),

    recordExit: (input: ExitInput, now = new Date()) => write(async (today) => {
      await requireMeta(db);
      const spec = MOVEMENT_TYPES[input.type];
      if (!spec || !(EXIT_TYPES as readonly string[]).includes(input.type)) throw new StockError('Type de sortie invalide.');
      const lot = await findLot(db, input.lotId);
      if (lot.archivedAt) throw new StockError('Ce lot est archivé. Réactivez-le avant d’y enregistrer une sortie.');
      const quantity = checkQuantity(input.quantity);
      const day = checkDay(input.effectiveDate, 'La date de sortie', { from: lot.originDate, today });
      await adjust(lot, [{
        id: newStockId('m'), type: input.type, direction: -1, quantity, effectiveDate: day, recordedAt: now.toISOString(),
        note: checkNote(input.note, spec.note), waveId: lot.waveId, closureId: null, correctsId: null, inventoryId: null,
      }], await nextSeq(db));
    }, now),

    /** Annule un mouvement par une écriture compensatoire motivée, et enregistre éventuellement la valeur juste. */
    correct: (input: CorrectionInput, now = new Date()) => write(async (today) => {
      await requireMeta(db);
      const target = await db.getFirstAsync<StockMovement>(`${MOVEMENT} WHERE id = ?`, input.movementId);
      if (!target) throw new StockError('Ce mouvement n’existe plus.');
      if (target.type === 'correction') throw new StockError('Une correction ne se corrige pas. Corrigez le mouvement d’origine.');
      if (PRODUCTION_TYPES.includes(target.type)) throw new StockError('La production se corrige depuis la vague : rouvrez-la et clôturez à nouveau.');
      if (await db.getFirstAsync('SELECT 1 FROM stock_movements WHERE corrects_id = ?', target.id)) throw new StockError('Ce mouvement a déjà été corrigé.');
      const reason = checkNote(input.reason, true, 'le motif de la correction')!;
      const lot = await findLot(db, target.lotId);
      const stamp = now.toISOString();
      const entries: Omit<StockMovement, 'seq' | 'lotId'>[] = [{
        id: newStockId('m'), type: 'correction', direction: target.direction === 1 ? -1 : 1, quantity: target.quantity, effectiveDate: target.effectiveDate,
        recordedAt: stamp, note: reason, waveId: target.waveId, closureId: null, correctsId: target.id, inventoryId: null,
      }];
      if (input.replacement) {
        if (target.type === 'opening' && input.replacement.effectiveDate !== target.effectiveDate) throw new StockError('L’inventaire initial reste daté du jour d’activation.');
        entries.push({
          ...target, id: newStockId('m'), quantity: checkQuantity(input.replacement.quantity),
          effectiveDate: checkDay(input.replacement.effectiveDate, 'La date', { from: lot.originDate, today }), recordedAt: stamp,
          note: target.note ?? (MOVEMENT_TYPES[target.type].note ? reason : null),
        });
      }
      await adjust(lot, entries, await nextSeq(db));
    }, now),

    recordInventory: (input: InventoryInput, now = new Date()) => write(async (today) => {
      const meta = await requireMeta(db);
      if (!SPECIES_IDS.has(input.speciesId)) throw new StockError('Choisissez une espèce.');
      const countedOn = checkDay(input.countedOn, 'La date de l’inventaire', { from: meta.activationDay, today });
      if (!Number.isSafeInteger(input.observed) || input.observed < 0 || input.observed > 1_000_000_000) throw new StockError('La quantité observée est invalide.');
      const lots = input.lotId
        ? [await findLot(db, input.lotId)]
        : await db.getAllAsync<StockLot>(`${LOT} WHERE species_id = ? ORDER BY origin_date, id`, input.speciesId);
      if (input.lotId && lots[0].speciesId !== input.speciesId) throw new StockError('Ce lot n’est pas de cette espèce.');
      const movementsByLot = new Map<string, StockMovement[]>();
      let theoretical = 0;
      for (const lot of lots) {
        const list = await lotMovements(db, lot.id);
        movementsByLot.set(lot.id, list);
        theoretical += balanceAt(list, countedOn);
      }
      const gap = input.observed - theoretical;
      const stamp = now.toISOString();
      const inventory: StockInventory = {
        id: newStockId('i'), speciesId: input.speciesId, lotId: input.lotId, countedOn, recordedAt: stamp, theoretical, observed: input.observed,
        note: checkNote(input.note, gap !== 0, 'le motif de l’écart'),
      };
      await insertInventory(db, inventory);
      const allocations = input.lotId ? (gap ? [{ lotId: input.lotId, quantity: gap }] : []) : input.allocations.filter((entry) => entry.quantity !== 0);
      await allocate(inventory, allocations, gap, lots, stamp);
      return { id: inventory.id, theoretical, gap };
    }, now),

    /** Répartit l’écart restant d’un inventaire d’espèce entre des lots choisis explicitement. */
    resolveInventory: (inventoryId: string, allocations: { lotId: string; quantity: number }[], now = new Date()) => write(async () => {
      const inventory = await db.getFirstAsync<StockInventory>(`${INVENTORY} WHERE id = ?`, inventoryId);
      if (!inventory) throw new StockError('Cet inventaire n’existe plus.');
      const done = await db.getAllAsync<StockMovement>(`${MOVEMENT} WHERE inventory_id = ?`, inventoryId);
      const remaining = inventoryRemaining(inventory, done);
      const lots = await db.getAllAsync<StockLot>(`${LOT} WHERE species_id = ?`, inventory.speciesId);
      await allocate(inventory, allocations.filter((entry) => entry.quantity !== 0), remaining, lots, now.toISOString(), true);
    }, now),

    /** Production dont la fin réelle précède l’activation : intégrer ou laisser hors stock. */
    resolveDecision: (waveId: string, choice: 'integrate' | 'historical', now = new Date()) => write(async () => {
      const link = await readLink(db, waveId);
      if (link?.state !== 'decision') throw new StockError('Cette vague n’attend plus de décision.');
      const stamp = now.toISOString();
      if (choice === 'historical') {
        await saveLink(db, { ...link, state: 'historical', closureId: null, updatedAt: stamp });
        return;
      }
      const cycle = await readCycle(waveId);
      const input = await planFor(waveId, cycle, stamp);
      if (!input) throw new StockError('Cette vague n’est plus clôturée.');
      await apply(integrate({ ...input, link: null }, input.closure.snapshot?.alive ?? null));
    }, now),

    updateLot: (input: LotInfoInput, now = new Date()) => write(async (today) => {
      const lot = await findLot(db, input.lotId);
      const balance = lotTotals(await lotMovements(db, lot.id)).balance;
      if (input.archived && !lot.archivedAt && balance !== 0) throw new StockError(`Ce lot contient encore ${balance} poussin(s). Seul un lot épuisé peut être archivé.`);
      const hatchDate = input.hatchDate === null ? null : checkDay(input.hatchDate, 'La date d’éclosion', { today });
      if (hatchDate && hatchDate > lot.originDate) throw new StockError('La date d’éclosion ne peut pas suivre l’entrée en stock.');
      await updateLot(db, {
        ...lot, label: checkLabel(input.label), note: checkNote(input.note, false), hatchDate,
        archivedAt: input.archived ? lot.archivedAt ?? now.toISOString() : null,
      });
    }, now),

    /**
     * Appelé dans la transaction d’un changement du suivi des éclosions : la clôture, le
     * lot, le mouvement et la liaison sont validés ou annulés ensemble.
     */
    async onHatchChange(waveId: string, change: HatchChange, after: HatchCycle, now: string) {
      const lot = await productionLot(db, waveId);
      if (change.kind === 'mortality' && lot) {
        const first = await db.getFirstAsync<{ day: string | null }>(`SELECT min(m.effective_date) AS day FROM stock_movements m
          WHERE m.lot_id = ? AND m.type = 'mortality' AND NOT EXISTS(SELECT 1 FROM stock_movements c WHERE c.corrects_id = m.id)`, lot.id);
        if (first?.day && change.value.occurredAt >= first.day) {
          throw new StockError(`Des décès après clôture de ce lot sont déjà enregistrés dans le stock à partir du ${first.day.split('-').reverse().join('/')}. ` +
            'Un décès de cette date ne peut plus être rattaché à l’incubation : il serait compté deux fois. Si un décès a été saisi au mauvais endroit, corrigez d’abord le mouvement de stock.');
        }
      }
      if (change.kind === 'correctEnd' && lot) {
        const first = await db.getFirstAsync<{ day: string | null }>(`SELECT min(m.effective_date) AS day FROM stock_movements m
          WHERE m.lot_id = ? AND m.type NOT IN ('production','production_adjust','correction')
          AND NOT EXISTS(SELECT 1 FROM stock_movements c WHERE c.corrects_id = m.id)`, lot.id);
        if (first?.day && change.actualEnd > first.day) {
          throw new StockError(`Des mouvements de stock de ce lot sont datés du ${first.day.split('-').reverse().join('/')}. ` +
            'La fin réelle ne peut pas leur être postérieure. Ils ne sont jamais déplacés automatiquement : corrigez-les d’abord dans le stock.');
        }
      }
      if (change.kind !== 'close') return;
      const input = await planFor(waveId, after, now);
      if (input) await apply(planClosure(input));
    },

    /** Remplacement intégral (restauration) : l’appelant détient la transaction et a validé `data`. */
    async replaceAll(data: StockData) {
      await db.runAsync('UPDATE app_metadata SET stock_replacing = 1 WHERE singleton = 1');
      await deleteAllStock(db);
      await db.runAsync('UPDATE app_metadata SET stock_activated_at = ?, stock_activation_day = ? WHERE singleton = 1',
        data.meta?.activatedAt ?? null, data.meta?.activationDay ?? null);
      for (const lot of data.lots) await insertLot(db, lot);
      for (const entry of data.inventories) await insertInventory(db, entry);
      for (const movement of [...data.movements].sort((a, b) => a.seq - b.seq)) await insertMovement(db, movement);
      for (const link of data.links) await saveLink(db, link);
      await db.runAsync('UPDATE app_metadata SET stock_replacing = 0 WHERE singleton = 1');
    },

    /** Supprime d’abord le stock (restauration) : le journal ne bloque alors plus les vagues remplacées. */
    async clear() {
      await db.runAsync('UPDATE app_metadata SET stock_replacing = 1 WHERE singleton = 1');
      await deleteAllStock(db);
      await db.runAsync('UPDATE app_metadata SET stock_replacing = 0, stock_activated_at = NULL, stock_activation_day = NULL WHERE singleton = 1');
    },

    validate: (data: StockData, waves: StockWave[], today: string) => validateStock(data, waves, today),
  };

  async function allocate(inventory: StockInventory, allocations: { lotId: string; quantity: number }[], gap: number, lots: StockLot[], stamp: string, strict = false) {
    const total = allocations.reduce((sum, entry) => sum + entry.quantity, 0);
    if (strict && !allocations.length) throw new StockError('Répartissez l’écart entre les lots.');
    if (allocations.length && total !== gap) {
      throw new StockError(`La répartition (${total > 0 ? '+' : ''}${total}) doit être égale à l’écart constaté (${gap > 0 ? '+' : ''}${gap}).`);
    }
    const ids = new Set<string>();
    let seq = await nextSeq(db);
    for (const entry of allocations) {
      const lot = lots.find((item) => item.id === entry.lotId);
      if (!lot || ids.has(entry.lotId)) throw new StockError('Choisissez des lots distincts de cette espèce.');
      ids.add(entry.lotId);
      if (Math.sign(entry.quantity) !== Math.sign(gap)) throw new StockError('Chaque ajustement doit aller dans le sens de l’écart constaté.');
      checkQuantity(Math.abs(entry.quantity), 'L’ajustement');
      if (inventory.countedOn < lot.originDate) throw new StockError('L’inventaire précède l’entrée de ce lot.');
      seq = await adjust(lot, [{
        id: newStockId('m'), type: entry.quantity > 0 ? 'adjust_in' : 'adjust_out', direction: entry.quantity > 0 ? 1 : -1,
        quantity: Math.abs(entry.quantity), effectiveDate: inventory.countedOn, recordedAt: stamp,
        note: inventory.note ?? 'Inventaire', waveId: lot.waveId, closureId: null, correctsId: null, inventoryId: inventory.id,
      }], seq);
    }
  }

  async function readCycle(waveId: string): Promise<HatchCycle> {
    // Lecture minimale : seule la clôture active compte pour l’intégration.
    const rows = await db.getAllAsync<{ id: string; actualEnd: string; closedAt: string; reopenedAt: string | null; snapshot: string | null; endCorrection: string | null }>(
      `SELECT id, actual_end AS actualEnd, closed_at AS closedAt, reopened_at AS reopenedAt, snapshot, end_correction AS endCorrection
       FROM wave_closures WHERE wave_id = ? ORDER BY position`, waveId);
    const events = await db.getAllAsync<{ occurredAt: string }>('SELECT occurred_at AS occurredAt FROM wave_hatch_events WHERE wave_id = ? ORDER BY occurred_at', waveId);
    return {
      transfer: null, mortalities: [], events: events as HatchCycle['events'],
      closures: rows.map((row) => ({
        id: row.id, actualEnd: row.actualEnd, closedAt: row.closedAt, reopenedAt: row.reopenedAt, reopenNote: null, note: null,
        zeroConfirmed: false, nonHatched: null, completeness: 'complete',
        snapshot: row.snapshot ? JSON.parse(row.snapshot) : null, endCorrection: row.endCorrection ? JSON.parse(row.endCorrection) : null,
      })),
    };
  }
}

export type StockRepository = ReturnType<typeof createStockRepository>;

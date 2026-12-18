import {
  activeMovements, balanceAt, checkDay, checkLabel, checkNote, checkQuantity, checkTimeline, entryOrigin, frenchDay, integrate, inventoryRemaining,
  ENTRY_TYPES, EXIT_TYPES, lotBalance, lotName, lotTotals, MOVEMENT_TYPES, planClosure, PRODUCTION_TYPES, signed, StockError, validateStock,
  type ClosurePlan, type ClosurePlanInput, type EntryType, type ExitType, type LotTotals, type NoticeKind, type ProductionLink, type StockData,
  type StockInventory, type StockLot, type StockMeta, type StockMovement, type StockNotice, type StockWave,
} from '../stock';
import { activeClosure, effectiveEnd, firstHatchDate, type HatchChange, type HatchCycle } from '../hatching';
import { SPECIES } from '../species';
import { trackingToday } from '../tracking';
import { inTransaction, type BindValue, type SqlConnection } from './schema';
import { INVENTORY, LINK, LOT, marks, MOVEMENT, NOTICE, readMeta, readStock, readStockWaves } from './stockRead';

export { readMeta, readStock } from './stockRead';

/**
 * Vide le stock (restauration). Les clés `RESTRICT` sont vérifiées ligne par ligne : les
 * corrections (enfants) sont supprimées avant les mouvements qu’elles corrigent, puis les
 * mouvements avant les inventaires et les lots qu’ils référencent.
 */
async function deleteAllStock(db: SqlConnection) {
  await db.runAsync('DELETE FROM stock_notices');
  await db.runAsync('DELETE FROM stock_inventory_voids');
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

async function findInventory(db: SqlConnection, id: string): Promise<StockInventory> {
  const inventory = await db.getFirstAsync<StockInventory>(`${INVENTORY} WHERE i.id = ?`, id);
  if (!inventory) throw new StockError('Cet inventaire n’existe plus.');
  return inventory;
}

/** Ajustements d’un inventaire et leurs corrections (pour l’écart restant). */
async function inventoryMovements(db: SqlConnection, id: string): Promise<StockMovement[]> {
  return db.getAllAsync<StockMovement>(`${MOVEMENT} WHERE inventory_id = ? OR corrects_id IN (SELECT id FROM stock_movements WHERE inventory_id = ?) ORDER BY seq`, id, id);
}

/** Fin réelle de la dernière clôture d’une vague (référence de la période après clôture). */
async function waveEndOf(db: SqlConnection, waveId: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ actualEnd: string; endCorrection: string | null }>(
    'SELECT actual_end AS actualEnd, end_correction AS endCorrection FROM wave_closures WHERE wave_id = ? ORDER BY position DESC LIMIT 1', waveId);
  return row ? (row.endCorrection ? (JSON.parse(row.endCorrection) as { actualEnd: string }).actualEnd : row.actualEnd) : null;
}

/** Premier jour d’un mouvement actif hors production dans un lot (`null` s’il n’y en a pas). */
async function firstStockDay(db: SqlConnection, lotId: string, types?: string[]): Promise<string | null> {
  const filter = types ? `m.type IN (${marks(types)})` : "m.type NOT IN ('production','production_adjust','correction')";
  return (await db.getFirstAsync<{ day: string | null }>(`SELECT min(m.effective_date) AS day FROM stock_movements m
    WHERE m.lot_id = ? AND ${filter} AND NOT EXISTS(SELECT 1 FROM stock_movements c WHERE c.corrects_id = m.id)`, lotId, ...(types ?? [])))?.day ?? null;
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

/** Écart restant de chaque inventaire non annulé : écart constaté moins ses ajustements encore actifs. */
const OPEN_INVENTORIES = `SELECT * FROM (SELECT i.id AS inventoryId, i.species_id AS speciesId, i.lot_id AS lotId, i.counted_on AS countedOn,
  i.observed - i.theoretical - coalesce((SELECT sum(m.direction * m.quantity) FROM stock_movements m WHERE m.inventory_id = i.id
    AND NOT EXISTS(SELECT 1 FROM stock_movements c WHERE c.corrects_id = m.id)), 0) AS remaining
  FROM stock_inventories i WHERE NOT EXISTS(SELECT 1 FROM stock_inventory_voids v WHERE v.inventory_id = i.id)) WHERE remaining <> 0`;

export type LotSummary = StockLot & LotTotals & { lastDate: string };
export type StockAlert =
  | { kind: 'pending'; waveId: string; lotId: string | null; quantity: number; speciesId: string; j0: string }
  | { kind: 'decision'; waveId: string; speciesId: string; j0: string; end: string | null; alive: number | null }
  | { kind: 'inventory'; inventoryId: string; speciesId: string; lotId: string | null; countedOn: string; remaining: number }
  | { kind: 'notice'; id: string; notice: NoticeKind; lotId: string | null; movementId: string | null; inventoryId: string | null; detail: string | null;
      speciesId: string; lotLabel: string | null; lotOrigin: StockLot['origin'] | null; lotOriginDate: string | null;
      effectiveDate: string | null; quantity: number | null; type: StockMovement['type'] | null };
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
  const [links, inventories, notices] = await Promise.all([
    db.getAllAsync<ProductionLink & { speciesId: string; j0: string }>(`SELECT l.wave_id AS waveId, l.lot_id AS lotId, l.state, l.closure_id AS closureId,
      l.quantity, l.updated_at AS updatedAt, w.species_id AS speciesId, w.j0 FROM stock_production_links l JOIN incubation_waves w ON w.id = l.wave_id
      WHERE l.state IN ('pending','decision') ORDER BY w.j0, w.id`),
    db.getAllAsync<Extract<StockAlert, { kind: 'inventory' }>>(`${OPEN_INVENTORIES} ORDER BY countedOn, inventoryId`),
    db.getAllAsync<StockNotice & { speciesId: string; lotLabel: string | null; lotOrigin: StockLot['origin'] | null; lotOriginDate: string | null;
      effectiveDate: string | null; quantity: number | null; type: StockMovement['type'] | null }>(
      `SELECT n.id, n.kind, n.lot_id AS lotId, n.movement_id AS movementId, n.inventory_id AS inventoryId, n.detail, n.acknowledged_at AS acknowledgedAt,
      coalesce(l.species_id, i.species_id) AS speciesId, l.label AS lotLabel, l.origin AS lotOrigin, l.origin_date AS lotOriginDate,
      m.effective_date AS effectiveDate, m.quantity, m.type
      FROM stock_notices n LEFT JOIN stock_lots l ON l.id = n.lot_id LEFT JOIN stock_movements m ON m.id = n.movement_id
      LEFT JOIN stock_inventories i ON i.id = n.inventory_id WHERE n.acknowledged_at IS NULL ORDER BY n.id`),
  ]);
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
  for (const entry of inventories) alerts.push({ ...entry, kind: 'inventory' });
  for (const { kind, acknowledgedAt: _acknowledged, ...notice } of notices) alerts.push({ ...notice, kind: 'notice', notice: kind });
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
/** Lots archivés qu’une écriture a de nouveau remplis : réactivés dans la même transaction. */
export type Reactivated = { reactivated: string[] };

/** Données touchées par une écriture, contrôlées avant validation de la transaction. */
type Scope = { lots: Set<string>; inventories: Set<string>; waves: Set<string>; full: boolean };
const newScope = (): Scope => ({ lots: new Set(), inventories: new Set(), waves: new Set(), full: false });

const SPECIES_IDS = new Set(SPECIES.map(({ id }) => id));

export function createStockRepository(db: SqlConnection, checkGrowth: () => Promise<void>) {
  let scope: Scope | null = null;

  async function insertLot(lot: StockLot) {
    scope?.lots.add(lot.id);
    if (lot.waveId) scope?.waves.add(lot.waveId);
    await db.runAsync(`INSERT INTO stock_lots(id,species_id,origin,wave_id,origin_date,hatch_date,label,note,created_at,archived_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`, lot.id, lot.speciesId, lot.origin, lot.waveId, lot.originDate, lot.hatchDate, lot.label, lot.note, lot.createdAt, lot.archivedAt);
  }

  async function saveLot(lot: StockLot) {
    scope?.lots.add(lot.id);
    await db.runAsync('UPDATE stock_lots SET hatch_date=?, label=?, note=?, archived_at=? WHERE id=?', lot.hatchDate, lot.label, lot.note, lot.archivedAt, lot.id);
  }

  async function insertMovement(m: StockMovement) {
    scope?.lots.add(m.lotId);
    if (m.inventoryId) scope?.inventories.add(m.inventoryId);
    await db.runAsync(`INSERT INTO stock_movements(id,seq,lot_id,type,direction,quantity,effective_date,recorded_at,note,wave_id,closure_id,corrects_id,inventory_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, m.id, m.seq, m.lotId, m.type, m.direction, m.quantity, m.effectiveDate, m.recordedAt, m.note,
    m.waveId, m.closureId, m.correctsId, m.inventoryId);
  }

  async function saveLink(link: ProductionLink) {
    scope?.waves.add(link.waveId);
    await db.runAsync(`INSERT INTO stock_production_links(wave_id,lot_id,state,closure_id,quantity,updated_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT(wave_id) DO UPDATE SET lot_id=excluded.lot_id,state=excluded.state,closure_id=excluded.closure_id,
      quantity=excluded.quantity,updated_at=excluded.updated_at`, link.waveId, link.lotId, link.state, link.closureId, link.quantity, link.updatedAt);
  }

  async function insertInventory(entry: StockInventory) {
    scope?.inventories.add(entry.id);
    if (entry.lotId) scope?.lots.add(entry.lotId);
    await db.runAsync(`INSERT INTO stock_inventories(id,species_id,lot_id,counted_on,recorded_at,theoretical,observed,note) VALUES (?,?,?,?,?,?,?,?)`,
      entry.id, entry.speciesId, entry.lotId, entry.countedOn, entry.recordedAt, entry.theoretical, entry.observed, entry.note);
    if (entry.voidedAt) await db.runAsync('INSERT INTO stock_inventory_voids(inventory_id,voided_at,reason) VALUES (?,?,?)', entry.id, entry.voidedAt, entry.voidReason);
  }

  /** Écritures vérifiées lot par lot sur leurs soldes de fin de journée. */
  async function adjust(lot: StockLot, entries: Omit<StockMovement, 'seq' | 'lotId'>[], seq: number): Promise<number> {
    const list = await lotMovements(db, lot.id);
    const added = entries.map((entry, index) => ({ ...entry, lotId: lot.id, seq: seq + index }));
    checkTimeline([...list, ...added], lot);
    for (const movement of added) await insertMovement(movement);
    return seq + added.length;
  }

  /**
   * Un ajustement daté autrement que son inventaire est régularisé dès qu’il est corrigé ou
   * que son constat est annulé (de même pour des ajustements excédentaires dont le constat est
   * annulé) : le signalement reste, marqué comme vérifié à la date de la régularisation.
   */
  async function settleNotices(stamp: string) {
    await db.runAsync(`UPDATE stock_notices SET acknowledged_at = ? WHERE acknowledged_at IS NULL AND (
      (kind = 'adjustment_date' AND EXISTS(SELECT 1 FROM stock_movements c WHERE c.corrects_id = stock_notices.movement_id))
      OR (kind IN ('adjustment_date','inventory_excess') AND EXISTS(SELECT 1 FROM stock_inventory_voids v WHERE v.inventory_id = stock_notices.inventory_id)))`, stamp);
  }

  /**
   * Contrôle d’une écriture avant sa validation (M5R, section H) : les lots, inventaires
   * et vagues touchés sont relus avec tout ce dont dépendent leurs règles, puis vérifiés
   * par le validateur de l’export. Une incohérence annule toute la transaction.
   */
  async function verify(touched: Scope, today: string) {
    const meta = await readMeta(db);
    if (touched.full) {
      validateStock(await readStock(db), await readStockWaves(db, null), today);
      return;
    }
    if (!meta || (!touched.lots.size && !touched.inventories.size && !touched.waves.size)) return;
    const lots = new Set(touched.lots);
    const waves = new Set(touched.waves);
    const ids = (set: Set<string>) => [...set] as BindValue[];
    if (touched.inventories.size) {
      const list = ids(touched.inventories);
      for (const row of await db.getAllAsync<{ lotId: string | null }>(`SELECT DISTINCT lot_id AS lotId FROM stock_movements WHERE inventory_id IN (${marks(list)})
        UNION SELECT lot_id FROM stock_inventories WHERE id IN (${marks(list)})`, ...list, ...list)) if (row.lotId) lots.add(row.lotId);
    }
    // Lot de production ↔ vague : chacun a besoin de l’autre pour être vérifié.
    for (let size = -1; size !== lots.size + waves.size;) {
      size = lots.size + waves.size;
      for (const row of await db.getAllAsync<{ waveId: string }>(`SELECT DISTINCT wave_id AS waveId FROM stock_lots WHERE wave_id IS NOT NULL AND id IN (${marks([...lots])})`, ...ids(lots))) waves.add(row.waveId);
      for (const row of await db.getAllAsync<{ id: string }>(`SELECT id FROM stock_lots WHERE wave_id IN (${marks([...waves])})`, ...ids(waves))) lots.add(row.id);
    }
    const lotList = ids(lots);
    const movements = await db.getAllAsync<StockMovement>(`${MOVEMENT} WHERE lot_id IN (${marks(lotList)}) ORDER BY seq`, ...lotList);
    const inventoryIds = [...new Set([...touched.inventories, ...movements.flatMap((m) => m.inventoryId ? [m.inventoryId] : [])])];
    const [lotRows, inventories, links, notices, waveRows] = await Promise.all([
      db.getAllAsync<StockLot>(`${LOT} WHERE id IN (${marks(lotList)})`, ...lotList),
      db.getAllAsync<StockInventory>(`${INVENTORY} WHERE i.id IN (${marks(inventoryIds)})`, ...inventoryIds),
      db.getAllAsync<ProductionLink>(`${LINK} WHERE wave_id IN (${marks([...waves])})`, ...ids(waves)),
      db.getAllAsync<StockNotice>(`${NOTICE} WHERE lot_id IN (${marks(lotList)}) OR inventory_id IN (${marks(inventoryIds)})`, ...lotList, ...inventoryIds),
      readStockWaves(db, [...waves]),
    ]);
    validateStock({ meta, lots: lotRows, movements, links, inventories, notices }, waveRows, today, touched.inventories);
  }

  /** Règle M5R (section F) : une écriture qui remplit de nouveau un lot archivé le réactive. */
  async function reactivate(lotIds: Set<string>): Promise<string[]> {
    if (!lotIds.size) return [];
    const list = [...lotIds];
    const rows = await db.getAllAsync<StockLot & { balance: number }>(`SELECT l.id, l.label, l.origin, l.origin_date AS originDate,
      (SELECT coalesce(sum(m.direction * m.quantity), 0) FROM stock_movements m WHERE m.lot_id = l.id) AS balance
      FROM stock_lots l WHERE l.archived_at IS NOT NULL AND l.id IN (${marks(list)})`, ...list);
    const names: string[] = [];
    for (const row of rows) {
      if (row.balance <= 0) continue;
      await db.runAsync('UPDATE stock_lots SET archived_at = NULL WHERE id = ?', row.id);
      names.push(lotName(row));
    }
    return names;
  }

  async function write<T>(work: (today: string) => Promise<T>, now = new Date()): Promise<{ result: T; reactivated: string[] }> {
    return inTransaction(db, async () => {
      const touched = newScope();
      scope = touched;
      try {
        const today = trackingToday(now);
        const result = await work(today);
        const reactivated = await reactivate(touched.lots);
        await verify(touched, today);
        await checkGrowth();
        return { result, reactivated };
      } finally {
        scope = null;
      }
    });
  }
  const run = async <T>(work: (today: string) => Promise<T>, now?: Date) => (await write(work, now)).result;
  const outcome = async (work: (today: string) => Promise<void>, now?: Date): Promise<Reactivated> => ({ reactivated: (await write(work, now)).reactivated });

  /**
   * Premier jour admis pour un mouvement du lot : son entrée et, pour un lot de production,
   * la fin réelle de l’incubation (avant elle, un décès relève de la vague, pas du stock).
   */
  async function checkLotDay(lot: StockLot, value: string, label: string, today: string): Promise<string> {
    const day = checkDay(value, label, { from: lot.originDate, today });
    const end = lot.origin === 'incubation' && lot.waveId ? await waveEndOf(db, lot.waveId) : null;
    if (end && day < end) {
      throw new StockError(`${label} ne peut pas précéder la fin réelle de l’incubation (${frenchDay(end)}) : avant cette date, un décès ou une perte relève de la vague.`);
    }
    return day;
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
      if (await db.getFirstAsync('SELECT 1 FROM stock_lots WHERE id = ?', plan.lot.id)) await saveLot(plan.lot);
      else await insertLot(plan.lot);
    }
    if (plan.movement) await insertMovement(plan.movement);
    if (plan.link) await saveLink(plan.link);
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

  async function allocate(inventory: StockInventory, allocations: { lotId: string; quantity: number }[], gap: number, lots: StockLot[], stamp: string, today: string, strict = false) {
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
      await checkLotDay(lot, inventory.countedOn, `L’inventaire du ${frenchDay(inventory.countedOn)}`, today);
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

    /** Inventaire dont l’écart reste à traiter, ses ajustements et les lots où le répartir. */
    async inventory(id: string) {
      const inventory = await findInventory(db, id);
      const movements = await inventoryMovements(db, id);
      const context = await theoretical(inventory.speciesId, inventory.lotId, inventory.countedOn);
      const corrected = new Set(movements.flatMap((m) => m.correctsId ? [m.correctsId] : []));
      return {
        inventory, remaining: inventoryRemaining(inventory, movements), lots: context.lots,
        // `misdated` : ajustement actif hérité, daté autrement que l’inventaire (à redater).
        adjustments: movements.filter((m) => m.inventoryId === id).map((m) => ({
          ...m, corrected: corrected.has(m.id), misdated: !corrected.has(m.id) && m.effectiveDate !== inventory.countedOn,
        })),
      };
    },

    async movement(id: string) {
      const movement = await db.getFirstAsync<StockMovement>(`${MOVEMENT} WHERE id = ?`, id);
      if (!movement) throw new StockError('Ce mouvement n’existe plus.');
      const corrected = !!(await db.getFirstAsync('SELECT 1 FROM stock_movements WHERE corrects_id = ?', id));
      const inventory = movement.inventoryId ? await findInventory(db, movement.inventoryId) : null;
      return { movement, lot: await findLot(db, movement.lotId), corrected, meta: await readMeta(db), inventory };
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

    initialize: (lots: OpeningLotInput[], confirmZero: boolean, now = new Date()) => run(async (today) => {
      if (await readMeta(db)) throw new StockError('Le stock est déjà initialisé.');
      if (!lots.length && !confirmZero) throw new StockError('Déclarez au moins un lot, ou confirmez explicitement qu’aucun poussin n’est présent.');
      if (lots.length && confirmZero) throw new StockError('Un stock initial nul ne peut pas contenir de lot.');
      scope!.full = true;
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
        await insertLot(lot);
        await insertMovement({
          id: newStockId('m'), seq: seq++, lotId: lot.id, type: 'opening', direction: 1, quantity, effectiveDate: today, recordedAt: stamp,
          note: null, waveId: input.waveId, closureId: null, correctsId: null, inventoryId: null,
        });
        if (input.waveId !== null) attached.set(input.waveId, lot.id);
      }
      // Toute production antérieure reçoit un traitement historique explicite : jamais d’entrée automatique.
      for (const wave of waves) {
        const lotId = attached.get(wave.id);
        if (lotId) await saveLink({ waveId: wave.id, lotId, state: 'opening', closureId: null, quantity: null, updatedAt: stamp });
        else if (wave.closures) await saveLink({ waveId: wave.id, lotId: null, state: 'historical', closureId: null, quantity: null, updatedAt: stamp });
      }
    }, now),

    recordEntry: (input: EntryInput, now = new Date()) => run(async (today) => {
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
      await insertLot(lot);
      await insertMovement({
        id: newStockId('m'), seq: await nextSeq(db), lotId: lot.id, type: input.type, direction: 1, quantity, effectiveDate: day, recordedAt: stamp,
        note: checkNote(input.note, spec.note), waveId: null, closureId: null, correctsId: null, inventoryId: null,
      });
      return lot.id;
    }, now),

    recordExit: (input: ExitInput, now = new Date()) => run(async (today) => {
      await requireMeta(db);
      const spec = MOVEMENT_TYPES[input.type];
      if (!spec || !(EXIT_TYPES as readonly string[]).includes(input.type)) throw new StockError('Type de sortie invalide.');
      const lot = await findLot(db, input.lotId);
      if (lot.archivedAt) throw new StockError('Ce lot est archivé. Réactivez-le avant d’y enregistrer une sortie.');
      const quantity = checkQuantity(input.quantity);
      const day = await checkLotDay(lot, input.effectiveDate, 'La date de sortie', today);
      await adjust(lot, [{
        id: newStockId('m'), type: input.type, direction: -1, quantity, effectiveDate: day, recordedAt: now.toISOString(),
        note: checkNote(input.note, spec.note), waveId: lot.waveId, closureId: null, correctsId: null, inventoryId: null,
      }], await nextSeq(db));
    }, now),

    /**
     * Annule un mouvement par une écriture compensatoire motivée, et enregistre éventuellement
     * la valeur juste. Le remplacement d’une entrée fondatrice garde sa date ; celui d’un
     * ajustement est daté du jour de son inventaire, ce qui régularise un ajustement hérité
     * daté autrement (signalement `adjustment_date`).
     */
    correct: (input: CorrectionInput, now = new Date()) => outcome(async (today) => {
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
        const quantity = checkQuantity(input.replacement.quantity);
        if (target.type === 'opening' && input.replacement.effectiveDate !== target.effectiveDate) throw new StockError('L’inventaire initial reste daté du jour d’activation.');
        if (target.inventoryId) {
          const inventory = await findInventory(db, target.inventoryId);
          if (input.replacement.effectiveDate !== inventory.countedOn) {
            throw new StockError(`Un ajustement d’inventaire est daté du jour de l’inventaire (${frenchDay(inventory.countedOn)}).`);
          }
          const others = activeMovements(await inventoryMovements(db, inventory.id)).filter((m) => m.id !== target.id && m.inventoryId === inventory.id);
          const total = others.reduce((sum, m) => sum + signed(m), 0) + target.direction * quantity;
          const gap = inventory.observed - inventory.theoretical;
          if (Math.abs(total) > Math.abs(gap)) {
            throw new StockError(`Les ajustements de l’inventaire du ${frenchDay(inventory.countedOn)} atteindraient ${total > 0 ? '+' : ''}${total}, au-delà de l’écart constaté (${gap > 0 ? '+' : ''}${gap}). ` +
              'Si le comptage était faux, annulez ce constat et enregistrez un nouvel inventaire.');
          }
        }
        entries.push({
          ...target, id: newStockId('m'), quantity,
          effectiveDate: await checkLotDay(lot, input.replacement.effectiveDate, 'La date', today), recordedAt: stamp,
          note: target.note ?? (MOVEMENT_TYPES[target.type].note ? reason : null),
        });
      }
      await adjust(lot, entries, await nextSeq(db));
      await settleNotices(stamp);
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
      if (input.lotId) await checkLotDay(lots[0], countedOn, 'La date de l’inventaire', today);
      let theoretical = 0;
      for (const lot of lots) theoretical += balanceAt(await lotMovements(db, lot.id), countedOn);
      const gap = input.observed - theoretical;
      const stamp = now.toISOString();
      const inventory: StockInventory = {
        id: newStockId('i'), speciesId: input.speciesId, lotId: input.lotId, countedOn, recordedAt: stamp, theoretical, observed: input.observed,
        note: checkNote(input.note, gap !== 0, 'le motif de l’écart'), voidedAt: null, voidReason: null,
      };
      await insertInventory(inventory);
      const allocations = input.lotId ? (gap ? [{ lotId: input.lotId, quantity: gap }] : []) : input.allocations.filter((entry) => entry.quantity !== 0);
      await allocate(inventory, allocations, gap, lots, stamp, today);
      return { id: inventory.id, theoretical, gap };
    }, now).then(({ result, reactivated }) => ({ ...result, reactivated })),

    /** Répartit l’écart restant d’un inventaire entre des lots choisis explicitement. */
    resolveInventory: (inventoryId: string, allocations: { lotId: string; quantity: number }[], now = new Date()) => outcome(async (today) => {
      const inventory = await findInventory(db, inventoryId);
      if (inventory.voidedAt) throw new StockError('Cet inventaire a été annulé.');
      const remaining = inventoryRemaining(inventory, await inventoryMovements(db, inventoryId));
      if (!remaining) throw new StockError('Cet inventaire n’a plus d’écart à répartir.');
      const lots = inventory.lotId ? [await findLot(db, inventory.lotId)] : await db.getAllAsync<StockLot>(`${LOT} WHERE species_id = ?`, inventory.speciesId);
      await allocate(inventory, allocations.filter((entry) => entry.quantity !== 0), remaining, lots, now.toISOString(), today, true);
    }, now),

    /**
     * Annule explicitement un constat d’inventaire erroné (M5R, section C) : le constat reste
     * dans l’historique, l’annulation est motivée et ses ajustements actifs sont compensés.
     */
    voidInventory: (inventoryId: string, reason: string, now = new Date()) => outcome(async () => {
      const inventory = await findInventory(db, inventoryId);
      if (inventory.voidedAt) throw new StockError('Cet inventaire est déjà annulé.');
      const note = checkNote(reason, true, 'le motif de l’annulation')!;
      const stamp = now.toISOString();
      const active = activeMovements(await inventoryMovements(db, inventoryId)).filter((m) => m.inventoryId === inventoryId);
      let seq = await nextSeq(db);
      for (const lotId of [...new Set(active.map((m) => m.lotId))]) {
        seq = await adjust(await findLot(db, lotId), active.filter((m) => m.lotId === lotId).map((m) => ({
          id: newStockId('m'), type: 'correction', direction: m.direction === 1 ? -1 : 1, quantity: m.quantity, effectiveDate: m.effectiveDate,
          recordedAt: stamp, note: `Inventaire annulé : ${note}`, waveId: m.waveId, closureId: null, correctsId: m.id, inventoryId: null,
        })), seq);
      }
      scope!.inventories.add(inventoryId);
      await db.runAsync('INSERT INTO stock_inventory_voids(inventory_id,voided_at,reason) VALUES (?,?,?)', inventoryId, stamp, note);
      await settleNotices(stamp);
    }, now),

    /** Le propriétaire a examiné un signalement hérité : il reste dans l’historique, marqué comme vérifié. */
    acknowledgeNotice: (id: string, now = new Date()) => run(async () => {
      const notice = await db.getFirstAsync<StockNotice>(`${NOTICE} WHERE id = ?`, id);
      if (!notice) throw new StockError('Ce signalement n’existe plus.');
      if (notice.acknowledgedAt) throw new StockError('Ce signalement est déjà vérifié.');
      // Un ajustement daté autrement que son inventaire laisse l’écart du jour compté non traité :
      // il se régularise (redaté ou constat annulé), il ne se valide pas tel quel.
      if (notice.kind === 'adjustment_date') {
        throw new StockError('Cet ajustement contredit la date de son inventaire. Redatez-le au jour de l’inventaire ou annulez le constat.');
      }
      await db.runAsync('UPDATE stock_notices SET acknowledged_at = ? WHERE id = ?', now.toISOString(), id);
    }, now),

    /** Production dont la fin réelle précède l’activation : intégrer ou laisser hors stock. */
    resolveDecision: (waveId: string, choice: 'integrate' | 'historical', now = new Date()) => run(async () => {
      const link = await readLink(db, waveId);
      if (link?.state !== 'decision') throw new StockError('Cette vague n’attend plus de décision.');
      const stamp = now.toISOString();
      if (choice === 'historical') {
        await saveLink({ ...link, state: 'historical', closureId: null, updatedAt: stamp });
        return;
      }
      const cycle = await readCycle(waveId);
      const input = await planFor(waveId, cycle, stamp);
      if (!input) throw new StockError('Cette vague n’est plus clôturée.');
      await apply(integrate({ ...input, link: null }, input.closure.snapshot?.alive ?? null));
    }, now),

    updateLot: (input: LotInfoInput, now = new Date()) => run(async (today) => {
      const lot = await findLot(db, input.lotId);
      const balance = lotBalance(await lotMovements(db, lot.id));
      if (input.archived && !lot.archivedAt && balance !== 0) throw new StockError(`Ce lot contient encore ${balance} poussin(s). Seul un lot épuisé peut être archivé.`);
      const hatchDate = input.hatchDate === null ? null : checkDay(input.hatchDate, 'La date d’éclosion', { today });
      if (hatchDate && hatchDate > lot.originDate) throw new StockError('La date d’éclosion ne peut pas suivre l’entrée en stock.');
      await saveLot({
        ...lot, label: checkLabel(input.label), note: checkNote(input.note, false), hatchDate,
        archivedAt: input.archived ? lot.archivedAt ?? now.toISOString() : null,
      });
    }, now),

    /**
     * Appelé dans la transaction d’un changement du suivi des éclosions : la clôture, le
     * lot, le mouvement et la liaison sont validés ou annulés ensemble. Les garanties
     * chronologiques s’appliquent à tous les chemins qui fixent la fin réelle.
     */
    async onHatchChange(waveId: string, change: HatchChange, after: HatchCycle, now: string) {
      const lot = await productionLot(db, waveId);
      if (change.kind === 'mortality' && lot) {
        const first = await firstStockDay(db, lot.id, ['mortality']);
        if (first && change.value.occurredAt >= first) {
          throw new StockError(`Des décès après clôture de ce lot sont déjà enregistrés dans le stock à partir du ${frenchDay(first)}. ` +
            'Un décès de cette date ne peut plus être rattaché à l’incubation : il serait compté deux fois. Si un décès a été saisi au mauvais endroit, corrigez d’abord le mouvement de stock.');
        }
      }
      if ((change.kind === 'correctEnd' || change.kind === 'close') && lot) {
        const end = change.kind === 'correctEnd' ? change.actualEnd : effectiveEnd(activeClosure(after)!);
        const first = await firstStockDay(db, lot.id);
        if (first && end > first && change.kind === 'correctEnd') {
          throw new StockError(`Des mouvements de stock de ce lot sont datés du ${frenchDay(first)}. ` +
            'La fin réelle ne peut pas leur être postérieure. Ils ne sont jamais déplacés automatiquement : corrigez-les d’abord dans le stock.');
        }
        if (first && end > first) {
          throw new StockError(`Des mouvements de stock de ce lot sont datés à partir du ${frenchDay(first)}, avant la fin réelle indiquée (${frenchDay(end)}). ` +
            'Ils relèvent de la période après clôture et ne sont jamais déplacés automatiquement : ' +
            `indiquez une fin réelle au plus tard le ${frenchDay(first)}, ou corrigez d’abord ces mouvements dans le stock.`);
        }
      }
      if (change.kind !== 'close' && change.kind !== 'reopen' && change.kind !== 'correctEnd') return;
      const meta = await readMeta(db);
      if (!meta) return;
      const touched = newScope();
      touched.waves.add(waveId);
      scope = touched;
      try {
        if (change.kind === 'close') {
          const input = await planFor(waveId, after, now);
          if (input) await apply(planClosure(input));
        }
        await verify(touched, trackingToday(new Date(now)));
      } finally {
        scope = null;
      }
    },

    /** Remplacement intégral (restauration) : l’appelant détient la transaction et a validé `data`. */
    async replaceAll(data: StockData) {
      await db.runAsync('UPDATE app_metadata SET stock_replacing = 1 WHERE singleton = 1');
      await deleteAllStock(db);
      await db.runAsync('UPDATE app_metadata SET stock_activated_at = ?, stock_activation_day = ? WHERE singleton = 1',
        data.meta?.activatedAt ?? null, data.meta?.activationDay ?? null);
      for (const lot of data.lots) await insertLot(lot);
      for (const entry of data.inventories) await insertInventory(entry);
      for (const movement of [...data.movements].sort((a, b) => a.seq - b.seq)) await insertMovement(movement);
      for (const notice of data.notices) {
        await db.runAsync('INSERT INTO stock_notices(id,kind,lot_id,movement_id,inventory_id,detail,acknowledged_at) VALUES (?,?,?,?,?,?,?)',
          notice.id, notice.kind, notice.lotId, notice.movementId, notice.inventoryId, notice.detail, notice.acknowledgedAt);
      }
      for (const link of data.links) await saveLink(link);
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
}

export type StockRepository = ReturnType<typeof createStockRepository>;

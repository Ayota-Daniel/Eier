import type { ProductionLink, StockData, StockInventory, StockLot, StockMeta, StockMovement, StockNotice, StockWave } from '../stock';
import type { BindValue, SqlConnection } from './schema';

/** Lectures du stock partagées par le dépôt, le contrôle ciblé des écritures et la migration M5R. */
export const LOT = `SELECT id, species_id AS speciesId, origin, wave_id AS waveId, origin_date AS originDate, hatch_date AS hatchDate,
  label, note, created_at AS createdAt, archived_at AS archivedAt FROM stock_lots`;
export const MOVEMENT = `SELECT id, seq, lot_id AS lotId, type, direction, quantity, effective_date AS effectiveDate, recorded_at AS recordedAt,
  note, wave_id AS waveId, closure_id AS closureId, corrects_id AS correctsId, inventory_id AS inventoryId FROM stock_movements`;
export const LINK = 'SELECT wave_id AS waveId, lot_id AS lotId, state, closure_id AS closureId, quantity, updated_at AS updatedAt FROM stock_production_links';
/** Un inventaire et son éventuelle annulation (table séparée : le constat reste figé). */
export const INVENTORY = `SELECT i.id AS id, i.species_id AS speciesId, i.lot_id AS lotId, i.counted_on AS countedOn, i.recorded_at AS recordedAt,
  i.theoretical AS theoretical, i.observed AS observed, i.note AS note, v.voided_at AS voidedAt, v.reason AS voidReason
  FROM stock_inventories i LEFT JOIN stock_inventory_voids v ON v.inventory_id = i.id`;
export const NOTICE = `SELECT id, kind, lot_id AS lotId, movement_id AS movementId, inventory_id AS inventoryId, detail,
  acknowledged_at AS acknowledgedAt FROM stock_notices`;

export const marks = (values: readonly unknown[]) => values.map(() => '?').join(',');

export async function readMeta(db: SqlConnection): Promise<StockMeta | null> {
  const row = await db.getFirstAsync<{ activatedAt: string | null; activationDay: string | null }>(
    'SELECT stock_activated_at AS activatedAt, stock_activation_day AS activationDay FROM app_metadata WHERE singleton = 1');
  return row?.activatedAt && row.activationDay ? { activatedAt: row.activatedAt, activationDay: row.activationDay } : null;
}

export async function readStock(db: SqlConnection): Promise<StockData> {
  const [meta, lots, movements, links, inventories, notices] = await Promise.all([
    readMeta(db),
    db.getAllAsync<StockLot>(`${LOT} ORDER BY created_at, id`),
    db.getAllAsync<StockMovement>(`${MOVEMENT} ORDER BY seq`),
    db.getAllAsync<ProductionLink>(`${LINK} ORDER BY wave_id`),
    db.getAllAsync<StockInventory>(`${INVENTORY} ORDER BY i.recorded_at, i.id`),
    db.getAllAsync<StockNotice>(`${NOTICE} ORDER BY id`),
  ]);
  return { meta, lots, movements, links, inventories, notices };
}

type ClosureRow = { waveId: string; id: string; actualEnd: string; reopenedAt: string | null; endCorrection: string | null; snapshot: string | null };

/** Vagues (toutes si `ids` est nul) avec leurs clôtures dans l’ordre : bilan figé et fin réelle. */
export async function readStockWaves(db: SqlConnection, ids: readonly string[] | null): Promise<StockWave[]> {
  if (ids && !ids.length) return [];
  const filter = (column: string) => ids ? ` WHERE ${column} IN (${marks(ids)})` : '';
  const params: BindValue[] = ids ? [...ids] : [];
  const [waves, closures] = await Promise.all([
    db.getAllAsync<{ id: string; speciesId: string }>(`SELECT id, species_id AS speciesId FROM incubation_waves${filter('id')} ORDER BY id`, ...params),
    db.getAllAsync<ClosureRow>(`SELECT wave_id AS waveId, id, actual_end AS actualEnd, reopened_at AS reopenedAt, end_correction AS endCorrection, snapshot
      FROM wave_closures${filter('wave_id')} ORDER BY wave_id, position`, ...params),
  ]);
  const byWave = new Map<string, StockWave>(waves.map((wave) => [wave.id, { ...wave, closures: [] }]));
  for (const row of closures) {
    byWave.get(row.waveId)?.closures.push({
      id: row.id, actualEnd: row.actualEnd, reopenedAt: row.reopenedAt,
      endCorrection: row.endCorrection === null ? null : JSON.parse(row.endCorrection),
      snapshot: row.snapshot === null ? null : { alive: (JSON.parse(row.snapshot) as { alive: number | null }).alive ?? null },
    });
  }
  return [...byWave.values()];
}

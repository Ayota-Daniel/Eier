import { adoptLegacyStock } from '../stock';
import type { SqlConnection } from './schema';
import { readStock, readStockWaves } from './stockRead';

/**
 * Migration 9 (M5R) : reprise d’une base M5, ou d’une base déjà reprise en version 8 par le
 * versionCode 22 (seuls les signalements absents sont ajoutés). Les écritures que les règles
 * M5R refuseraient sont signalées, jamais réécrites ; un lot archivé qui contient des
 * poussins est réactivé. Exécutée dans la transaction de la migration : tout ou rien.
 */
export async function adoptLegacyStockStep(db: SqlConnection): Promise<void> {
  const data = await readStock(db);
  if (!data.meta) return;
  const adopted = adoptLegacyStock(data, await readStockWaves(db, null));
  const known = new Set(data.notices.map((notice) => notice.id));
  for (const notice of adopted.notices) {
    if (known.has(notice.id)) continue;
    await db.runAsync('INSERT INTO stock_notices(id,kind,lot_id,movement_id,inventory_id,detail,acknowledged_at) VALUES (?,?,?,?,?,?,?)',
      notice.id, notice.kind, notice.lotId, notice.movementId, notice.inventoryId, notice.detail, notice.acknowledgedAt);
  }
  const archived = new Map(data.lots.map((lot) => [lot.id, lot.archivedAt]));
  for (const lot of adopted.lots) {
    if (archived.get(lot.id) !== lot.archivedAt) await db.runAsync('UPDATE stock_lots SET archived_at = ? WHERE id = ?', lot.archivedAt, lot.id);
  }
}

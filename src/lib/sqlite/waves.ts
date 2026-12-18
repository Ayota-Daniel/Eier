import type { Wave } from '../storage';
import type { Day } from '../stages';
import type { SqlConnection } from './schema';

export function dayFromKey(key: string): Day {
  const [year, month, day] = key.split('-').map(Number);
  return { year, month, day };
}

type WaveRow = {
  id: string; j0: string; species_id: string; days: string; until_days: string | null;
  added_at: string; destination: Wave['destination']; calendar_id: string | null;
  calendar_title: string | null; calendar_account: string | null; events: string;
  notification_ids: string | null; reminder_hour: number | null; reminder_minutes: number | null;
  calendar_reminder_minutes: number | null; sync_state: Wave['sync']; synced_at: string | null;
  restored: 1 | null; exported_at: string | null; initial_egg_count: number | null; closed: 0 | 1;
};

export async function readWaves(db: SqlConnection): Promise<Wave[]> {
  const rows = await db.getAllAsync<WaveRow>(`SELECT w.*, EXISTS(SELECT 1 FROM wave_closures c WHERE c.wave_id = w.id AND c.reopened_at IS NULL) AS closed
    FROM incubation_waves w ORDER BY j0 DESC, added_at DESC, position`);
  return rows.map((row) => ({
    id: row.id, key: row.j0, j0: dayFromKey(row.j0), speciesId: row.species_id,
    initialEggCount: row.initial_egg_count ?? undefined, closed: row.closed ? true : undefined,
    days: JSON.parse(row.days), until: row.until_days === null ? undefined : JSON.parse(row.until_days),
    addedAt: row.added_at, destination: row.destination, calendarId: row.calendar_id ?? undefined,
    calendarTitle: row.calendar_title ?? undefined, calendarAccount: row.calendar_account ?? undefined,
    events: JSON.parse(row.events), notificationIds: row.notification_ids === null ? undefined : JSON.parse(row.notification_ids),
    reminderHour: row.reminder_hour ?? undefined, reminderMinutes: row.reminder_minutes ?? undefined,
    calendarReminderMinutes: row.calendar_reminder_minutes ?? undefined, sync: row.sync_state,
    syncedAt: row.synced_at ?? undefined, restored: row.restored === 1 ? true : undefined, exportedAt: row.exported_at ?? undefined,
  }));
}

// L'appelant détient une transaction. Les lignes inchangées restent en place et les
// suppressions sont ciblées. Les identifiants restent des clés stables pour M2.
export async function writeWaves(db: SqlConnection, waves: Wave[], replaceInitialCounts = false): Promise<void> {
  const old = await readWaves(db);
  const byId = new Map(old.map((wave, position) => [wave.id, { wave, position }]));
  const desired = new Set(waves.map((wave) => wave.id));
  if (desired.size !== waves.length) throw new Error('Deux vagues partagent le même identifiant.');
  for (const { id } of old) {
    if (desired.has(id)) continue;
    // Le journal du stock n’est jamais supprimé en cascade avec une vague.
    if (await db.getFirstAsync('SELECT 1 FROM stock_lots WHERE wave_id = ?', id)) {
      throw new Error('Cette vague est liée à un lot de poussins du stock. Elle ne peut pas être supprimée : son historique de stock serait perdu.');
    }
    await db.runAsync('DELETE FROM incubation_waves WHERE id = ?', id);
  }
  for (const [position, wave] of waves.entries()) {
    const previous = byId.get(wave.id);
    if (previous?.position === position && JSON.stringify(previous.wave) === JSON.stringify(wave)) continue;
    // Un lot du stock garde l’espèce de sa vague (M5R : tout état validé reste exportable).
    if (previous && previous.wave.speciesId !== wave.speciesId && await db.getFirstAsync('SELECT 1 FROM stock_lots WHERE wave_id = ?', wave.id)) {
      throw new Error('Cette vague est liée à un lot de poussins du stock : son espèce ne peut plus changer.');
    }
    await db.runAsync(`INSERT INTO incubation_waves (
      id,j0,species_id,days,until_days,added_at,destination,calendar_id,calendar_title,calendar_account,
      events,notification_ids,reminder_hour,reminder_minutes,calendar_reminder_minutes,sync_state,synced_at,restored,exported_at,position,initial_egg_count
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET j0=excluded.j0,species_id=excluded.species_id,days=excluded.days,
      until_days=excluded.until_days,added_at=excluded.added_at,destination=excluded.destination,calendar_id=excluded.calendar_id,
      calendar_title=excluded.calendar_title,calendar_account=excluded.calendar_account,events=excluded.events,
      notification_ids=excluded.notification_ids,reminder_hour=excluded.reminder_hour,reminder_minutes=excluded.reminder_minutes,
      calendar_reminder_minutes=excluded.calendar_reminder_minutes,sync_state=excluded.sync_state,synced_at=excluded.synced_at,
      restored=excluded.restored,exported_at=excluded.exported_at,position=excluded.position,
      initial_egg_count=CASE WHEN ? THEN excluded.initial_egg_count ELSE incubation_waves.initial_egg_count END`,
    wave.id, wave.key, wave.speciesId, JSON.stringify(wave.days), wave.until === undefined ? null : JSON.stringify(wave.until),
    wave.addedAt, wave.destination, wave.calendarId ?? null, wave.calendarTitle ?? null, wave.calendarAccount ?? null,
    JSON.stringify(wave.events), wave.notificationIds === undefined ? null : JSON.stringify(wave.notificationIds),
    wave.reminderHour ?? null, wave.reminderMinutes ?? null, wave.calendarReminderMinutes ?? null, wave.sync,
    wave.syncedAt ?? null, wave.restored ? 1 : null, wave.exportedAt ?? null, position, wave.initialEggCount ?? null, replaceInitialCounts ? 1 : 0);
  }
}

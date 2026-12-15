/**
 * Suivi de la synchronisation des vagues avec Google Agenda, et tâche de fond.
 *
 * Quand l'appli écrit dans l'agenda du téléphone, Android envoie ensuite les
 * événements vers Google dès qu'il y a du réseau. On surveille cet envoi :
 * - en continu tant que l'appli est ouverte ;
 * - à chaque retour dans l'appli ;
 * - en tâche de fond (environ toutes les 15 min, selon Android) quand l'appli est fermée.
 * Dès qu'une vague est confirmée, une notification « Vague synchronisée » est affichée.
 */
import * as TaskManager from 'expo-task-manager';
import * as BackgroundTask from 'expo-background-task';
import { getEventsSyncStatus, requestCalendarSync } from '../../modules/eier-sync';
import { cancelScheduledReminder, listScheduledReminders, notificationsAllowed, notifySynced, scheduleReminder, setupNotifications } from './notifications';
import { hasPermission, setEventsReminder, verifyCalendarEvent } from './calendar';
import { addDays, dayFromDate, formatDayShort, formatTime, nextStage } from './stages';
import { Wave, readHistory, waveReminderMinutes, writeHistory } from './storage';
import { withStorage } from './persistence';
import type { KeyValueStore } from './persistenceCore';
import { reconcileReminders, type ReminderStatus } from './reminderPlan';
import { shortName, speciesForWave } from './species';

export const SYNC_TASK = 'eier-sync-check';

/** Vérifie les vagues en attente. Notifie et enregistre celles qui viennent d'être synchronisées. */
export function checkPendingSyncs(): Promise<{ history: Wave[]; changed: boolean }> {
  return withStorage(checkPendingSyncsIn);
}

async function checkPendingSyncsIn(store: KeyValueStore): Promise<{ history: Wave[]; changed: boolean }> {
  const history = await readHistory(store);
  if (!history.some((w) => w.sync === 'pending' && w.events.length) || !(await hasPermission())) {
    return { history, changed: false };
  }
  let changed = false;

  for (const w of history) {
    if (w.sync !== 'pending' || w.events.length === 0) continue;
    const statuses = await getEventsSyncStatus(w.events.map((e) => e.eventId));
    if (!statuses || statuses.length !== w.events.length) continue;

    const existing = statuses.filter((s) => s.exists);
    if (existing.length === 0) {
      w.sync = 'missing';
      changed = true;
      continue;
    }
    if (existing.length === w.events.length && existing.every((s) => s.accountType === 'LOCAL')) {
      w.sync = 'device';
      changed = true;
      continue;
    }
    if (existing.length === w.events.length && existing.every((s) => s.synced)) {
      w.sync = 'synced';
      w.syncedAt = new Date().toISOString();
      changed = true;
      if (!w.closed) await notifySynced(w.j0, speciesForWave(w), w.calendarAccount || w.calendarTitle, w.events.length);
    }
  }

  if (changed) return { history: await writeHistory(store, history), changed };
  return { history, changed };
}

/** Demande à Android de lancer la synchro des agendas qui ont des vagues en attente. */
async function nudgePendingSyncs(history: Wave[]): Promise<void> {
  const ids = new Set(history.filter((w) => w.sync === 'pending' && w.calendarId).map((w) => w.calendarId!));
  for (const id of ids) {
    try {
      await requestCalendarSync(id);
    } catch {
      // best effort
    }
  }
}

export type ReminderResult = { history: Wave[]; status: ReminderStatus };

export function rearmReminders(): Promise<ReminderResult> {
  return withStorage(async (store) => rearmRemindersIn(store, await readHistory(store)));
}

// Une restauration ou mutation a déjà validé son écriture quand elle appelle cette fonction.
export async function rearmRemindersIn(store: KeyValueStore, history: Wave[], force = true): Promise<ReminderResult> {
  try {
    await setupNotifications();
    const result = await reconcileReminders(history, {
      allowed: notificationsAllowed,
      list: listScheduledReminders,
      cancel: cancelScheduledReminder,
      schedule: scheduleReminder,
    }, Date.now, force);
    if (result.history.some((w, index) => JSON.stringify(w.notificationIds) !== JSON.stringify(history[index].notificationIds))) {
      await writeHistory(store, result.history);
    }
    return result;
  } catch {
    return { history, status: 'failed' };
  }
}

/** Heure actuellement posée sur les événements d'agenda de la vague (8h00 avant la 1.3.0). */
function calendarMinutes(w: Wave): number {
  return w.calendarReminderMinutes ?? w.reminderMinutes ?? (w.reminderHour ?? 8) * 60;
}

/** Mémorise l'heure réellement posée dans l'agenda si elle ne l'était pas encore (vagues ≤ 1.4.1). */
function snapshotCalendarMinutes(w: Wave): boolean {
  if (!w.events.length || w.calendarReminderMinutes !== undefined) return false;
  w.calendarReminderMinutes = calendarMinutes(w);
  return true;
}

/**
 * Aligne l'alarme des événements d'agenda sur l'heure de chaque vague (vagues anciennes,
 * heure modifiée pendant que l'accès à l'agenda était refusé…). Sans accès à l'agenda :
 * réessayé au prochain lancement.
 */
export function syncCalendarReminders(calendarGranted: boolean): Promise<Wave[] | null> {
  return withStorage((store) => syncCalendarRemindersIn(store, calendarGranted));
}

async function syncCalendarRemindersIn(store: KeyValueStore, calendarGranted: boolean): Promise<Wave[] | null> {
  const history = await readHistory(store);
  let changed = false;
  for (const w of history) {
    if (w.closed) continue;
    if (snapshotCalendarMinutes(w)) changed = true;
    const wanted = waveReminderMinutes(w);
    if (w.reminderMinutes === undefined) {
      w.reminderMinutes = wanted;
      changed = true;
    }
    if (w.events.length === 0 || calendarMinutes(w) === wanted) continue;
    if (!calendarGranted) continue;
    if (w.restored && w.calendarId) {
      try {
        for (const { eventId } of w.events) await verifyCalendarEvent(eventId, w.calendarId, wanted);
      } catch {
        continue;
      }
    } else await setEventsReminder(w.events.map((e) => e.eventId), wanted);
    w.calendarReminderMinutes = wanted;
    changed = true;
  }
  return changed ? writeHistory(store, history) : null;
}

/** Change l'heure du rappel d'UNE vague : agenda (si autorisé) puis notifications de l'appli. */
export function setWaveReminder(waveId: string, minutes: number, calendarGranted: boolean): Promise<ReminderResult> {
  return withStorage(async (store) => {
    const history = await readHistory(store);
    const w = history.find((x) => x.id === waveId);
    if (!w || w.closed) return { history, status: 'ok' };
    snapshotCalendarMinutes(w);
    w.reminderMinutes = minutes;
    await writeHistory(store, history);
    const updated = await syncCalendarRemindersIn(store, calendarGranted);
    return rearmRemindersIn(store, updated ?? history, false);
  });
}

export function refreshPendingSyncs(): Promise<{ history: Wave[]; changed: boolean }> {
  return withStorage(async (store) => {
    await nudgePendingSyncs(await readHistory(store));
    return checkPendingSyncsIn(store);
  });
}

/** Texte de la notification de veille : le prochain rappel à venir. */
export function keepAliveText(history: Wave[]): string {
  const now = Date.now();
  const today = dayFromDate(new Date());
  let best: { at: number; text: string } | null = null;
  for (const w of history) {
    if (w.closed) continue;
    const species = speciesForWave(w);
    const minutes = waveReminderMinutes(w);
    for (let day = today, i = 0; i < 2; i++) {
      const next = nextStage(w.j0, species, day);
      if (!next) break;
      const at = new Date(next.day.year, next.day.month - 1, next.day.day, Math.floor(minutes / 60), minutes % 60).getTime();
      if (at > now) {
        if (!best || at < best.at) {
          best = { at, text: `${next.stage.label} · ${shortName(species)} — ${formatDayShort(next.day)} à ${formatTime(minutes)}` };
        }
        break;
      }
      // Étape d'aujourd'hui dont l'heure est passée : regarder la suivante.
      day = addDays(next.day, 1);
    }
  }
  return best ? `Prochain rappel : ${best.text}` : 'Aucun rappel à venir. Ajoutez une vague pour être prévenu le jour J.';
}

// ---- Tâche de fond ------------------------------------------------------------
// Doit être définie au chargement du bundle JS (importé depuis index.ts).

TaskManager.defineTask(SYNC_TASK, async () => {
  try {
    return await withStorage(async (store) => {
      const result = await rearmRemindersIn(store, await readHistory(store));
      if (result.history.some((w) => w.sync === 'pending')) {
        await nudgePendingSyncs(result.history);
        await checkPendingSyncsIn(store);
      }
      return result.status === 'failed' ? BackgroundTask.BackgroundTaskResult.Failed : BackgroundTask.BackgroundTaskResult.Success;
    });
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export async function registerSyncTask(): Promise<void> {
  try {
    const status = await BackgroundTask.getStatusAsync();
    if (status !== BackgroundTask.BackgroundTaskStatus.Available) return;
    if (await TaskManager.isTaskRegisteredAsync(SYNC_TASK)) return;
    await BackgroundTask.registerTaskAsync(SYNC_TASK, { minimumInterval: 15 });
  } catch {
    // tâche de fond indisponible : le suivi se fera à l'ouverture de l'appli
  }
}

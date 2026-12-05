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
import { cancelAllReminders, cancelReminders, notificationsAllowed, notifySynced, scheduleWaveReminders } from './notifications';
import { setEventsReminder } from './calendar';
import { getReminderMinutes } from './settings';
import { Wave, loadHistory, saveHistory } from './storage';
import { speciesForWave } from './species';

export const SYNC_TASK = 'eier-sync-check';

/**
 * Exécute les reprogrammations l'une après l'autre : au démarrage, le retour au premier plan
 * (après une demande de permission) peut les relancer en même temps → doublons de notifications.
 */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

/** Vérifie les vagues en attente. Notifie et enregistre celles qui viennent d'être synchronisées. */
export async function checkPendingSyncs(): Promise<{ history: Wave[]; changed: boolean }> {
  const history = await loadHistory();
  let changed = false;

  for (const w of history) {
    if (w.sync !== 'pending' || w.events.length === 0) continue;
    const statuses = await getEventsSyncStatus(w.events.map((e) => e.eventId));
    if (!statuses) continue;

    const existing = statuses.filter((s) => s.exists);
    if (existing.length === 0) {
      w.sync = 'missing';
      changed = true;
      continue;
    }
    if (existing.some((s) => s.accountType === 'LOCAL')) {
      w.sync = 'device';
      changed = true;
      continue;
    }
    if (existing.every((s) => s.synced)) {
      w.sync = 'synced';
      w.syncedAt = new Date().toISOString();
      changed = true;
      await notifySynced(w.j0, speciesForWave(w), w.calendarAccount || w.calendarTitle);
    }
  }

  if (changed) return { history: await saveHistory(history), changed };
  return { history, changed };
}

/** Demande à Android de lancer la synchro des agendas qui ont des vagues en attente. */
export async function nudgePendingSyncs(history: Wave[]): Promise<void> {
  const ids = new Set(history.filter((w) => w.sync === 'pending' && w.calendarId).map((w) => w.calendarId!));
  for (const id of ids) {
    try {
      await requestCalendarSync(id);
    } catch {
      // best effort
    }
  }
}

/**
 * Réarme TOUS les rappels de l'appli à partir de l'historique.
 *
 * Android efface les alarmes d'une appli quand elle est « forcée à l'arrêt » — ce que font
 * certains téléphones (Tecno, Infinix, Xiaomi…) quand on la balaie des applis récentes ou
 * via leur « nettoyeur ». On reprogramme donc tout à chaque ouverture de l'appli et à chaque
 * passage de la tâche de fond. Couvre aussi : vagues de la v1.0 sans rappels, rappels créés
 * pendant que les notifications étaient refusées, changement d'heure de rappel.
 */
export function rearmReminders(): Promise<Wave[]> {
  return serial(rearmRemindersNow);
}

async function rearmRemindersNow(): Promise<Wave[]> {
  const history = await loadHistory();
  const allowed = await notificationsAllowed();
  const minutes = await getReminderMinutes();
  if (allowed) await cancelAllReminders();
  for (const w of history) {
    w.notificationIds = allowed ? await scheduleWaveReminders(w.j0, speciesForWave(w), minutes) : [];
  }
  return saveHistory(history);
}

/** Heure de rappel posée sur les événements d'agenda d'une vague (minutes après minuit). */
export function waveReminderMinutes(w: Wave): number {
  return w.reminderMinutes ?? (w.reminderHour ?? 8) * 60;
}

/**
 * Met l'alarme des événements d'agenda à l'heure choisie dans les Réglages, pour les vagues
 * créées avec une autre heure (8h avant la 1.3.0, ou heure changée depuis). Nécessite l'accès
 * à l'agenda ; sinon réessayé au prochain lancement.
 */
export function applyReminderTime(calendarGranted: boolean): Promise<Wave[] | null> {
  return serial(() => applyReminderTimeNow(calendarGranted));
}

async function applyReminderTimeNow(calendarGranted: boolean): Promise<Wave[] | null> {
  const history = await loadHistory();
  const minutes = await getReminderMinutes();
  let changed = false;
  for (const w of history) {
    if (waveReminderMinutes(w) === minutes) continue;
    if (w.destination === 'calendar' && w.events.length > 0) {
      if (!calendarGranted) continue;
      await setEventsReminder(w.events.map((e) => e.eventId), minutes);
    }
    w.reminderMinutes = minutes;
    changed = true;
  }
  return changed ? saveHistory(history) : null;
}

export async function removeReminders(w: Wave): Promise<void> {
  await cancelReminders(w.notificationIds);
}

// ---- Tâche de fond ------------------------------------------------------------
// Doit être définie au chargement du bundle JS (importé depuis index.ts).

TaskManager.defineTask(SYNC_TASK, async () => {
  try {
    await rearmReminders(); // au cas où Android aurait effacé les alarmes
    const history = await loadHistory();
    if (!history.some((w) => w.sync === 'pending')) return BackgroundTask.BackgroundTaskResult.Success;
    await nudgePendingSyncs(history);
    await checkPendingSyncs();
    return BackgroundTask.BackgroundTaskResult.Success;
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

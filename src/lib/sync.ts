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
import { cancelReminders, notifySynced, scheduleWaveReminders } from './notifications';
import { Wave, loadHistory, saveHistory } from './storage';
import { getSpecies } from './species';

export const SYNC_TASK = 'eier-sync-check';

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
      await notifySynced(w.j0, getSpecies(w.speciesId), w.calendarAccount || w.calendarTitle);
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

/** Programme les rappels des vagues qui n'en ont pas encore (vagues venant de la v1.0). */
export async function scheduleMissingReminders(): Promise<Wave[] | null> {
  const history = await loadHistory();
  let changed = false;
  for (const w of history) {
    if (w.notificationIds !== undefined) continue;
    w.notificationIds = await scheduleWaveReminders(w.j0, getSpecies(w.speciesId));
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

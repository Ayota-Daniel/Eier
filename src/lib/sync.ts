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
import { DEFAULT_REMINDER_MINUTES, addDays, dayFromDate, formatDayShort, formatTime, nextStage } from './stages';
import { Wave, loadHistory, saveHistory } from './storage';
import { shortName, speciesForWave } from './species';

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
  if (allowed) await cancelAllReminders();
  for (const w of history) {
    w.notificationIds = allowed ? await scheduleWaveReminders(w.j0, speciesForWave(w), waveReminderMinutes(w)) : [];
  }
  return saveHistory(history);
}

/**
 * Heure du rappel d'une vague (minutes après minuit). Avant la 1.4.2 l'heure était commune à
 * toutes les vagues : les vagues de la 1.3.x sans heure enregistrée sont à 6h00.
 */
export function waveReminderMinutes(w: Wave): number {
  return w.reminderMinutes ?? (w.reminderHour !== undefined ? w.reminderHour * 60 : DEFAULT_REMINDER_MINUTES);
}

/** Heure actuellement posée sur les événements d'agenda de la vague (8h00 avant la 1.3.0). */
function calendarMinutes(w: Wave): number {
  return w.calendarReminderMinutes ?? w.reminderMinutes ?? (w.reminderHour ?? 8) * 60;
}

/** Mémorise l'heure réellement posée dans l'agenda si elle ne l'était pas encore (vagues ≤ 1.4.1). */
function snapshotCalendarMinutes(w: Wave): boolean {
  if (w.destination !== 'calendar' || w.calendarReminderMinutes !== undefined) return false;
  w.calendarReminderMinutes = calendarMinutes(w);
  return true;
}

/**
 * Aligne l'alarme des événements d'agenda sur l'heure de chaque vague (vagues anciennes,
 * heure modifiée pendant que l'accès à l'agenda était refusé…). Sans accès à l'agenda :
 * réessayé au prochain lancement.
 */
export function syncCalendarReminders(calendarGranted: boolean): Promise<Wave[] | null> {
  return serial(() => syncCalendarRemindersNow(calendarGranted));
}

async function syncCalendarRemindersNow(calendarGranted: boolean): Promise<Wave[] | null> {
  const history = await loadHistory();
  let changed = false;
  for (const w of history) {
    if (snapshotCalendarMinutes(w)) changed = true;
    const wanted = waveReminderMinutes(w);
    if (w.reminderMinutes === undefined) {
      w.reminderMinutes = wanted;
      changed = true;
    }
    if (w.destination !== 'calendar' || w.events.length === 0 || calendarMinutes(w) === wanted) continue;
    if (!calendarGranted) continue;
    await setEventsReminder(w.events.map((e) => e.eventId), wanted);
    w.calendarReminderMinutes = wanted;
    changed = true;
  }
  return changed ? saveHistory(history) : null;
}

/** Change l'heure du rappel d'UNE vague : agenda (si autorisé) puis notifications de l'appli. */
export async function setWaveReminder(waveId: string, minutes: number, calendarGranted: boolean): Promise<Wave[]> {
  await serial(async () => {
    const history = await loadHistory();
    const w = history.find((x) => x.id === waveId);
    if (!w) return;
    snapshotCalendarMinutes(w); // avant de changer l'heure voulue (vagues ≤ 1.4.1)
    w.reminderMinutes = minutes;
    await saveHistory(history);
  });
  await syncCalendarReminders(calendarGranted);
  return rearmReminders();
}

/** Texte de la notification de veille : le prochain rappel à venir. */
export function keepAliveText(history: Wave[]): string {
  const now = Date.now();
  const today = dayFromDate(new Date());
  let best: { at: number; text: string } | null = null;
  for (const w of history) {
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

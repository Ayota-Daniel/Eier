/**
 * Notifications locales de l'appli (fonctionnent sans Internet) :
 * - un rappel le jour de chaque étape, à l'heure choisie pour la vague (6h00 par défaut) ;
 * - une notification quand une vague est confirmée synchronisée avec Google Agenda.
 *
 * Elles sont programmées dans Android (AlarmManager) et survivent au redémarrage du téléphone.
 * Les rappels utilisent le mode « réveil » (setAlarmClock) : Android et les économiseurs de
 * batterie des constructeurs ne les retardent pas, contrairement aux alarmes ordinaires.
 */
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

import { Day, formatDay, lotLabel, planWave, reminderDate } from './stages';
import { Species, shortName } from './species';

// AndroidImportance est réexporté via « export * » : le plugin ESLint import ne le voit pas.
// eslint-disable-next-line import/namespace
const HIGH = Notifications.AndroidImportance.HIGH;
// eslint-disable-next-line import/namespace
const DEFAULT = Notifications.AndroidImportance.DEFAULT;

const CHANNEL_REMINDERS = 'rappels';
const CHANNEL_SYNC = 'synchro';

let ready = false;

export async function setupNotifications(): Promise<void> {
  if (ready) return;
  ready = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL_REMINDERS, {
      name: "Rappels d'incubation",
      description: 'Le jour de chaque étape (mirage, éclosoir, éclosion)',
      importance: HIGH,
      vibrationPattern: [0, 250, 150, 250],
    });
    await Notifications.setNotificationChannelAsync(CHANNEL_SYNC, {
      name: 'Synchronisation agenda',
      description: 'Confirmation que les événements sont arrivés dans Google Agenda',
      importance: DEFAULT,
    });
  }
}

export async function notificationsAllowed(): Promise<boolean> {
  const p = await Notifications.getPermissionsAsync();
  return p.granted;
}

export async function askNotificationPermission(): Promise<{ granted: boolean; canAskAgain: boolean }> {
  const p = await Notifications.requestPermissionsAsync();
  return { granted: p.granted, canAskAgain: p.canAskAgain };
}

/** Programme les rappels des étapes à venir. Retourne les identifiants des notifications. */
export async function scheduleWaveReminders(j0: Day, species: Species, minutes: number): Promise<string[]> {
  await setupNotifications();
  const now = Date.now();
  const ids: string[] = [];
  for (const ev of planWave(j0, species)) {
    const when = reminderDate(ev.day, minutes);
    if (when.getTime() <= now) continue; // étape déjà passée
    try {
      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title: `${ev.stage.emoji} ${ev.stage.label} aujourd'hui`,
          body: `${shortName(species)} · ${lotLabel(j0)} — ${ev.stage.span === `J${ev.stage.offsetDays}` ? `J${ev.stage.offsetDays} de l'incubation.` : `J${ev.stage.offsetDays} (fenêtre ${ev.stage.span}).`}`,
          data: { lot: formatDay(j0), stage: ev.stage.key, species: species.id },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: when,
          channelId: CHANNEL_REMINDERS,
          delivery: 'alarmClock',
        },
      });
      ids.push(id);
    } catch {
      // permission refusée : on continue sans planter
    }
  }
  return ids;
}

/** Notification d'essai dans 1 minute : pour vérifier qu'elle arrive appli fermée. */
export async function scheduleTestNotification(): Promise<boolean> {
  await setupNotifications();
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: '🔔 Test Eier réussi',
        body: 'Les rappels arrivent bien, même appli fermée. Vous serez prévenu le jour de chaque étape.',
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(Date.now() + 60_000),
        channelId: CHANNEL_REMINDERS,
        delivery: 'alarmClock',
      },
    });
    return true;
  } catch {
    return false;
  }
}

/** Annule tous les rappels programmés par l'appli (avant de tout reprogrammer). */
export async function cancelAllReminders(): Promise<void> {
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch {
    // rien à annuler
  }
}

export async function cancelReminders(ids: string[] | undefined): Promise<void> {
  for (const id of ids ?? []) {
    try {
      await Notifications.cancelScheduledNotificationAsync(id);
    } catch {
      // déjà passée / supprimée
    }
  }
}

export async function notifySynced(j0: Day, species: Species, calendarName?: string): Promise<void> {
  await setupNotifications();
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: '✅ Vague synchronisée',
        body: `${shortName(species)} · ${lotLabel(j0)} : les 4 étapes sont dans ${calendarName ? `« ${calendarName} »` : 'Google Agenda'}.`,
      },
      trigger: { channelId: CHANNEL_SYNC },
    });
  } catch {
    // notifications refusées
  }
}

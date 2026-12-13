/**
 * Notifications locales de l'appli (fonctionnent sans Internet) :
 * - un rappel le jour de chaque étape, à l'heure choisie pour la vague (6h00 par défaut) ;
 * - une notification quand une vague est confirmée synchronisée avec Google Agenda.
 *
 * Elles sont programmées dans Android (alarmes exactes, AlarmManager) et survivent au
 * redémarrage du téléphone. Pas de mode « réveil » : il afficherait une icône ⏰ permanente
 * dans la barre d'état. Les rappels de l'agenda restent le filet de sécurité.
 */
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

import { Day, lotLabel } from './stages';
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
  ready = true;
}

export async function notificationsAllowed(): Promise<boolean> {
  const p = await Notifications.getPermissionsAsync();
  return p.granted;
}

export async function askNotificationPermission(): Promise<{ granted: boolean; canAskAgain: boolean }> {
  const p = await Notifications.requestPermissionsAsync();
  return { granted: p.granted, canAskAgain: p.canAskAgain };
}

export function listScheduledReminders() {
  return Notifications.getAllScheduledNotificationsAsync();
}

export function cancelScheduledReminder(id: string) {
  return Notifications.cancelScheduledNotificationAsync(id);
}

export function scheduleReminder(identifier: string, date: Date, title: string, body: string) {
  return Notifications.scheduleNotificationAsync({
    identifier,
    content: { title, body, data: { kind: 'eier-wave-reminder', reminderAt: date.getTime() } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date, channelId: CHANNEL_REMINDERS },
  });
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
      },
    });
    return true;
  } catch {
    return false;
  }
}

export async function notifySynced(j0: Day, species: Species, calendarName?: string, count = 4): Promise<void> {
  await setupNotifications();
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: '✅ Vague synchronisée',
        body: `${shortName(species)} · ${lotLabel(j0)} : ${count === 1 ? 'une étape est' : `les ${count} étapes sont`} dans ${calendarName ? `« ${calendarName} »` : 'Google Agenda'}.`,
      },
      trigger: { channelId: CHANNEL_SYNC },
    });
  } catch {
    // notifications refusées
  }
}

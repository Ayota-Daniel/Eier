/**
 * Réglages de l'appli mémorisés sur le téléphone (AsyncStorage).
 * Lus aussi par la tâche de fond : toujours passer par ces fonctions.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DEFAULT_REMINDER_MINUTES } from './stages';

const KEY_REMINDER = 'eier.reminder.v1';

/** Heure du rappel proposée pour les NOUVELLES vagues, en minutes après minuit (360 = 6h00). */
export async function getReminderMinutes(): Promise<number> {
  try {
    const v = Number(await AsyncStorage.getItem(KEY_REMINDER));
    return Number.isInteger(v) && v > 0 && v < 24 * 60 ? v : DEFAULT_REMINDER_MINUTES;
  } catch {
    return DEFAULT_REMINDER_MINUTES;
  }
}

export async function setReminderMinutes(minutes: number): Promise<void> {
  await AsyncStorage.setItem(KEY_REMINDER, String(Math.round(minutes)));
}

// ---- Veille et arrêts forcés ---------------------------------------------------

const KEY_KEEPALIVE = 'eier.keepalive.v1';
const KEY_EXIT_SEEN = 'eier.lastexit.v1';

/** Veille en arrière-plan activée ? (non par défaut : option pour les téléphones qui ferment Eier) */
export async function getKeepAlivePref(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(KEY_KEEPALIVE)) === 'on';
  } catch {
    return false;
  }
}

export async function setKeepAlivePref(on: boolean): Promise<void> {
  await AsyncStorage.setItem(KEY_KEEPALIVE, on ? 'on' : 'off');
}

/** Horodatage du dernier arrêt forcé déjà signalé à l'utilisateur. */
export async function getSeenExit(): Promise<number> {
  try {
    return Number(await AsyncStorage.getItem(KEY_EXIT_SEEN)) || 0;
  } catch {
    return 0;
  }
}

export async function setSeenExit(timestamp: number): Promise<void> {
  await AsyncStorage.setItem(KEY_EXIT_SEEN, String(timestamp));
}

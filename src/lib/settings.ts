/**
 * Réglages de l'appli mémorisés sur le téléphone (AsyncStorage).
 * Lus aussi par la tâche de fond : toujours passer par ces fonctions.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DEFAULT_REMINDER_MINUTES } from './stages';

const KEY_REMINDER = 'eier.reminder.v1';

/** Heure du rappel du jour J, en minutes après minuit (360 = 6h00). */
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

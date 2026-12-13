/**
 * Réglages de l'appli mémorisés sur le téléphone (SQLite).
 * Lus aussi par la tâche de fond : toujours passer par ces fonctions.
 */
import { withStorage } from './persistence';
import { KEYS } from './persistenceCore';
import { DEFAULT_REMINDER_MINUTES } from './stages';
import type { ThemePref } from './backupFormat';

export function decodeReminderMinutes(raw: string | null): number {
  if (raw === null || raw.trim() === '') return DEFAULT_REMINDER_MINUTES;
  const minutes = Number(raw);
  return Number.isInteger(minutes) && minutes >= 0 && minutes < 24 * 60 ? minutes : DEFAULT_REMINDER_MINUTES;
}

export function getReminderMinutes(): Promise<number> {
  return withStorage(async (store) => decodeReminderMinutes(await store.getItem(KEYS.reminder)));
}

export function setReminderMinutes(minutes: number): Promise<void> {
  return withStorage((store) => store.setItem(KEYS.reminder, String(minutes)));
}

export function decodeTheme(raw: string | null): ThemePref {
  return raw === 'light' || raw === 'dark' ? raw : 'system';
}

export function getThemePref(): Promise<ThemePref> {
  return withStorage(async (store) => decodeTheme(await store.getItem(KEYS.theme)));
}

export function setThemePref(pref: ThemePref): Promise<void> {
  return withStorage((store) => pref === 'system' ? store.removeItem(KEYS.theme) : store.setItem(KEYS.theme, pref));
}

// ---- Veille et arrêts forcés ---------------------------------------------------

/** Veille en arrière-plan activée ? (non par défaut : option pour les téléphones qui ferment Eier) */
export async function getKeepAlivePref(): Promise<boolean> {
  return (await withStorage((store) => store.getItem(KEYS.keepAlive))) === 'on';
}

export async function setKeepAlivePref(on: boolean): Promise<void> {
  await withStorage((store) => store.setItem(KEYS.keepAlive, on ? 'on' : 'off'));
}

/** Horodatage du dernier arrêt forcé déjà signalé à l'utilisateur. */
export async function getSeenExit(): Promise<number> {
  return Number(await withStorage((store) => store.getItem(KEYS.lastExit))) || 0;
}

export async function setSeenExit(timestamp: number): Promise<void> {
  await withStorage((store) => store.setItem(KEYS.lastExit, String(timestamp)));
}

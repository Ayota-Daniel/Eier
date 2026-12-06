/**
 * Données locales de l'appli (AsyncStorage) : agenda de destination + historique des vagues.
 * Rien ne quitte le téléphone.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CreatedEvent } from './calendar';
import { Day, dayKey } from './stages';
import { DEFAULT_SPECIES_ID, LEGACY_DAYS_V120, StageDays, getSpecies } from './species';

const KEY_DEST = 'eier.calendar.v1';
const KEY_HISTORY = 'eier.history.v1';
const KEY_SPECIES = 'eier.species.v1';

/** Où écrire les vagues : un agenda du téléphone, ou nulle part (mode local). */
export type Destination =
  | { kind: 'local' }
  | { kind: 'calendar'; id: string; title: string; account: string; color?: string };

/**
 * État de synchronisation d'une vague :
 * - local   : enregistrée uniquement dans l'appli (pas d'agenda)
 * - pending : écrite dans l'agenda du téléphone, en attente d'envoi vers Google
 * - synced  : confirmée par le serveur (Google Agenda)
 * - device  : écrite dans un agenda propre au téléphone (pas de compte en ligne)
 * - missing : les événements ont été supprimés de l'agenda
 */
export type SyncState = 'local' | 'pending' | 'synced' | 'device' | 'missing';

export type Wave = {
  id: string;
  /** Date J0 au format AAAA-MM-JJ */
  key: string;
  j0: Day;
  /** Espèce incubée (voir species.ts). Absent sur les vagues des versions < 1.2 = poule. */
  speciesId: string;
  /** Jours des étapes au moment de la création (le catalogue peut changer ensuite). */
  days?: StageDays;
  until?: Partial<StageDays>;
  addedAt: string; // ISO
  destination: 'local' | 'calendar';
  calendarId?: string;
  calendarTitle?: string;
  calendarAccount?: string;
  events: CreatedEvent[];
  /** Notifications locales programmées. `undefined` = pas encore programmées (migration). */
  notificationIds?: string[];
  /** Heure des rappels (notifications + alarmes d'agenda) au moment de leur programmation. Absent = 8h (≤ 1.2.1). */
  reminderHour?: number;
  /** Heure du rappel de cette vague, en minutes après minuit (choisie à l'ajout, modifiable). */
  reminderMinutes?: number;
  /** Heure actuellement posée sur les événements d'agenda (si différente : mise à jour en attente). */
  calendarReminderMinutes?: number;
  sync: SyncState;
  syncedAt?: string;
  exportedAt?: string;
};

// ---- Destination ---------------------------------------------------------

export async function loadDestination(): Promise<Destination | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY_DEST);
    if (!raw) return null;
    const v = JSON.parse(raw);
    // Ancien format (v1.0) : { id, title, account, color }
    if (!v.kind) return { kind: 'calendar', id: v.id, title: v.title, account: v.account, color: v.color };
    return v as Destination;
  } catch {
    return null;
  }
}

export async function saveDestination(d: Destination): Promise<void> {
  await AsyncStorage.setItem(KEY_DEST, JSON.stringify(d));
}

// ---- Historique ------------------------------------------------------------

/** Convertit les vagues enregistrées par la v1.0 (champ `method`). */
/** Jours utilisés par les versions ≤ 1.2.0, qui ne les enregistraient pas dans la vague. */
function legacyDays(speciesId: string): StageDays {
  return LEGACY_DAYS_V120[speciesId] ?? getSpecies(speciesId).days;
}

function migrate(w: any): Wave {
  if (w.destination) {
    const speciesId = w.speciesId ?? DEFAULT_SPECIES_ID;
    return { ...w, speciesId, days: w.days ?? legacyDays(speciesId) } as Wave;
  }
  const fromCal = w.method === 'calendar';
  return {
    id: w.addedAt ?? String(Math.random()),
    key: w.key ?? dayKey(w.j0),
    j0: w.j0,
    speciesId: DEFAULT_SPECIES_ID,
    days: legacyDays(DEFAULT_SPECIES_ID),
    addedAt: w.addedAt,
    destination: fromCal ? 'calendar' : 'local',
    calendarTitle: w.calendarTitle,
    events: w.events ?? [],
    notificationIds: undefined,
    sync: fromCal ? 'pending' : 'local',
    exportedAt: fromCal ? undefined : w.addedAt,
  };
}

function sortWaves(list: Wave[]): Wave[] {
  // La plus récente mise en incubateur en premier.
  return [...list].sort((a, b) => b.key.localeCompare(a.key) || b.addedAt.localeCompare(a.addedAt));
}

export async function loadHistory(): Promise<Wave[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY_HISTORY);
    const list = raw ? (JSON.parse(raw) as any[]) : [];
    return sortWaves(list.map(migrate));
  } catch {
    return [];
  }
}

export async function saveHistory(list: Wave[]): Promise<Wave[]> {
  const sorted = sortWaves(list);
  await AsyncStorage.setItem(KEY_HISTORY, JSON.stringify(sorted));
  return sorted;
}

/** Lecture-modification-écriture d'une ou plusieurs vagues (par id). */
export async function updateWaves(patch: (w: Wave) => Wave | null): Promise<Wave[]> {
  const list = await loadHistory();
  const next: Wave[] = [];
  for (const w of list) {
    const r = patch(w);
    if (r) next.push(r);
  }
  return saveHistory(next);
}

export function newWaveId(): string {
  return `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
}

// ---- Dernière espèce choisie ------------------------------------------------------

export async function loadLastSpecies(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(KEY_SPECIES);
  } catch {
    return null;
  }
}

export async function saveLastSpecies(id: string): Promise<void> {
  await AsyncStorage.setItem(KEY_SPECIES, id);
}

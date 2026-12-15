/**
 * Données locales de l'appli (SQLite) : agenda de destination + historique des vagues.
 * Rien ne quitte le téléphone.
 */
import { withStorage } from './persistence';
import { KEYS, type KeyValueStore } from './persistenceCore';
import type { CreatedEvent } from './calendar';
import { DEFAULT_REMINDER_MINUTES, Day, dayKey } from './stages';
import { DEFAULT_SPECIES_ID, LEGACY_DAYS_V120, StageDays, getSpecies } from './species';

/** Où écrire les vagues : un agenda du téléphone, ou nulle part (mode local). */
export type Destination =
  | { kind: 'local' }
  | { kind: 'calendar'; id: string; title: string; account: string; color?: string | null };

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
  /** Quantité à la mise en incubation, absente sur les anciennes vagues. */
  initialEggCount?: number;
  /** État dérivé d’une clôture réelle active. */
  closed?: true;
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
  /** Vague issue d’une restauration et éligible à l’envoi facultatif. */
  restored?: true;
  exportedAt?: string;
};

// ---- Destination ---------------------------------------------------------

export function decodeDestination(raw: string | null): Destination | null {
  if (!raw) return null;
  const v = JSON.parse(raw);
  // Ancien format (v1.0) : { id, title, account, color }
  if (!v.kind) return { kind: 'calendar', id: v.id, title: v.title, account: v.account, color: v.color };
  return v as Destination;
}

export async function readDestination(store: KeyValueStore): Promise<Destination | null> {
  return decodeDestination(await store.getItem(KEYS.destination));
}

export function loadDestination(): Promise<Destination | null> {
  return withStorage(readDestination);
}

export async function saveDestination(d: Destination): Promise<void> {
  await withStorage((store) => store.setItem(KEYS.destination, JSON.stringify(d)));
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

export function sortWaves(list: Wave[]): Wave[] {
  // La plus récente mise en incubateur en premier.
  return [...list].sort((a, b) => b.key.localeCompare(a.key) || b.addedAt.localeCompare(a.addedAt));
}

export function decodeHistory(raw: string | null): Wave[] {
  const list: unknown = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(list)) throw new Error('L’historique des vagues est illisible.');
  return sortWaves(list.map(migrate));
}

export async function readHistory(store: KeyValueStore): Promise<Wave[]> {
  return store.readWaves ? store.readWaves() : decodeHistory(await store.getItem(KEYS.history));
}

export async function writeHistory(store: KeyValueStore, list: Wave[]): Promise<Wave[]> {
  const sorted = sortWaves(list);
  if (store.saveWaves) await store.saveWaves(sorted);
  else await store.setItem(KEYS.history, JSON.stringify(sorted));
  return sorted;
}

export function loadHistory(): Promise<Wave[]> {
  return withStorage(readHistory);
}

export function updateWaves(patch: (w: Wave) => Wave): Promise<Wave[]> {
  return withStorage(async (store) => writeHistory(store, (await readHistory(store)).map(patch)));
}

export function waveReminderMinutes(w: Wave): number {
  return w.reminderMinutes ?? (w.reminderHour !== undefined ? w.reminderHour * 60 : DEFAULT_REMINDER_MINUTES);
}

export function newWaveId(): string {
  return `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
}

// ---- Dernière espèce choisie ------------------------------------------------------

export function loadLastSpecies(): Promise<string | null> {
  return withStorage((store) => store.getItem(KEYS.species));
}

export async function saveLastSpecies(id: string): Promise<void> {
  await withStorage((store) => store.setItem(KEYS.species, id));
}

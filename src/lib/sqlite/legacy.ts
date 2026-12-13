import { KEYS, RESTORE_KEYS, readRecoveryPoint, type KeyValueStore } from '../persistenceCore';
import { decodeHistory, type Wave } from '../storage';
import { dayKey, type Day } from '../stages';
import { canonicalJson, createRepository } from './repository';
import { inTransaction, type SqlConnection } from './schema';

export type LegacyStore = Pick<KeyValueStore, 'getItem'> & { getAllKeys(): Promise<readonly string[]> };
const STEPS = ['mirage1', 'mirage2', 'eclosoir', 'eclosion'];
const WAVE_FIELDS = ['id', 'key', 'j0', 'speciesId', 'days', 'until', 'addedAt', 'destination', 'method', 'calendarId', 'calendarTitle',
  'calendarAccount', 'events', 'notificationIds', 'reminderHour', 'reminderMinutes', 'calendarReminderMinutes', 'sync', 'syncedAt', 'restored', 'exportedAt'];

function check(condition: unknown, key: string): asserts condition {
  if (!condition) throw new Error(`Données locales invalides (${key}).`);
}
const text = (value: unknown) => typeof value === 'string';
const presentText = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
const integer = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

function timestamp(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z');
}

function validDay(value: unknown): value is Day {
  if (!value || typeof value !== 'object') return false;
  const { year, month, day } = value as Day;
  return Object.keys(value).length === 3 && integer(year, 100, 9999) && integer(month, 1, 12) &&
    integer(day, 1, new Date(Date.UTC(year, month, 0)).getUTCDate());
}

function checkHistory(raw: string): void {
  const key = KEYS.history;
  const list: unknown = JSON.parse(raw);
  check(Array.isArray(list), key);
  for (const entry of list) {
    check(entry && typeof entry === 'object' && !Array.isArray(entry) && Object.keys(entry).every((field) => WAVE_FIELDS.includes(field)), key);
    check(validDay(entry.j0) && timestamp(entry.addedAt), key);
    check(entry.key === undefined || entry.key === dayKey(entry.j0), key);
    if (entry.destination === undefined) check(['calendar', 'ics'].includes(entry.method), key);
    else check(['calendar', 'local'].includes(entry.destination) && presentText(entry.id) && entry.key &&
      ['local', 'pending', 'synced', 'device', 'missing'].includes(entry.sync) && Array.isArray(entry.events), key);
    if (entry.speciesId !== undefined) check(presentText(entry.speciesId), key);
    for (const field of ['calendarId', 'calendarTitle', 'calendarAccount']) {
      check(entry[field] === undefined || text(entry[field]), key);
    }
    for (const field of ['syncedAt', 'exportedAt']) check(entry[field] === undefined || timestamp(entry[field]), key);
    for (const field of ['reminderHour', 'reminderMinutes', 'calendarReminderMinutes']) {
      check(entry[field] === undefined || integer(entry[field], 0, field === 'reminderHour' ? 23 : 1439), key);
    }
    check(entry.restored === undefined || entry.restored === true, key);
    if (entry.events !== undefined) check(Array.isArray(entry.events) && entry.events.every((e: unknown) => {
      if (!e || typeof e !== 'object') return false;
      const event = e as Wave['events'][number];
      return Object.keys(event).length === 2 && STEPS.includes(event.stageKey) && presentText(event.eventId);
    }), key);
    if (entry.notificationIds !== undefined) check(Array.isArray(entry.notificationIds) && entry.notificationIds.every(presentText), key);
    if (entry.days !== undefined) check(entry.days && typeof entry.days === 'object' && Object.keys(entry.days).length === STEPS.length &&
      STEPS.every((step, index) => integer(entry.days[step], 0, 366) && (!index || entry.days[step] >= entry.days[STEPS[index - 1]])), key);
    if (entry.until !== undefined) check(entry.until && typeof entry.until === 'object' && !Array.isArray(entry.until) &&
      Object.entries(entry.until).every(([step, day]) => STEPS.includes(step) && integer(day, entry.days?.[step] ?? 0, 366)), key);
  }
  const waves = decodeHistory(raw);
  check(new Set(waves.map((wave) => wave.id)).size === waves.length, key);
}

function checkItem(key: string, value: string | null): void {
  if (value === null) return;
  switch (key) {
    case KEYS.history: checkHistory(value); break;
    case KEYS.destination: {
      const dest = JSON.parse(value);
      check(dest && typeof dest === 'object' && !Array.isArray(dest), key);
      if (dest.kind === 'local') check(Object.keys(dest).length === 1, key);
      else check((dest.kind === 'calendar' || dest.kind === undefined) && presentText(dest.id) && text(dest.title) && text(dest.account) &&
        (dest.color == null || text(dest.color)) && Object.keys(dest).every((k) => ['kind', 'id', 'title', 'account', 'color'].includes(k)), key);
      break;
    }
    case KEYS.species: check(presentText(value), key); break;
    case KEYS.reminder: check(/^\d+$/.test(value) && integer(Number(value), 0, 1439), key); break;
    case KEYS.theme: check(['system', 'light', 'dark'].includes(value), key); break;
    case KEYS.keepAlive: check(['on', 'off'].includes(value), key); break;
    case KEYS.lastExit: check(/^\d+$/.test(value) && integer(Number(value), 0, Number.MAX_SAFE_INTEGER), key); break;
    case KEYS.lastBackup: check(timestamp(value), key); break;
    case KEYS.transfer: {
      const entries = JSON.parse(value);
      check(Array.isArray(entries) && entries.every((i) => i && Object.keys(i).length === 5 && presentText(i.waveId) &&
        STEPS.includes(i.stage) && presentText(i.calendarId) && text(i.account) && validDay(i.day)), key);
      check(new Set(entries.map((i) => JSON.stringify([i.waveId, i.stage]))).size === entries.length, key);
      break;
    }
  }
}

/** Import immuable. Le point M0 en attente fournit l'image restaurée des clés concernées. */
export async function importLegacy(db: SqlConnection, legacy: LegacyStore): Promise<void> {
  await inTransaction(db, async () => {
    const marker = await db.getFirstAsync<{ legacy_imported: number }>('SELECT legacy_imported FROM app_metadata WHERE singleton = 1');
    if (marker?.legacy_imported === 1) return;
    const known = Object.values(KEYS);
    const unknown = (await legacy.getAllKeys()).filter((key) => key.startsWith('eier.') && !known.some((expected) => key === expected));
    check(!unknown.length, 'clés héritées inconnues');
    const originalJournal = await legacy.getItem(KEYS.journal);
    const journal = await readRecoveryPoint({ getItem: async () => originalJournal });
    const checkpoint = journal?.state === 'pending' ? { ...journal, state: 'rolledBack' } : journal;
    if (journal) {
      check(journal.version === 1 && timestamp(journal.createdAt), KEYS.journal);
      for (const key of RESTORE_KEYS) checkItem(key, journal.before[key]);
    }
    const { store, write } = createRepository(db);
    for (const key of known) {
      if (key === KEYS.journal) {
        if (checkpoint) await write(key, JSON.stringify(checkpoint));
        check(canonicalJson(await readRecoveryPoint(store)) === canonicalJson(checkpoint), key);
        continue;
      }
      const restoreKey = RESTORE_KEYS.find((candidate) => candidate === key);
      const value = journal?.state === 'pending' && restoreKey ? journal.before[restoreKey] : await legacy.getItem(key);
      checkItem(key, value);
      if (value !== null) await write(key, value);
      const saved = await store.getItem(key);
      if (key === KEYS.history) check(canonicalJson(decodeHistory(saved)) === canonicalJson(decodeHistory(value)), key);
      else if (key === KEYS.transfer) check(canonicalJson(JSON.parse(saved ?? '[]')) === canonicalJson(JSON.parse(value ?? '[]')), key);
      else if (key === KEYS.reminder || key === KEYS.lastExit) check(saved === (value === null ? null : String(Number(value))), key);
      else check(saved === value, key);
    }
    const integrity = await db.getFirstAsync<{ quick_check: string }>('PRAGMA quick_check');
    check(integrity?.quick_check === 'ok', 'intégrité SQLite');
    await db.runAsync('UPDATE app_metadata SET legacy_imported = 1 WHERE singleton = 1');
  });
}

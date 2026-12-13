import { SPECIES, type StageDays, type StageKey } from './species';
import { dayKey, type Day } from './stages';
import { MAX_BACKUP_BYTES, utf8Size } from './backupSize';
import { emptyTracking, trackingToday, validateTracking, type Assessment, type Discard, type Observation, type Tracking } from './tracking';

export { MAX_BACKUP_BYTES } from './backupSize';

export const BACKUP_FORMAT = 'app.eier.backup';
export const BACKUP_VERSION = 2;
export const DATA_MODEL_VERSION = 3;

export type ThemePref = 'system' | 'light' | 'dark';
export type PortablePreferences = {
  appearance: ThemePref;
  defaultReminderMinutes: number;
  lastSpeciesId: string | null;
};
export type PortableWave = Tracking & {
  id: string;
  j0: Day;
  speciesId: string;
  days: StageDays;
  until?: Partial<StageDays>;
  reminderMinutes: number;
  addedAt: string;
  exportedAt?: string;
};
export type BackupData = { waves: PortableWave[]; preferences: PortablePreferences };
export type Backup = {
  format: typeof BACKUP_FORMAT;
  backupVersion: typeof BACKUP_VERSION;
  dataModelVersion: typeof DATA_MODEL_VERSION;
  appVersion: string;
  createdAt: string;
  data: BackupData;
};

const STAGES: StageKey[] = ['mirage1', 'mirage2', 'eclosoir', 'eclosion'];
const SPECIES_IDS = new Set(SPECIES.map(({ id }) => id));
const PREFERENCES = ['appearance', 'defaultReminderMinutes', 'lastSpeciesId'];
const WAVE_FIELDS = ['id', 'j0', 'speciesId', 'days', 'until', 'reminderMinutes', 'addedAt', 'exportedAt'];
const TRACKING_LISTS = ['assessments', 'discards', 'observations'] as const;
const TRACKING_FIELDS = ['initialEggCount', ...TRACKING_LISTS];
const ENTRY_FIELDS = ['id', 'stage', 'occurredAt', 'createdAt', 'updatedAt'];

export class BackupError extends Error {}

function invalid(field: string): never {
  throw new BackupError(`Données de sauvegarde invalides (${field}).`);
}

function object(value: unknown, fields: string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(label);
  if (Object.keys(value).some((key) => !fields.includes(key))) invalid(label);
  return value as Record<string, unknown>;
}

function integer(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) invalid(label);
  return value;
}

function pattern(value: unknown, regex: RegExp, label: string): string {
  if (typeof value !== 'string' || value.length > 128 || !regex.test(value)) invalid(label);
  return value;
}

function timestamp(value: unknown, label: string): string {
  const text = pattern(value, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/, label);
  const date = new Date(text);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== text.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z')) invalid(label);
  return text;
}

function civilDate(value: unknown): Day {
  const d = object(value, ['year', 'month', 'day'], 'date J0');
  const year = integer(d.year, 100, 9999, 'année J0');
  const month = integer(d.month, 1, 12, 'mois J0');
  const day = integer(d.day, 1, new Date(Date.UTC(year, month, 0)).getUTCDate(), 'jour J0');
  return { year, month, day };
}

function species(value: unknown): string {
  if (typeof value !== 'string' || !SPECIES_IDS.has(value)) invalid('espèce');
  return value;
}

function preferences(value: unknown): PortablePreferences {
  const p = object(value, PREFERENCES, 'préférences');
  if (p.appearance !== 'system' && p.appearance !== 'light' && p.appearance !== 'dark') invalid('apparence');
  return {
    appearance: p.appearance,
    defaultReminderMinutes: integer(p.defaultReminderMinutes, 0, 1439, 'heure par défaut'),
    lastSpeciesId: p.lastSpeciesId === null ? null : species(p.lastSpeciesId),
  };
}

function trackedText(value: unknown): string {
  if (typeof value !== 'string') invalid('texte du suivi');
  return value;
}

function trackedNote(value: unknown): string | null {
  return value === null ? null : trackedText(value);
}

function ordered<T extends { occurredAt: string; id: string }>(entries: T[]): T[] {
  const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  return [...entries].sort((a, b) => compare(a.occurredAt, b.occurredAt) || compare(a.id, b.id));
}

function trackingFields(w: Record<string, unknown>, j0: Day, today: string): Tracking {
  function parse<T>(value: unknown, fields: string[], entry: (obj: Record<string, unknown>) => T) {
    if (!Array.isArray(value)) invalid('liste du suivi');
    return value.map((item) => entry(object(item, [...ENTRY_FIELDS, ...fields], 'entrée du suivi')));
  }
  const common = (entry: Record<string, unknown>) => ({
    id: pattern(entry.id, /^[\w.:+-]+$/, 'identifiant du suivi'), occurredAt: trackedText(entry.occurredAt),
    createdAt: trackedText(entry.createdAt), updatedAt: trackedText(entry.updatedAt),
  });
  function legacyFlag(value: unknown): { legacyTiming?: true } {
    if (value === undefined) return {};
    if (value !== true) invalid('provenance de la date');
    return { legacyTiming: true };
  }
  const data: Tracking = {
    initialEggCount: w.initialEggCount === null ? null : integer(w.initialEggCount, 1, Number.MAX_SAFE_INTEGER, 'quantité initiale'),
    assessments: ordered(parse(w.assessments, ['qualifyingCount', 'note', 'legacyTiming'], (item): Assessment => ({
      ...common(item), ...legacyFlag(item.legacyTiming), stage: trackedText(item.stage) as Assessment['stage'],
      qualifyingCount: integer(item.qualifyingCount, 0, Number.MAX_SAFE_INTEGER, 'résultat du mirage'), note: trackedNote(item.note),
    }))),
    discards: ordered(parse(w.discards, ['category', 'quantity', 'note', 'legacyTiming', 'qualifiedDiscardCount'], (item): Discard => ({
      ...common(item), ...legacyFlag(item.legacyTiming), stage: trackedText(item.stage) as Discard['stage'], category: trackedText(item.category) as Discard['category'],
      quantity: integer(item.quantity, 1, Number.MAX_SAFE_INTEGER, 'quantité écartée'), note: trackedNote(item.note),
      qualifiedDiscardCount: item.qualifiedDiscardCount === null ? null : integer(item.qualifiedDiscardCount, 0, Number.MAX_SAFE_INTEGER, 'œufs comptés et écartés'),
    }))),
    observations: ordered(parse(w.observations, ['content'], (item): Observation => ({
      ...common(item), stage: item.stage === null ? null : trackedText(item.stage) as Observation['stage'], content: trackedText(item.content),
    }))),
  };
  try {
    validateTracking(data, { j0: dayKey(j0), today });
    return data;
  } catch (error) {
    invalid(error instanceof Error ? error.message : 'suivi de la vague');
  }
}

function wave(value: unknown, today: string): PortableWave {
  const w = object(value, [...WAVE_FIELDS, ...TRACKING_FIELDS], 'vague');
  const from = object(w.days, STAGES, 'jours des étapes');
  const days = Object.fromEntries(STAGES.map((stage) => [stage, integer(from[stage], 0, 366, stage)])) as StageDays;
  if (STAGES.some((stage, i) => i > 0 && days[stage] < days[STAGES[i - 1]])) invalid('ordre des étapes');
  const j0 = civilDate(w.j0);
  const dayAt = (offset: number) => new Date(Date.UTC(j0.year, j0.month - 1, j0.day + offset));
  if (dayAt(days.eclosion).getUTCFullYear() > 9999) invalid('date d’éclosion');
  const result: PortableWave = {
    ...trackingFields(w, j0, today),
    id: pattern(w.id, /^[A-Za-z0-9._:+-]+$/, 'identifiant de vague'),
    j0,
    speciesId: species(w.speciesId),
    days,
    reminderMinutes: integer(w.reminderMinutes, 0, 1439, 'heure du rappel'),
    addedAt: timestamp(w.addedAt, 'date d’ajout'),
  };
  if (w.until !== undefined) {
    const to = object(w.until, STAGES, 'fenêtres des étapes');
    result.until = {};
    for (const stage of STAGES) {
      if (!Object.hasOwn(to, stage)) continue;
      const end = integer(to[stage], days[stage], 366, `fin de ${stage}`);
      if (dayAt(end).getUTCFullYear() > 9999) invalid('date de fin de fenêtre');
      result.until[stage] = end;
    }
  }
  if (w.exportedAt !== undefined) result.exportedAt = timestamp(w.exportedAt, 'date d’export .ics');
  return result;
}

/** La version 1 du format pilote autorisait l’héritage de l’heure par défaut. */
export function migrateBackup(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('format' in value) || value.format !== BACKUP_FORMAT) {
    throw new BackupError('Ce fichier n’est pas une sauvegarde Eier.');
  }
  const versioned = value as { backupVersion?: unknown; dataModelVersion?: unknown };
  if ((versioned.backupVersion !== 1 && versioned.backupVersion !== BACKUP_VERSION) ||
      (versioned.dataModelVersion !== 1 && versioned.dataModelVersion !== 2 && versioned.dataModelVersion !== DATA_MODEL_VERSION) ||
      (versioned.backupVersion === 1 && versioned.dataModelVersion !== 1)) {
    throw new BackupError('Cette version de sauvegarde est incompatible avec cette version d’Eier.');
  }
  const root = object(value, ['format', 'backupVersion', 'dataModelVersion', 'appVersion', 'createdAt', 'data'], 'en-tête');
  if (root.dataModelVersion === DATA_MODEL_VERSION) return root;
  const data = object(root.data, ['waves', 'preferences'], 'contenu');
  const prefs = preferences(data.preferences);
  if (!Array.isArray(data.waves)) invalid('liste des vagues');
  const waves = data.waves.map((value) => {
    if (root.dataModelVersion === 2) {
      const entry = object(value, [...WAVE_FIELDS, ...TRACKING_FIELDS], 'vague');
      if (!Array.isArray(entry.assessments) || !Array.isArray(entry.discards)) invalid('liste du suivi');
      return { ...entry,
        assessments: entry.assessments.map((item) => ({ ...object(item, [...ENTRY_FIELDS, 'qualifyingCount', 'note'], 'mirage'), legacyTiming: true })),
        discards: entry.discards.map((item) => ({ ...object(item, [...ENTRY_FIELDS, 'category', 'quantity', 'note'], 'exclusion'), legacyTiming: true, qualifiedDiscardCount: null })),
      };
    }
    const entry = object(value, WAVE_FIELDS, 'vague');
    return { ...(root.backupVersion === 1 ? { reminderMinutes: prefs.defaultReminderMinutes } : {}), ...entry, ...emptyTracking() };
  });
  return { ...root, backupVersion: BACKUP_VERSION, dataModelVersion: DATA_MODEL_VERSION, data: { waves, preferences: prefs } };
}

export function validateBackup(value: unknown): Backup {
  const root = migrateBackup(value);
  const data = object(root.data, ['waves', 'preferences'], 'contenu');
  if (!Array.isArray(data.waves)) invalid('liste des vagues');
  const ids = new Set<string>();
  const entryIds = { assessments: new Set<string>(), discards: new Set<string>(), observations: new Set<string>() };
  const today = trackingToday();
  const waves = data.waves.map((value) => {
    const w = wave(value, today);
    if (ids.has(w.id)) invalid('identifiant de vague en double');
    ids.add(w.id);
    for (const kind of TRACKING_LISTS) {
      for (const entry of w[kind]) {
        if (entryIds[kind].has(entry.id)) invalid('identifiant du suivi en double');
        entryIds[kind].add(entry.id);
      }
    }
    return w;
  });
  return {
    format: BACKUP_FORMAT,
    backupVersion: BACKUP_VERSION,
    dataModelVersion: DATA_MODEL_VERSION,
    appVersion: pattern(root.appVersion, /^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/, 'version de l’application'),
    createdAt: timestamp(root.createdAt, 'date de création'),
    data: { waves, preferences: preferences(data.preferences) },
  };
}

export function checkBackupSize(size: number): void {
  if (size > MAX_BACKUP_BYTES) throw new BackupError('Cette sauvegarde dépasse la limite de 4 Mio.');
}

function envelope(data: BackupData, appVersion: string, createdAt: string): Backup {
  return { format: BACKUP_FORMAT, backupVersion: BACKUP_VERSION, dataModelVersion: DATA_MODEL_VERSION, appVersion, createdAt, data };
}

export function estimateBackupBytes(data: BackupData, appVersion: string): number {
  return utf8Size(JSON.stringify(envelope(data, appVersion, '2000-01-01T00:00:00.000Z')));
}

export function serializeBackup(data: BackupData, appVersion: string, createdAt = new Date().toISOString()): string {
  const backup = validateBackup(envelope(data, appVersion, createdAt));
  const contents = JSON.stringify(backup);
  checkBackupSize(utf8Size(contents));
  return contents;
}

export function deserializeBackup(contents: string): Backup {
  checkBackupSize(utf8Size(contents));
  let value: unknown;
  try {
    value = JSON.parse(contents);
  } catch {
    throw new BackupError('Ce fichier JSON est illisible ou incomplet.');
  }
  return validateBackup(value);
}

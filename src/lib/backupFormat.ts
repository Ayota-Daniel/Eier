import { SPECIES, type StageDays, type StageKey } from './species';
import { dayKey, type Day } from './stages';
import { MAX_BACKUP_BYTES, utf8Size } from './backupSize';
import {
  emptyHatching, markInheritedHatchTiming, validateHatching, type ClosureSnapshot, type EndCorrection, type HatchCycle, type HatchTransfer, type NonHatchedCategory,
} from './hatching';
import { stockFromPortable, stockToPortable, StockError, upgradeLegacyPortableStock, type LegacyStockModel, type PortableStock, type StockWave } from './stock';
import { emptyTracking, trackingToday, validateTracking, type Assessment, type Discard, type Observation, type Tracking } from './tracking';

export { MAX_BACKUP_BYTES } from './backupSize';

export const BACKUP_FORMAT = 'app.eier.backup';
export const BACKUP_VERSION = 2;
export const DATA_MODEL_VERSION = 8;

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
  hatching: HatchCycle;
};
/** `stock` : `null` pour un stock non initialisé et pour toute sauvegarde antérieure au modèle 6. */
export type BackupData = { waves: PortableWave[]; preferences: PortablePreferences; stock: PortableStock | null };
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

function boolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') invalid(label);
  return value;
}

function list<T>(value: unknown, fields: string[], label: string, entry: (obj: Record<string, unknown>) => T): T[] {
  if (!Array.isArray(value)) invalid(label);
  return value.map((item) => entry(object(item, fields, label)));
}

function trackingId(value: unknown) {
  return pattern(value, /^[\w.:+-]+$/, 'identifiant du suivi');
}

function hatchFields(value: unknown, tracking: Tracking, j0: Day, today: string): HatchCycle {
  const raw = object(value, ['transfer', 'events', 'mortalities', 'closures'], 'suivi des éclosions');
  const dates = ['occurredAt', 'createdAt', 'updatedAt', 'note'];
  const common = (entry: Record<string, unknown>) => ({
    occurredAt: trackedText(entry.occurredAt), createdAt: trackedText(entry.createdAt), updatedAt: trackedText(entry.updatedAt), note: trackedNote(entry.note),
  });
  const transfer = raw.transfer === null ? null : object(raw.transfer, [...dates, 'mode', 'count'], 'mise en éclosoir');
  const cycle: HatchCycle = {
    transfer: transfer && { ...common(transfer), mode: trackedText(transfer.mode) as HatchTransfer['mode'],
      count: transfer.count === null ? null : integer(transfer.count, 1, Number.MAX_SAFE_INTEGER, 'quantité transférée') },
    events: list(raw.events, [...dates, 'id', 'minute', 'alive', 'dead', 'afterTransfer'], 'événement d’éclosion', (entry) => ({
      ...common(entry), id: trackingId(entry.id), minute: entry.minute === null ? null : integer(entry.minute, 0, 1439, 'heure de l’éclosion'),
      alive: integer(entry.alive, 0, Number.MAX_SAFE_INTEGER, 'éclosions vivantes'), dead: integer(entry.dead, 0, Number.MAX_SAFE_INTEGER, 'éclosions mortes'),
      afterTransfer: boolean(entry.afterTransfer, 'ordre du transfert'),
    })),
    mortalities: ordered(list(raw.mortalities, [...dates, 'id', 'count', 'afterSameDayHatches'], 'mortalité', (entry) => ({
      ...common(entry), id: trackingId(entry.id), count: integer(entry.count, 1, Number.MAX_SAFE_INTEGER, 'quantité de mortalités'),
      afterSameDayHatches: boolean(entry.afterSameDayHatches, 'ordre des constats du même jour'),
    }))),
    closures: list(raw.closures, [...CLOSURE_FIELDS, 'snapshot', 'endCorrection'], 'clôture', (entry) => {
      if (entry.completeness !== 'complete' && entry.completeness !== 'incomplete') invalid('complétude du bilan');
      const eggs = entry.nonHatched === null ? null : list(entry.nonHatched, ['category', 'count', 'note'], 'œufs non éclos', (item) => ({
        category: trackedText(item.category) as NonHatchedCategory, count: integer(item.count, 1, Number.MAX_SAFE_INTEGER, 'quantité non éclose'), note: trackedNote(item.note),
      }));
      eggs?.sort((a, b) => a.category.localeCompare(b.category));
      return {
        id: trackingId(entry.id), actualEnd: trackedText(entry.actualEnd), closedAt: trackedText(entry.closedAt), reopenedAt: trackedNote(entry.reopenedAt),
        reopenNote: trackedNote(entry.reopenNote), note: trackedNote(entry.note), zeroConfirmed: boolean(entry.zeroConfirmed, 'résultat zéro'),
        nonHatched: eggs, completeness: entry.completeness,
        snapshot: entry.snapshot === null ? null : closureSnapshot(entry.snapshot),
        endCorrection: entry.endCorrection === null ? null : endCorrection(entry.endCorrection),
      };
    }),
  };
  cycle.events.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || (a.minute ?? -1) - (b.minute ?? -1) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  try {
    validateHatching(cycle, tracking, { j0: dayKey(j0), today });
    return cycle;
  } catch (error) {
    invalid(error instanceof Error ? error.message : 'suivi des éclosions');
  }
}

const CLOSURE_FIELDS = ['id', 'actualEnd', 'closedAt', 'reopenedAt', 'reopenNote', 'note', 'zeroConfirmed', 'nonHatched', 'completeness'];

function closureSnapshot(value: unknown): ClosureSnapshot {
  const raw = object(value, ['version', 'kind', 'replaces', 'initial', 'excluded', 'transferMode', 'transferred', 'hatched', 'alive', 'dead',
    'nonHatched', 'completeness'], 'bilan de clôture');
  const count = (item: unknown) => integer(item, 0, Number.MAX_SAFE_INTEGER, 'bilan de clôture');
  const optional = (item: unknown) => item === null ? null : count(item);
  if (raw.version !== 1 || (raw.kind !== 'production' && raw.kind !== 'correction') ||
      (raw.completeness !== 'complete' && raw.completeness !== 'incomplete') ||
      (raw.transferMode !== null && raw.transferMode !== 'physical' && raw.transferMode !== 'same_equipment')) invalid('bilan de clôture');
  return {
    version: 1, kind: raw.kind, replaces: trackedNote(raw.replaces), initial: optional(raw.initial), excluded: count(raw.excluded),
    transferMode: raw.transferMode, transferred: optional(raw.transferred), hatched: optional(raw.hatched), alive: optional(raw.alive),
    dead: optional(raw.dead), nonHatched: optional(raw.nonHatched), completeness: raw.completeness,
  };
}

function endCorrection(value: unknown): EndCorrection {
  const raw = object(value, ['actualEnd', 'reason', 'correctedAt'], 'correction de la fin réelle');
  return { actualEnd: trackedText(raw.actualEnd), reason: trackedText(raw.reason), correctedAt: trackedText(raw.correctedAt) };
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
    discards: ordered(parse(w.discards, ['category', 'quantity', 'note', 'legacyTiming', 'qualifiedDiscardCount', 'hatchAllocation'], (item): Discard => ({
      ...common(item), ...legacyFlag(item.legacyTiming), stage: trackedText(item.stage) as Discard['stage'], category: trackedText(item.category) as Discard['category'],
      quantity: integer(item.quantity, 1, Number.MAX_SAFE_INTEGER, 'quantité écartée'), note: trackedNote(item.note),
      qualifiedDiscardCount: item.qualifiedDiscardCount === null ? null : integer(item.qualifiedDiscardCount, 0, Number.MAX_SAFE_INTEGER, 'œufs comptés et écartés'),
      ...(item.hatchAllocation === undefined ? {} : { hatchAllocation: trackedText(item.hatchAllocation) as Discard['hatchAllocation'] }),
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
  const w = object(value, [...WAVE_FIELDS, ...TRACKING_FIELDS, 'hatching'], 'vague');
  const from = object(w.days, STAGES, 'jours des étapes');
  const days = Object.fromEntries(STAGES.map((stage) => [stage, integer(from[stage], 0, 366, stage)])) as StageDays;
  if (STAGES.some((stage, i) => i > 0 && days[stage] < days[STAGES[i - 1]])) invalid('ordre des étapes');
  const j0 = civilDate(w.j0);
  const dayAt = (offset: number) => new Date(Date.UTC(j0.year, j0.month - 1, j0.day + offset));
  if (dayAt(days.eclosion).getUTCFullYear() > 9999) invalid('date d’éclosion');
  const tracking = trackingFields(w, j0, today);
  const result: PortableWave = {
    ...tracking, hatching: hatchFields(w.hatching, tracking, j0, today),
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
      (![1, 2, 3, 4, 5, 6, 7, DATA_MODEL_VERSION].includes(versioned.dataModelVersion as number)) ||
      (versioned.backupVersion === 1 && versioned.dataModelVersion !== 1)) {
    throw new BackupError('Cette version de sauvegarde est incompatible avec cette version d’Eier.');
  }
  const root = object(value, ['format', 'backupVersion', 'dataModelVersion', 'appVersion', 'createdAt', 'data'], 'en-tête');
  if (root.dataModelVersion === DATA_MODEL_VERSION) return root;
  // Modèles 6 (M5) et 7 (M5R, versionCode 22) : leur stock est repris par validateBackup,
  // une fois les vagues vérifiées. Le reste du contenu n’a pas changé depuis le modèle 6.
  if (root.dataModelVersion === 6 || root.dataModelVersion === 7) return { ...root, dataModelVersion: DATA_MODEL_VERSION, stockModel: root.dataModelVersion };
  const data = object(root.data, ['waves', 'preferences'], 'contenu');
  // Une sauvegarde antérieure au stock (M5) ne contient aucun stock : il ne sera pas inventé.
  if (root.dataModelVersion === 5) return { ...root, dataModelVersion: DATA_MODEL_VERSION, data: { ...data, stock: null } };
  const prefs = preferences(data.preferences);
  if (!Array.isArray(data.waves)) invalid('liste des vagues');
  const waves = data.waves.map((value) => {
    if (root.dataModelVersion === 4) {
      // Les clôtures M3 n’ont pas de bilan figé : il reste indisponible, jamais reconstruit.
      const entry = object(value, [...WAVE_FIELDS, ...TRACKING_FIELDS, 'hatching'], 'vague');
      const hatching = object(entry.hatching, ['transfer', 'events', 'mortalities', 'closures'], 'suivi des éclosions');
      if (!Array.isArray(hatching.closures) || !Array.isArray(entry.assessments) || !Array.isArray(entry.discards)) invalid('liste du suivi');
      // Contradictions chronologiques acceptées par M3 : conservées comme dates historiques.
      const marked = markInheritedHatchTiming({ assessments: entry.assessments as object[], discards: entry.discards as object[] }, hatching.events);
      return { ...entry, ...marked, hatching: { ...hatching, closures: hatching.closures.map((item) => ({
        ...object(item, CLOSURE_FIELDS, 'clôture'), snapshot: null, endCorrection: null,
      })) } };
    }
    if (root.dataModelVersion === 3) return { ...object(value, [...WAVE_FIELDS, ...TRACKING_FIELDS], 'vague'), hatching: emptyHatching() };
    if (root.dataModelVersion === 2) {
      const entry = object(value, [...WAVE_FIELDS, ...TRACKING_FIELDS], 'vague');
      if (!Array.isArray(entry.assessments) || !Array.isArray(entry.discards)) invalid('liste du suivi');
      return { ...entry, hatching: emptyHatching(),
        assessments: entry.assessments.map((item) => ({ ...object(item, [...ENTRY_FIELDS, 'qualifyingCount', 'note'], 'mirage'), legacyTiming: true })),
        discards: entry.discards.map((item) => ({ ...object(item, [...ENTRY_FIELDS, 'category', 'quantity', 'note'], 'exclusion'), legacyTiming: true, qualifiedDiscardCount: null })),
      };
    }
    const entry = object(value, WAVE_FIELDS, 'vague');
    return { ...(root.backupVersion === 1 ? { reminderMinutes: prefs.defaultReminderMinutes } : {}), ...entry, ...emptyTracking(), hatching: emptyHatching() };
  });
  return { ...root, backupVersion: BACKUP_VERSION, dataModelVersion: DATA_MODEL_VERSION, data: { waves, preferences: prefs, stock: null } };
}

export function validateBackup(value: unknown): Backup {
  const { stockModel, ...root } = migrateBackup(value);
  const data = object(root.data, ['waves', 'preferences', 'stock'], 'contenu');
  if (!Array.isArray(data.waves) || !Object.hasOwn(data, 'stock')) invalid('liste des vagues ou stock');
  const ids = new Set<string>();
  const entryIds = { assessments: new Set<string>(), discards: new Set<string>(), observations: new Set<string>() };
  const hatchIds = { events: new Set<string>(), mortalities: new Set<string>(), closures: new Set<string>() };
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
    for (const kind of ['events', 'mortalities', 'closures'] as const) for (const entry of w.hatching[kind]) {
      if (hatchIds[kind].has(entry.id)) invalid('identifiant du suivi des éclosions en double');
      hatchIds[kind].add(entry.id);
    }
    return w;
  });
  return {
    format: BACKUP_FORMAT,
    backupVersion: BACKUP_VERSION,
    dataModelVersion: DATA_MODEL_VERSION,
    appVersion: pattern(root.appVersion, /^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/, 'version de l’application'),
    createdAt: timestamp(root.createdAt, 'date de création'),
    data: { waves, preferences: preferences(data.preferences), stock: portableStock(data.stock, waves, today, stockModel as LegacyStockModel | undefined) },
  };
}

function portableStock(value: unknown, waves: PortableWave[], today: string, legacy: LegacyStockModel | undefined): PortableStock | null {
  try {
    const stockWaves: StockWave[] = waves.map((w) => ({ id: w.id, speciesId: w.speciesId, closures: w.hatching.closures }));
    // Sauvegarde antérieure : reprise de l’historique comme pour une base de même âge, puis validation complète.
    return stockToPortable(stockFromPortable(legacy ? upgradeLegacyPortableStock(value, stockWaves, legacy) : value, stockWaves, today));
  } catch (error) {
    if (error instanceof StockError) throw new BackupError(error.message);
    throw error;
  }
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

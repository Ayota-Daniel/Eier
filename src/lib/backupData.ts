import { BackupError, type Backup, type BackupData } from './backupFormat';
import { KEYS, replaceSnapshot, type KeyValueStore, type Snapshot } from './persistenceCore';
import { decodeReminderMinutes, decodeTheme } from './settings';
import { dayKey } from './stages';
import { decodeHistory, waveReminderMinutes, type Wave } from './storage';
import { emptyTracking, type WaveRecords } from './tracking';
import { activeClosure, emptyHatching, hasHatching, markInheritedHatchTiming, type WaveHatching } from './hatching';
import { readPortableStock, stockToPortable } from './stock';

/** `historical` : point de récupération, dont les contradictions M3 sont conservées comme dates historiques. */
export function toBackupData(snapshot: Snapshot, legacyTiming = false, historical = false): BackupData {
  const tracking = new Map(snapshot.tracking?.map((record) => [record.waveId, record]));
  // Les points de récupération M3 ne contiennent pas encore les bilans figés des clôtures.
  const hatching = new Map(snapshot.hatching?.map(({ waveId, ...cycle }) => [waveId, { ...cycle, closures: cycle.closures.map((closure) => ({
    ...closure, snapshot: closure.snapshot ?? null, endCorrection: closure.endCorrection ?? null,
  })) }]));
  const waves = decodeHistory(snapshot[KEYS.history]);
  const waveIds = new Set(waves.map((wave) => wave.id));
  if (tracking.size !== (snapshot.tracking?.length ?? 0) || hatching.size !== (snapshot.hatching?.length ?? 0) ||
      [...tracking.keys(), ...hatching.keys()].some((id) => !waveIds.has(id))) {
    throw new BackupError('Le suivi des vagues est incohérent.');
  }
  return {
    waves: waves.map((w) => {
      const records = tracking.get(w.id) ?? emptyTracking();
      const { assessments, discards, observations } = historical ? markInheritedHatchTiming(records, hatching.get(w.id)?.events) : records;
      return {
        initialEggCount: w.initialEggCount ?? null,
        assessments: legacyTiming ? assessments.map((entry) => ({ ...entry, legacyTiming: true })) : assessments,
        discards: legacyTiming ? discards.map((entry) => ({ ...entry, legacyTiming: true, qualifiedDiscardCount: null })) : discards,
        observations,
        hatching: hatching.get(w.id) ?? emptyHatching(),
        id: w.id,
        j0: w.j0,
        speciesId: w.speciesId,
        days: w.days!, // decodeHistory applique les jours historiques manquants.
        until: w.until,
        reminderMinutes: waveReminderMinutes(w),
        addedAt: w.addedAt,
        exportedAt: w.exportedAt,
      };
    }),
    preferences: {
      appearance: decodeTheme(snapshot[KEYS.theme]),
      defaultReminderMinutes: decodeReminderMinutes(snapshot[KEYS.reminder]),
      lastSpeciesId: snapshot[KEYS.species],
    },
    stock: stockToPortable(snapshot.stock),
  };
}

/** Ordre indépendant des propriétés JSON et du classement de l’historique. */
export function portableRevision(data: BackupData): string {
  const waves = [...data.waves].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return JSON.stringify({ ...data, waves }, (_key, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
  });
}

/**
 * `stockReset` : la sauvegarde ne contient pas de stock (antérieure à M5 ou stock non
 * initialisé) alors que le stock actuel est initialisé ; il sera remis à l’état non initialisé.
 */
export type RestorePreview = {
  backup: Backup; currentCount: number; revision: string; identical: boolean;
  stockReset: boolean; currentStock: { lots: number; movements: number } | null; backupStock: { lots: number; movements: number } | null;
};

export function prepareRestore(backup: Backup, before: Snapshot): RestorePreview {
  const current = toBackupData(before);
  const revision = portableRevision(current);
  const count = (stock: Backup['data']['stock']) => stock ? { lots: stock.lots.length, movements: stock.movements.length } : null;
  return {
    backup, currentCount: current.waves.length, revision, identical: portableRevision(backup.data) === revision,
    stockReset: !!current.stock && !backup.data.stock, currentStock: count(current.stock), backupStock: count(backup.data.stock),
  };
}

/** `data` a déjà été validée (lecture du fichier) : le stock est seulement converti. */
export function fromBackupData(data: BackupData, destination: string | null): Snapshot {
  const waves: Wave[] = data.waves.map(({ id, j0, speciesId, days, until, reminderMinutes, addedAt, exportedAt, initialEggCount, hatching }) => ({
    id, key: dayKey(j0), j0, speciesId, days, until, reminderMinutes, addedAt, exportedAt, initialEggCount: initialEggCount ?? undefined,
    closed: activeClosure(hatching) ? true : undefined,
    destination: 'local', events: [], sync: 'local', notificationIds: [], restored: true,
  }));
  const tracking: WaveRecords[] = data.waves.map(({ id, assessments, discards, observations }) => ({ waveId: id, assessments, discards, observations }))
    .filter((record) => record.assessments.length || record.discards.length || record.observations.length)
    .sort((a, b) => a.waveId < b.waveId ? -1 : a.waveId > b.waveId ? 1 : 0);
  const hatching: WaveHatching[] = data.waves.filter((w) => hasHatching(w.hatching)).map((w) => ({ waveId: w.id, ...w.hatching }))
    .sort((a, b) => a.waveId < b.waveId ? -1 : a.waveId > b.waveId ? 1 : 0);
  return {
    [KEYS.history]: JSON.stringify(waves),
    [KEYS.destination]: destination,
    [KEYS.species]: data.preferences.lastSpeciesId,
    [KEYS.reminder]: String(data.preferences.defaultReminderMinutes),
    [KEYS.theme]: data.preferences.appearance === 'system' ? null : data.preferences.appearance,
    ...(tracking.length ? { tracking } : {}),
    ...(hatching.length ? { hatching } : {}),
    ...(data.stock ? { stock: (({ balances: _balances, ...stock }) => stock)(readPortableStock(data.stock)) } : {}),
  };
}

export async function restoreConfirmedData<T>(
  store: KeyValueStore,
  preview: RestorePreview | null,
  before: Snapshot,
  afterCommit: (waves: Wave[]) => Promise<T>,
): Promise<{ changed: true; result: T } | { changed: false; history: Wave[] } | null> {
  if (!preview) return null;
  const current = portableRevision(toBackupData(before));
  if (current !== preview.revision) {
    throw new BackupError('Vos vagues ou vos préférences ont changé. Ouvrez un nouvel aperçu de la sauvegarde.');
  }
  if (portableRevision(preview.backup.data) === current) {
    return { changed: false, history: decodeHistory(before[KEYS.history]) };
  }
  const after = fromBackupData(preview.backup.data, before[KEYS.destination]);
  const waves = decodeHistory(after[KEYS.history]);
  await replaceSnapshot(store, before, after);
  return { changed: true, result: await afterCommit(waves) };
}

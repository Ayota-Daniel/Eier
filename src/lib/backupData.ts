import { BackupError, type Backup, type BackupData } from './backupFormat';
import { KEYS, replaceSnapshot, type KeyValueStore, type Snapshot } from './persistenceCore';
import { decodeReminderMinutes, decodeTheme } from './settings';
import { dayKey } from './stages';
import { decodeHistory, waveReminderMinutes, type Wave } from './storage';

export function toBackupData(snapshot: Snapshot): BackupData {
  return {
    waves: decodeHistory(snapshot[KEYS.history]).map((w) => ({
      id: w.id,
      j0: w.j0,
      speciesId: w.speciesId,
      days: w.days!, // decodeHistory applique les jours historiques manquants.
      until: w.until,
      reminderMinutes: waveReminderMinutes(w),
      addedAt: w.addedAt,
      exportedAt: w.exportedAt,
    })),
    preferences: {
      appearance: decodeTheme(snapshot[KEYS.theme]),
      defaultReminderMinutes: decodeReminderMinutes(snapshot[KEYS.reminder]),
      lastSpeciesId: snapshot[KEYS.species],
    },
  };
}

export function fromBackupData(data: BackupData): Snapshot {
  const waves: Wave[] = data.waves.map(({ id, j0, speciesId, days, until, reminderMinutes, addedAt, exportedAt }) => ({
    id, key: dayKey(j0), j0, speciesId, days, until, reminderMinutes, addedAt, exportedAt,
    destination: 'local', events: [], sync: 'local', notificationIds: [],
  }));
  return {
    [KEYS.history]: JSON.stringify(waves),
    [KEYS.destination]: JSON.stringify({ kind: 'local' }),
    [KEYS.species]: data.preferences.lastSpeciesId,
    [KEYS.reminder]: String(data.preferences.defaultReminderMinutes),
    [KEYS.theme]: data.preferences.appearance === 'system' ? null : data.preferences.appearance,
  };
}

export async function restoreConfirmedData<T>(
  store: KeyValueStore,
  preview: { backup: Backup; currentCount: number } | null,
  before: Snapshot,
  afterCommit: (waves: Wave[]) => Promise<T>,
): Promise<T | null> {
  if (!preview) return null;
  if (decodeHistory(before[KEYS.history]).length !== preview.currentCount) {
    throw new BackupError('Le nombre de vagues a changé. Sélectionnez à nouveau la sauvegarde pour vérifier l’aperçu.');
  }
  const after = fromBackupData(preview.backup.data);
  const waves = decodeHistory(after[KEYS.history]);
  await replaceSnapshot(store, before, after);
  return afterCommit(waves);
}

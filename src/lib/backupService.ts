import { Directory, File, FileMode } from 'expo-file-system';
import { expo } from '../../app.json';
import { toBackupData, prepareRestore, restoreConfirmedData, type RestorePreview } from './backupData';
import { BackupError, checkBackupSize, deserializeBackup, estimateBackupBytes, MAX_BACKUP_BYTES, serializeBackup, type PortablePreferences } from './backupFormat';
import { withStorage } from './persistence';
import { KEYS, readRecoveryPoint, readSnapshot } from './persistenceCore';
import type { Wave } from './storage';
import { rearmRemindersIn, type ReminderResult } from './sync';

function isCancelled(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  // En APK minifié, le code inféré du nom de la classe native peut changer.
  return code === 'ERR_PICKER_CANCELLED' || code === 'ERR_FILE_PICKING_CANCELLED' ||
    (typeof message === 'string' && /file pick(?:er|ing) was cancel(?:l)?ed by the user/i.test(message));
}

export async function getBackupInfo() {
  return withStorage(async (store) => ({
    lastExport: await store.getItem(KEYS.lastBackup),
    recoveryAt: (await readRecoveryPoint(store))?.createdAt ?? null,
    size: estimateBackupBytes(toBackupData(await readSnapshot(store)), expo.version),
  }));
}

export async function exportBackup(recovery = false): Promise<{ date: string; recorded: boolean } | null> {
  const contents = await withStorage(async (store) => {
    const point = recovery ? await readRecoveryPoint(store) : null;
    if (recovery && !point) throw new BackupError('Aucun point de récupération disponible.');
    const backup = toBackupData(point?.before ?? await readSnapshot(store), point?.version === 2, !!point);
    return serializeBackup(backup, expo.version, point?.createdAt);
  });
  let directory: Directory;
  try {
    directory = await Directory.pickDirectoryAsync();
  } catch (error) {
    if (isCancelled(error)) return null;
    throw new BackupError('Impossible d’ouvrir le sélecteur de dossiers.');
  }

  const date = new Date().toISOString();
  const name = `Eier-${recovery ? 'recuperation' : 'sauvegarde'}-${date.replace(/[:.]/g, '-')}.json`;
  let file: File | undefined;
  try {
    file = directory.createFile(name, 'application/json');
    await file.write(contents);
    if (await readBackupFile(file) !== contents) throw new Error('Vérification du fichier échouée.');
  } catch {
    try { file?.delete(); } catch { /* Un fournisseur peut refuser la suppression. */ }
    throw new BackupError('Impossible de vérifier le fichier dans ce dossier. Vérifiez l’espace disponible ou choisissez un autre dossier.');
  }
  const recorded = await withStorage((store) => store.setItem(KEYS.lastBackup, date)).then(() => true, () => false);
  return { date, recorded };
}

async function readBackupFile(file: File): Promise<string> {
  checkBackupSize(file.size);
  const handle = file.open(FileMode.ReadOnly);
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const chunk = await handle.readBytes(Math.min(256 * 1024, MAX_BACKUP_BYTES + 1 - total));
      if (!chunk.length) break;
      total += chunk.length;
      checkBackupSize(total);
      chunks.push(chunk);
    }
  } finally {
    handle.close();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

export type { RestorePreview } from './backupData';
export type RestoreResult = (ReminderResult & { changed: true; preferences: PortablePreferences }) | { changed: false; history: Wave[] };

export async function previewBackup(): Promise<RestorePreview | null> {
  let file: File;
  try {
    // SDK 58 : cette surcharge propage les erreurs, le résultat structuré les convertit en annulation.
    const selected = await File.pickFileAsync(undefined, '*/*');
    if (Array.isArray(selected)) throw new Error('Fichier unique attendu.');
    file = selected;
  } catch (error) {
    if (isCancelled(error)) return null;
    throw new BackupError('Impossible de sélectionner un fichier.');
  }
  let contents: string;
  try {
    contents = await readBackupFile(file);
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError('Impossible de lire ce fichier. Copiez-le sur le téléphone et réessayez.');
  }
  const backup = deserializeBackup(contents);
  return withStorage(async (store) => prepareRestore(backup, await readSnapshot(store)));
}

export function restoreBackup(preview: RestorePreview): Promise<RestoreResult> {
  return withStorage(async (store) => {
    const result = await restoreConfirmedData(store, preview, await readSnapshot(store), (waves) => rearmRemindersIn(store, waves));
    if (!result) throw new Error('Aperçu de restauration manquant.');
    return result.changed ? { ...result.result, changed: true, preferences: preview.backup.data.preferences } : result;
  });
}

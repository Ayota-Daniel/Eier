import type { Intent } from '../calendarTransfer';
import { expo } from '../../../app.json';
import { toBackupData } from '../backupData';
import { estimateBackupBytes } from '../backupFormat';
import { BACKUP_GROWTH_BYTES, MAX_BACKUP_BYTES } from '../backupSize';
import { KEYS, readSnapshot, type Journal, type KeyValueStore } from '../persistenceCore';
import { dayKey } from '../stages';
import { decodeHistory, sortWaves } from '../storage';
import { emptyTracking, trackingToday, validateTracking, type Tracking, type TrackingChange } from '../tracking';
import { activeClosure, validateHatching } from '../hatching';
import { inTransaction, type BindValue, type SqlConnection } from './schema';
import { dayFromKey, readWaves, writeWaves } from './waves';
import { createTrackingRepository } from './tracking';
import { createHatchingRepository } from './hatching';
import { createStockRepository } from './stock';

// Les clés M0 sont un adaptateur de lecture pour les snapshots de récupération. En
// SQLite les préférences et métadonnées ont des colonnes typées et des responsabilités distinctes.
const COLUMNS = {
  [KEYS.destination]: ['app_settings', 'calendar_destination', 'text'],
  [KEYS.species]: ['app_settings', 'species_id', 'text'],
  [KEYS.reminder]: ['app_settings', 'reminder_minutes', 'integer'],
  [KEYS.theme]: ['app_settings', 'theme', 'text'],
  [KEYS.keepAlive]: ['app_settings', 'keep_alive', 'boolean'],
  [KEYS.lastExit]: ['app_metadata', 'last_exit', 'integer'],
  [KEYS.lastBackup]: ['app_metadata', 'last_backup', 'text'],
} as const;

type IntentRow = { wave_id: string; stage: Intent['stage']; calendar_id: string; account: string; day: string };

export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]));
  });
}

export function createRepository(db: SqlConnection) {
  async function checkGrowth(closing = false) {
    const snapshot = await readSnapshot(store);
    const data = toBackupData(snapshot);
    // Chaque suivi ouvert réserve de la place à un bilan maximal. Une clôture
    // utilise cette réserve et, au besoin, la marge générale de 64 Kio.
    const open = snapshot.hatching?.filter((cycle) => !activeClosure(cycle)).length ?? 0;
    const limit = closing ? MAX_BACKUP_BYTES - 1024 : BACKUP_GROWTH_BYTES;
    if (estimateBackupBytes(data, expo.version) + open * 8192 > limit) {
      throw new Error('L’historique approche la limite de sauvegarde de 4 Mio. Ce changement augmenterait sa taille.');
    }
  }
  async function validateEdit(id: string, after: Tracking, timing: { j0: string; today: string }, change: TrackingChange) {
    if (change.kind === 'observation' || change.kind === 'deleteObservation') return;
    const cycle = await hatching.readCycle(id);
    if (activeClosure(cycle)) throw new Error('Rouvrez l’incubation avant de modifier le bilan clôturé.');
    validateHatching(cycle, after, timing);
  }
  const tracking = createTrackingRepository(db, checkGrowth, validateEdit);
  const stock = createStockRepository(db, () => checkGrowth());
  const hatching = createHatchingRepository(db, tracking.load, checkGrowth, stock.onHatchChange);
  async function getItem(key: string): Promise<string | null> {
    if (key === KEYS.history) return JSON.stringify(await readWaves(db));
    if (key === KEYS.journal) {
      return (await db.getFirstAsync<{ snapshot: string }>('SELECT snapshot FROM recovery_checkpoint WHERE singleton = 1'))?.snapshot ?? null;
    }
    if (key === KEYS.transfer) {
      const rows = await db.getAllAsync<IntentRow>('SELECT * FROM calendar_transfer_intents ORDER BY rowid');
      return JSON.stringify(rows.map((row): Intent => ({ waveId: row.wave_id, stage: row.stage, calendarId: row.calendar_id, account: row.account, day: dayFromKey(row.day) })));
    }
    const spec = COLUMNS[key as keyof typeof COLUMNS];
    if (!spec) throw new Error('Donnée locale inconnue.');
    const [table, column, type] = spec;
    const value = (await db.getFirstAsync<{ value: BindValue }>(`SELECT ${column} AS value FROM ${table} WHERE singleton = 1`))?.value;
    if (value === undefined) throw new Error('Configuration SQLite introuvable.');
    if (value === null) return null;
    return type === 'boolean' ? (value === 1 ? 'on' : 'off') : String(value);
  }

  /** Écriture à l’intérieur d’une transaction, notamment pour l’import et la restauration. */
  async function write(key: string, value: string | null): Promise<void> {
    if (key === KEYS.history) return writeWaves(db, decodeHistory(value));
    if (key === KEYS.journal) {
      if (value === null) await db.runAsync('DELETE FROM recovery_checkpoint WHERE singleton = 1');
      else await db.runAsync(`INSERT INTO recovery_checkpoint VALUES (1, ?)
        ON CONFLICT(singleton) DO UPDATE SET snapshot = excluded.snapshot`, value);
      return;
    }
    if (key === KEYS.transfer) {
      const intents: Intent[] = value === null ? [] : JSON.parse(value);
      await db.runAsync('DELETE FROM calendar_transfer_intents');
      for (const { waveId, stage, calendarId, account, day } of intents) {
        await db.runAsync('INSERT INTO calendar_transfer_intents VALUES (?, ?, ?, ?, ?)', waveId, stage, calendarId, account, dayKey(day));
      }
      return;
    }
    const spec = COLUMNS[key as keyof typeof COLUMNS];
    if (!spec) throw new Error('Donnée locale inconnue.');
    const [table, column, type] = spec;
    let bind: BindValue = value;
    if (value !== null && type === 'integer') {
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error('Valeur locale numérique invalide.');
      bind = Number(value);
    }
    if (value !== null && type === 'boolean') {
      if (value !== 'on' && value !== 'off') throw new Error('Préférence de veille invalide.');
      bind = value === 'on' ? 1 : 0;
    }
    await db.runAsync(`UPDATE ${table} SET ${column} = ? WHERE singleton = 1`, bind);
  }

  const store: KeyValueStore = {
    getItem,
    tracking,
    hatching,
    stock,
    readWaves: () => readWaves(db),
    saveWaves: (waves) => inTransaction(db, async () => {
      const previous = await db.getFirstAsync<{ count: number }>('SELECT count(*) AS count FROM incubation_waves');
      await writeWaves(db, sortWaves(waves));
      if (previous && waves.length > previous.count) await checkGrowth();
    }),
    setItem: (key, value) => inTransaction(db, () => write(key, value)),
    removeItem: (key) => inTransaction(db, () => write(key, null)),
    commitReplacement: (before, after) => inTransaction(db, async () => {
      const current = await readSnapshot(store);
      if (canonicalJson(current) !== canonicalJson(before)) throw new Error('Les données ont changé. Ouvrez un nouvel aperçu.');
      const journal: Journal = { version: 5, state: 'committed', createdAt: new Date().toISOString(), before };
      await write(KEYS.journal, JSON.stringify(journal));
      // La destination du téléphone ne figure pas parmi les écritures d'une restauration.
      const restored = decodeHistory(after[KEYS.history]);
      const waveById = new Map(restored.map((wave) => [wave.id, wave]));
      const trackingById = new Map((after.tracking ?? []).map((group) => [group.waveId, group]));
      const today = trackingToday();
      for (const group of after.tracking ?? []) {
        const wave = waveById.get(group.waveId);
        if (!wave) throw new Error('Une entrée du suivi ne correspond à aucune vague.');
        validateTracking({ initialEggCount: wave.initialEggCount ?? null, ...group }, { j0: wave.key, today });
      }
      for (const cycle of after.hatching ?? []) {
        const wave = waveById.get(cycle.waveId);
        if (!wave) throw new Error('Un suivi d’éclosion ne correspond à aucune vague.');
        const count = wave.initialEggCount ?? null;
        const records = trackingById.get(wave.id);
        validateHatching(cycle, records ? { ...records, initialEggCount: count } : emptyTracking(count), { j0: wave.key, today });
      }
      if (after.stock) {
        const cycles = new Map((after.hatching ?? []).map((cycle) => [cycle.waveId, cycle]));
        stock.validate(after.stock, restored.map((wave) => ({ id: wave.id, speciesId: wave.speciesId, closures: cycles.get(wave.id)?.closures ?? [] })), today);
      }
      // Le stock est remplacé en entier, y compris par un stock non initialisé (sauvegarde antérieure à M5).
      await stock.clear();
      await writeWaves(db, restored, true);
      await tracking.replaceAll(after.tracking ?? []);
      await hatching.replaceAll(after.hatching ?? []);
      if (after.stock) await stock.replaceAll(after.stock);
      for (const key of [KEYS.species, KEYS.reminder, KEYS.theme] as const) await write(key, after[key]);
      const saved = await readSnapshot(store);
      if (canonicalJson(decodeHistory(saved[KEYS.history])) !== canonicalJson(restored) ||
          canonicalJson(saved.tracking ?? []) !== canonicalJson(after.tracking ?? []) ||
          canonicalJson(saved.hatching ?? []) !== canonicalJson(after.hatching ?? []) ||
          canonicalJson(saved.stock ?? null) !== canonicalJson(after.stock ?? null) ||
          ([KEYS.destination, KEYS.species, KEYS.reminder, KEYS.theme] as const).some((key) => saved[key] !== after[key])) {
        throw new Error('La restauration n’a pas pu être vérifiée. Les données précédentes ont été conservées.');
      }
    }),
  };
  return { store, write };
}

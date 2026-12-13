import AsyncStorage from '@react-native-async-storage/async-storage';
import { openDatabaseAsync } from 'expo-sqlite';
import type { KeyValueStore } from './persistenceCore';
import { importLegacy, type LegacyStore } from './sqlite/legacy';
import { createRepository } from './sqlite/repository';
import { migrateSchema, type SqlConnection } from './sqlite/schema';

export const DATABASE_NAME = 'eier.sqlite';
const GUARD_DATABASE = 'eier-coordination.sqlite';

export async function lockStorage(db: SqlConnection): Promise<void> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      await db.execAsync('BEGIN IMMEDIATE');
      return;
    } catch (error) {
      if (!/SQLITE_BUSY|database is locked|database is busy/i.test(String(error)) || Date.now() >= deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

interface StorageConnection extends SqlConnection {
  closeAsync(): Promise<void>;
  isInTransactionAsync(): Promise<boolean>;
}

export function createSQLitePersistence(open: (name: string) => Promise<StorageConnection>, legacy: LegacyStore) {
  let guard: StorageConnection | undefined;
  let data: StorageConnection | undefined;
  let store: KeyValueStore | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  async function getGuard(): Promise<StorageConnection> {
    if (!guard) {
      const connection = await open(GUARD_DATABASE);
      try {
        await connection.execAsync('PRAGMA busy_timeout = 250');
        guard = connection;
      } catch (error) {
        await connection.closeAsync().catch(() => undefined);
        throw error;
      }
    }
    return guard;
  }

  async function resetData() {
    const connection = data;
    store = undefined;
    data = undefined;
    await connection?.closeAsync().catch(() => undefined);
  }

  async function initialize(): Promise<KeyValueStore> {
    if (store) return store;
    try {
      data ??= await open(DATABASE_NAME);
      await data.execAsync('PRAGMA busy_timeout = 1000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;');
      await migrateSchema(data);
      await importLegacy(data, legacy);
      store = createRepository(data).store;
      return store;
    } catch (error) {
      await resetData();
      throw new Error('Impossible d’ouvrir les données d’Eier. Les données d’origine sont conservées. Rouvrez l’application pour réessayer.', { cause: error });
    }
  }

  /** Le verrou SQLite est séparé des données afin de valider une intention avant
   * l’appel Android, tout en excluant les autres runtimes JS. */
  return function withStorage<T>(operation: (repo: KeyValueStore) => Promise<T>): Promise<T> {
    const run = queue.then(async () => {
      const connection = await getGuard();
      await lockStorage(connection);
      try {
        const result = await operation(await initialize());
        if (await data?.isInTransactionAsync()) throw new Error('Transaction locale inachevée.');
        return result;
      } catch (error) {
        if (await data?.isInTransactionAsync().catch(() => true)) await resetData();
        throw error;
      } finally {
        try {
          await connection.execAsync('ROLLBACK');
        } catch (error) {
          guard = undefined;
          await connection.closeAsync().catch(() => undefined);
          throw error;
        }
      }
    });
    queue = run.catch(() => undefined);
    return run;
  };
}

export const withStorage = createSQLitePersistence((name) => openDatabaseAsync(name, { useNewConnection: true }), AsyncStorage);

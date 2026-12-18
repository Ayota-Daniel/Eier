import type { Wave } from './storage';
import type { Tracking, TrackingChange, WaveRecords } from './tracking';
import type { HatchChange, HatchCycle, WaveHatching } from './hatching';
import { adoptLegacyStock, type StockData, type StockInventory } from './stock';
import type { StockRepository } from './sqlite/stock';

export const KEYS = {
  history: 'eier.history.v1',
  destination: 'eier.calendar.v1',
  species: 'eier.species.v1',
  reminder: 'eier.reminder.v1',
  theme: 'eier.theme.v1',
  keepAlive: 'eier.keepalive.v1',
  lastExit: 'eier.lastexit.v1',
  lastBackup: 'eier.backup.exported.v1',
  journal: 'eier.backup.recovery.v1',
  transfer: 'eier.calendar.transfer.v1',
} as const;

export const RESTORE_KEYS = [KEYS.history, KEYS.destination, KEYS.species, KEYS.reminder, KEYS.theme] as const;
const MAX_JOURNAL_BYTES = 1536 * 1024;

export type KeyValueStore = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  readWaves?(): Promise<Wave[]>;
  saveWaves?(waves: Wave[]): Promise<void>;
  commitReplacement?(before: Snapshot, after: Snapshot): Promise<void>;
  tracking?: {
    load(waveId: string): Promise<Tracking>;
    change(waveId: string, change: TrackingChange, id: string, now: string): Promise<Tracking>;
    readAll(): Promise<WaveRecords[]>;
  };
  hatching?: {
    load(id: string): Promise<{ cycle: HatchCycle; tracking: Tracking; j0: string }>;
    change(id: string, change: HatchChange, entryId: string, now: string): Promise<{ cycle: HatchCycle; tracking: Tracking; j0: string }>;
    readAll(): Promise<WaveHatching[]>;
  };
  stock?: StockRepository;
};
/** `stock` absent : stock non initialisé (ou point de récupération antérieur à M5). */
export type Snapshot = Record<(typeof RESTORE_KEYS)[number], string | null> & { tracking?: WaveRecords[]; hatching?: WaveHatching[]; stock?: StockData };
/**
 * Version 6 (M5R) : le stock du point de récupération porte annulations d’inventaire et signalements.
 * Version 7 (M5R, versionCode 23) : ce stock admet le signalement `adjustment_date`.
 */
export type Journal = { version: 1 | 2 | 3 | 4 | 5 | 6 | 7; state: 'pending' | 'committed' | 'rolledBack'; createdAt: string; before: Snapshot };

export class RecoveryError extends Error {}

function isStockShape(value: unknown, version: number): boolean {
  if (!value || typeof value !== 'object') return false;
  const stock = value as Record<string, unknown>;
  return ['lots', 'movements', 'links', 'inventories', ...(version >= 6 ? ['notices'] : [])].every((key) => Array.isArray(stock[key])) && typeof stock.meta === 'object';
}

/**
 * Point de récupération M5 (version 5) ou M5R antérieur (version 6) : son stock est repris
 * comme une base de même âge (signalements, réactivation), afin de rester exportable et
 * restaurable. La reprise est idempotente : un point version 6 garde ses signalements.
 */
function adoptJournalStock(before: Snapshot, version: 5 | 6): Snapshot {
  if (!before.stock) return before;
  const old = before.stock as StockData;
  const stock: StockData = version === 6 ? old : {
    ...old, notices: [],
    inventories: old.inventories.map((entry): StockInventory => ({ ...entry, voidedAt: null, voidReason: null })),
  };
  let waves: { id: string; speciesId: string }[] = [];
  try {
    const parsed = JSON.parse(before[KEYS.history] ?? '[]');
    if (Array.isArray(parsed)) waves = parsed.filter((wave) => wave && typeof wave.id === 'string' && typeof wave.speciesId === 'string');
  } catch {
    // Historique illisible : la restauration du point le refusera de toute façon.
  }
  const closures = new Map((before.hatching ?? []).map((cycle) => [cycle.waveId, cycle.closures]));
  return { ...before, stock: adoptLegacyStock(stock, waves.map((wave) => ({ id: wave.id, speciesId: wave.speciesId, closures: closures.get(wave.id) ?? [] }))) };
}

export async function readSnapshot(store: KeyValueStore): Promise<Snapshot> {
  const [history, destination, species, reminder, theme] = await Promise.all(RESTORE_KEYS.map((key) => store.getItem(key)));
  const snapshot: Snapshot = {
    [KEYS.history]: history, [KEYS.destination]: destination, [KEYS.species]: species, [KEYS.reminder]: reminder, [KEYS.theme]: theme,
  };
  const [tracking, hatching, stock] = await Promise.all([store.tracking?.readAll(), store.hatching?.readAll(), store.stock?.read()]);
  if (tracking?.length) snapshot.tracking = tracking;
  if (hatching?.length) snapshot.hatching = hatching;
  if (stock?.meta) snapshot.stock = stock;
  return snapshot;
}

async function writeSnapshot(store: KeyValueStore, snapshot: Snapshot): Promise<void> {
  for (const key of RESTORE_KEYS) {
    const value = snapshot[key];
    if (value === null) await store.removeItem(key);
    else await store.setItem(key, value);
  }
  const saved = await readSnapshot(store);
  if (RESTORE_KEYS.some((key) => saved[key] !== snapshot[key])) throw new Error('Données relues différentes.');
}

export async function readRecoveryPoint(store: Pick<KeyValueStore, 'getItem'>): Promise<Journal | null> {
  const content = await store.getItem(KEYS.journal);
  if (content === null) return null;
  try {
    const journal = JSON.parse(content) as Journal;
    if ([1, 2, 3, 4, 5, 6, 7].includes(journal.version) && ['pending', 'committed', 'rolledBack'].includes(journal.state) &&
      typeof journal.createdAt === 'string' && Number.isFinite(Date.parse(journal.createdAt)) && journal.before &&
      (journal.version === 1 ? journal.before.tracking === undefined : journal.before.tracking === undefined || Array.isArray(journal.before.tracking)) &&
      (journal.before.hatching === undefined || (journal.version >= 4 && Array.isArray(journal.before.hatching))) &&
      (journal.before.stock === undefined || (journal.version >= 5 && isStockShape(journal.before.stock, journal.version))) &&
      RESTORE_KEYS.every((key) => Object.hasOwn(journal.before, key) && (journal.before[key] === null || typeof journal.before[key] === 'string'))) {
      return journal.version === 5 || journal.version === 6 ? { ...journal, before: adoptJournalStock(journal.before, journal.version) } : journal;
    }
  } catch {
    // Un journal illisible bloque les écritures jusqu’à récupération.
  }
  throw new RecoveryError('Le point de récupération est illisible. Les écritures ont été suspendues pour protéger vos données.');
}

async function rollback(store: KeyValueStore, journal: Journal): Promise<void> {
  try {
    await writeSnapshot(store, journal.before);
    await store.setItem(KEYS.journal, JSON.stringify({ ...journal, state: 'rolledBack' }));
  } catch {
    throw new RecoveryError('Le point de récupération est conservé. Rouvrez Eier pour réessayer la récupération.');
  }
}

/** Même file pour React et TaskManager dans le ReactHost Android. */
export function createPersistence(store: KeyValueStore) {
  let queue: Promise<unknown> = Promise.resolve();
  let checked = false;
  return function withStorage<T>(operation: (store: KeyValueStore) => Promise<T>): Promise<T> {
    const run = queue.then(async () => {
      try {
        if (!checked) {
          const journal = await readRecoveryPoint(store);
          if (journal?.state === 'pending') await rollback(store, journal);
          checked = true;
        }
        return await operation(store);
      } catch (error) {
        checked = false;
        throw error;
      }
    });
    queue = run.catch(() => undefined);
    return run;
  };
}

/** À appeler dans withStorage après validation et confirmation. Le marqueur est le point de commit. */
export async function replaceSnapshot(store: KeyValueStore, before: Snapshot, after: Snapshot): Promise<void> {
  if (store.commitReplacement) return store.commitReplacement(before, after);
  if (before.tracking || after.tracking || before.hatching || after.hatching || before.stock || after.stock) throw new RecoveryError('Impossible de restaurer le suivi de cette sauvegarde.');
  const journal: Journal = { version: 1, state: 'pending', createdAt: new Date().toISOString(), before };
  const pending = JSON.stringify(journal);
  if (new TextEncoder().encode(pending).length > MAX_JOURNAL_BYTES) {
    throw new RecoveryError('L’historique actuel est trop volumineux pour créer un point de récupération.');
  }
  try {
    await store.setItem(KEYS.journal, pending);
    if (await store.getItem(KEYS.journal) !== pending) throw new Error('Point de récupération non vérifié.');
  } catch {
    throw new RecoveryError('Impossible de vérifier le point de récupération. Le remplacement n’a pas commencé.');
  }
  try {
    await writeSnapshot(store, after);
    await store.setItem(KEYS.journal, JSON.stringify({ ...journal, state: 'committed' }));
  } catch {
    // Une écriture native peut avoir abouti malgré un échec de sa réponse JS.
    let saved: Journal | null;
    try {
      saved = await readRecoveryPoint(store);
    } catch {
      throw new RecoveryError('Impossible de vérifier le remplacement. Rouvrez Eier pour reprendre la récupération.');
    }
    if (saved?.state === 'committed') return;
    if (saved?.state !== 'pending') throw new RecoveryError('Le point de récupération est indisponible.');
    await rollback(store, saved);
    throw new RecoveryError('La restauration a échoué. Les données précédentes ont été récupérées.');
  }
}

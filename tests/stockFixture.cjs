// Outils partagés des tests du stock (M5, M5R) : vrais fichiers SQLite via node:sqlite.
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const ts = require('typescript');

const previousTsLoader = require.extensions['.ts'];
const load = Module._load;
require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    fileName: filename,
  });
  module._compile(outputText, filename);
};
Module._load = function (request, parent, ...args) {
  if (request === '@react-native-async-storage/async-storage' || request === 'expo-sqlite' || request === 'react-native') return {};
  return load.call(this, request, parent, ...args);
};
const { createSQLitePersistence, DATABASE_NAME } = require('../src/lib/persistence');
const { KEYS, readSnapshot } = require('../src/lib/persistenceCore');
const { readHistory, writeHistory } = require('../src/lib/storage');
const { prepareRestore, restoreConfirmedData, toBackupData, fromBackupData, portableRevision } = require('../src/lib/backupData');
const { deserializeBackup, serializeBackup } = require('../src/lib/backupFormat');
const { closureRevision } = require('../src/lib/hatching');

function restoreLoaders() {
  require.extensions['.ts'] = previousTsLoader;
  Module._load = load;
}

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'eier-stock-'));
  const handles = new Set();
  let beforeRun = () => {};
  const legacy = { async getAllKeys() { return []; }, async getItem() { return null; } };
  function connect(name = DATABASE_NAME) {
    const db = new DatabaseSync(path.join(directory, name));
    handles.add(db);
    let active = false;
    return {
      async execAsync(sql) {
        db.exec(sql);
        if (sql === 'BEGIN IMMEDIATE') active = true;
        if (sql === 'COMMIT' || sql === 'ROLLBACK') active = false;
      },
      async runAsync(sql, ...params) { beforeRun(sql, params); return db.prepare(sql).run(...params); },
      async getAllAsync(sql, ...params) { return db.prepare(sql).all(...params); },
      async getFirstAsync(sql, ...params) { return db.prepare(sql).get(...params) ?? null; },
      async isInTransactionAsync() { return active; },
      async closeAsync() { db.close(); handles.delete(db); },
    };
  }
  t.after(() => {
    for (const handle of handles) handle.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return {
    directory,
    connect,
    runtime: () => createSQLitePersistence(async (name) => connect(name), legacy),
    failRunWith: (hook) => { beforeRun = hook; },
  };
}

const example = deserializeBackup(fs.readFileSync(require.resolve('../docs/exemple-sauvegarde.eier.json'), 'utf8'));
const [base] = JSON.parse(fromBackupData(example.data, null)[KEYS.history]);
function waveOn(id, key = '2026-11-20', speciesId = 'poule', initialEggCount = 100) {
  const [year, month, day] = key.split('-').map(Number);
  return { ...base, id, key, j0: { year, month, day }, speciesId, initialEggCount };
}
const then = '2026-12-13T07:25:00.000Z';
const later = '2026-12-13T09:00:00.000Z';
const NOW = new Date('2026-12-13T10:00:00.000Z');
const ACTIVATION = new Date('2026-12-01T08:00:00.000Z');
const hatch = (alive, occurredAt) => ({ kind: 'hatch', value: { alive, dead: 0, occurredAt, minute: null, afterTransfer: false, note: null } });
const death = (count, occurredAt) => ({ kind: 'mortality', value: { count, occurredAt, afterSameDayHatches: false, note: null } });
const close = ({ cycle, tracking }, nonHatched, { zero = false, allowIncomplete = false, actualEnd = '2026-12-10' } = {}) => ({
  kind: 'close', expected: closureRevision(cycle, tracking), allowIncomplete,
  value: { actualEnd, zeroConfirmed: zero, note: null, nonHatched: nonHatched === null ? null : nonHatched ? [{ category: 'unknown', count: nonHatched, note: null }] : [] },
});
const reopen = (store, id, reason = 'Correction du bilan') => store.hatching.change(id, { kind: 'reopen', reason }, 'unused', later);

/** Scénario de référence : 100 œufs, 72 éclosions, 2 décès avant clôture, 70 vivants. */
async function reference(store, id = 'ref', key = '2026-11-20') {
  if (!(await readHistory(store)).some((wave) => wave.id === id)) await writeHistory(store, [...await readHistory(store), waveOn(id, key)]);
  let data = await store.hatching.change(id, hatch(72, '2026-12-07'), `${id}-h`, then);
  data = await store.hatching.change(id, death(2, '2026-12-08'), `${id}-d`, then);
  return store.hatching.change(id, close(data, 28), `${id}-c`, then);
}
async function balances(store) {
  const { lots } = await store.stock.overview();
  return Object.fromEntries(lots.map((lot) => [lot.waveId ?? lot.label ?? lot.origin, lot.balance]));
}
const stable = (value) => JSON.parse(JSON.stringify(value));
const lotOf = async (store, id) => (await store.stock.waveStock(id)).lot;
const sale = (lotId, quantity, effectiveDate = '2026-12-12', type = 'sale', note = null) => ({ type, lotId, quantity, effectiveDate, note });

/** Export complet puis lecture stricte du fichier, comme le fait l’application. */
async function exported(store) {
  return deserializeBackup(serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3'));
}

/**
 * Chaîne complète : lecture, sérialisation, désérialisation, restauration réelle dans
 * une autre base SQLite, réexport et comparaison des données métier.
 */
async function roundTrip(t, store) {
  const backup = await exported(store);
  const original = await store.stock.read();
  const target = fixture(t);
  await target.runtime()(async (other) => {
    const before = await readSnapshot(other);
    await restoreConfirmedData(other, prepareRestore(backup, before), before, async () => {});
    const restored = await other.stock.read();
    if (JSON.stringify(stable(restored)) !== JSON.stringify(stable(original))) throw new Error('Stock restauré différent');
    const again = await exported(other);
    if (portableRevision(again.data) !== portableRevision(backup.data)) throw new Error('Réexport différent');
  });
  return backup;
}

module.exports = {
  fixture, restoreLoaders, waveOn, then, later, NOW, ACTIVATION, hatch, death, close, reopen, reference, balances, stable, lotOf, sale,
  exported, roundTrip, readSnapshot, readHistory, writeHistory, toBackupData, serializeBackup, deserializeBackup, prepareRestore, restoreConfirmedData, portableRevision, KEYS,
};

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { after, test } = require('node:test');
const ts = require('typescript');

// Le moteur SQL et les fichiers sont réels. Cette couche transpose l’API native Expo.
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
const { KEYS, readRecoveryPoint, readSnapshot } = require('../src/lib/persistenceCore');
const { decodeDestination, decodeHistory, readHistory, waveReminderMinutes, writeHistory } = require('../src/lib/storage');
const { prepareRestore, restoreConfirmedData, toBackupData, fromBackupData } = require('../src/lib/backupData');
const { deserializeBackup, serializeBackup } = require('../src/lib/backupFormat');
const { LEGACY_DAYS_V120 } = require('../src/lib/species');
const { previewCalendarTransfer, transferRestoredWaves } = require('../src/lib/calendarTransfer');
after(() => {
  require.extensions['.ts'] = previousTsLoader;
  Module._load = load;
});

function fixture(t, legacyEntries = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'eier-sqlite-'));
  const handles = new Set();
  const entries = new Map(Object.entries(legacyEntries));
  const reads = [];
  let beforeRead = () => {};
  let beforeRun = () => {};
  const legacy = {
    async getAllKeys() { beforeRead(null); return [...entries.keys()]; },
    async getItem(key) { reads.push(key); beforeRead(key); return entries.get(key) ?? null; },
  };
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
      async runAsync(sql, ...params) { beforeRun(name, sql, params); return db.prepare(sql).run(...params); },
      async getAllAsync(sql, ...params) { return db.prepare(sql).all(...params); },
      async getFirstAsync(sql, ...params) { return db.prepare(sql).get(...params) ?? null; },
      async isInTransactionAsync() { return active; },
      async closeAsync() { db.close(); handles.delete(db); },
    };
  }
  function closeAll() {
    for (const handle of handles) handle.close();
    handles.clear();
  }
  t.after(() => {
    closeAll();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return {
    entries, reads, connect, closeAll,
    runtime: () => createSQLitePersistence(async (name) => connect(name), legacy),
    failReadWith: (hook) => { beforeRead = hook; },
    failRunWith: (hook) => { beforeRun = hook; },
  };
}

const stamp = '2026-12-13T16:00:00.000Z';
const file = fs.readFileSync(require.resolve('../docs/exemple-sauvegarde.eier.json'), 'utf8');
const backup = deserializeBackup(file);
const destination = JSON.stringify({ kind: 'calendar', id: '52', title: 'Incubations', account: 'LOCAL', color: '#29913a' });
const snapshot = fromBackupData(backup.data, destination);
const [hen, quail] = JSON.parse(snapshot[KEYS.history]);
const linked = {
  ...hen, destination: 'calendar', calendarId: '52', calendarTitle: 'Incubations', calendarAccount: 'LOCAL',
  calendarReminderMinutes: 391, sync: 'device', syncedAt: stamp,
  events: [{ stageKey: 'mirage1', eventId: '142' }], notificationIds: ['reminder-01'],
};
const intents = [{ waveId: quail.id, stage: 'mirage2', calendarId: '52', account: 'LOCAL', day: { year: 2026, month: 12, day: 23 } }];
const history = (waves) => JSON.stringify(waves);
const stable = (value) => JSON.parse(JSON.stringify(value));
const wrong = () => assert.fail('L’opération ne doit pas être exécutée.');

test('SQLite neuf et historique hérité vide, schéma et marqueur persistants', async (t) => {
  for (const entries of [{}, { [KEYS.history]: '[]' }]) {
    const f = fixture(t, entries);
    const open = f.runtime();
    assert.deepEqual(await open(readHistory), []);
    const query = f.connect();
    assert.equal((await query.getFirstAsync('PRAGMA user_version')).user_version, 1);
    assert.equal((await query.getFirstAsync('SELECT legacy_imported FROM app_metadata')).legacy_imported, 1);
    const tables = await query.getAllAsync("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name");
    assert.deepEqual(tables.map(({ name }) => name), ['app_metadata', 'app_settings', 'calendar_transfer_intents', 'incubation_waves', 'recovery_checkpoint']);
    assert.deepEqual(Object.fromEntries(f.entries), entries);
  }
});

test('mise à jour 1.4.3 avec une ou plusieurs vagues et les données locales complètes', async (t) => {
  for (const waves of [[linked], [linked, quail]]) {
    const committed = { version: 1, state: 'committed', createdAt: stamp, before: snapshot };
    const source = {
      ...snapshot, [KEYS.destination]: JSON.stringify({ ...JSON.parse(destination), color: null }),
      [KEYS.history]: history(waves), [KEYS.journal]: JSON.stringify(committed),
      [KEYS.transfer]: JSON.stringify(intents), [KEYS.keepAlive]: 'on', [KEYS.lastExit]: '1734120000000', [KEYS.lastBackup]: stamp,
    };
    const f = fixture(t, source);
    await f.runtime()(async (store) => {
      assert.deepEqual(stable(await readHistory(store)), decodeHistory(source[KEYS.history]));
      assert.deepEqual(await readRecoveryPoint(store), committed);
      for (const [key, value] of Object.entries(source)) {
        if (key !== KEYS.history) assert.equal(await store.getItem(key), value);
      }
    });
    const sql = f.connect();
    const settings = await sql.getFirstAsync('SELECT reminder_minutes, keep_alive, theme FROM app_settings');
    assert.deepEqual({ ...settings }, { reminder_minutes: 360, keep_alive: 1, theme: 'dark' });
    assert.equal((await sql.getFirstAsync('SELECT day FROM calendar_transfer_intents')).day, '2026-12-23');
    assert.deepEqual(Object.fromEntries(f.entries), source);
  }
});

test('anciennes structures 1.0 et 1.2, jours historiques, rappel et agenda sans kind', async (t) => {
  const v10 = { j0: hen.j0, calendarTitle: 'Incubations', addedAt: stamp, method: 'calendar', events: linked.events };
  const v12 = { ...quail, days: undefined, until: undefined, reminderMinutes: undefined, reminderHour: 8 };
  const { kind: _kind, ...oldDestination } = JSON.parse(destination);
  const oldHistory = history([v10, v12]);
  const f = fixture(t, { [KEYS.destination]: JSON.stringify(oldDestination), [KEYS.history]: oldHistory });
  await f.runtime()(async (store) => {
    const waves = await readHistory(store);
    assert.deepEqual(stable(waves), stable(decodeHistory(oldHistory)));
    const ancient = waves.find((w) => w.id === stamp);
    assert.equal(ancient.speciesId, 'poule');
    assert.deepEqual(ancient.events, linked.events);
    assert.equal(ancient.sync, 'pending');
    assert.deepEqual(waves.find((w) => w.id === quail.id).days, LEGACY_DAYS_V120[quail.speciesId]);
    assert.equal(waveReminderMinutes(waves.find((w) => w.id === quail.id)), 480);
    assert.deepEqual(decodeDestination(await store.getItem(KEYS.destination)), JSON.parse(destination));
  });
});

test('un journal M0R en attente fournit le dernier état cohérent sans réécriture de la source', async (t) => {
  const journal = { version: 1, state: 'pending', createdAt: stamp, before: snapshot };
  const original = {
    [KEYS.history]: history([linked]), [KEYS.reminder]: '618', [KEYS.theme]: 'light',
    [KEYS.journal]: JSON.stringify(journal), [KEYS.transfer]: JSON.stringify(intents),
  };
  const f = fixture(t, original);
  await f.runtime()(async (store) => {
    const migrated = await readSnapshot(store);
    assert.deepEqual(toBackupData(migrated), toBackupData(snapshot));
    assert.equal(migrated[KEYS.destination], destination);
    assert.deepEqual(await readRecoveryPoint(store), { ...journal, state: 'rolledBack' });
    assert.equal(await store.getItem(KEYS.transfer), original[KEYS.transfer]);
  });
  assert.deepEqual(Object.fromEntries(f.entries), original);
});

test('les lectures en erreur et données invalides bloquent le basculement et préservent la source', async (t) => {
  const cases = [
    { [KEYS.history]: 'false' }, { [KEYS.history]: history([linked, linked]) },
    { [KEYS.history]: history([{ ...linked, addedAt: '2026-02-31T12:15:00.000Z' }]) },
    { [KEYS.destination]: '{' }, { [KEYS.journal]: '{}' }, { [KEYS.reminder]: '9000' },
    { [KEYS.transfer]: JSON.stringify([...intents, ...intents]) }, { 'eier.unknown.v1': 'value' },
    { [KEYS.history]: history([linked]), [KEYS.theme]: 'dark' },
  ];
  for (const [index, original] of cases.entries()) {
    const f = fixture(t, original);
    if (index === cases.length - 1) f.failReadWith((key) => { if (key === KEYS.theme) throw new Error('lecture interrompue'); });
    await assert.rejects(f.runtime()(wrong), /données d’origine sont conservées/);
    const db = f.connect();
    assert.equal((await db.getFirstAsync('SELECT legacy_imported FROM app_metadata')).legacy_imported, 0);
    assert.equal((await db.getFirstAsync('SELECT count(*) AS n FROM incubation_waves')).n, 0);
    assert.deepEqual(Object.fromEntries(f.entries), original);
  }
});

test('interruption après écriture de l’historique, rollback, reprise et absence de réimportation', async (t) => {
  const f = fixture(t, { ...snapshot, [KEYS.history]: history([linked, quail]) });
  f.failRunWith((_name, sql) => { if (sql.startsWith('UPDATE app_metadata SET legacy_imported')) throw new Error('interruption avant marqueur'); });
  await assert.rejects(f.runtime()(wrong), /Impossible d’ouvrir/);
  const sql = f.connect();
  assert.equal((await sql.getFirstAsync('SELECT count(*) AS n FROM incubation_waves')).n, 0);
  assert.equal((await sql.getFirstAsync('SELECT legacy_imported FROM app_metadata')).legacy_imported, 0);
  f.failRunWith(() => {});
  const open = f.runtime();
  assert.equal((await open(readHistory)).length, 2);
  await open(async (store) => writeHistory(store, [{ ...linked, reminderMinutes: 802 }]));
  f.closeAll();
  f.failReadWith(wrong);
  const persisted = await f.runtime()(readHistory);
  assert.deepEqual(persisted.map((wave) => [wave.id, wave.reminderMinutes]), [[linked.id, 802]]);
});

test('deux runtimes initialisent et écrivent en série, le journal est visible avant un effet externe', async (t) => {
  const f = fixture(t, { [KEYS.history]: history([linked]) });
  const foreground = f.runtime();
  const background = f.runtime();
  let openGate;
  let entered;
  const gate = new Promise((resolve) => { openGate = resolve; });
  const frontEntered = new Promise((resolve) => { entered = resolve; });
  const front = foreground(async (store) => {
    await store.setItem(KEYS.transfer, JSON.stringify(intents));
    entered();
    await gate;
    const waves = await readHistory(store);
    await writeHistory(store, [...waves, quail]);
  });
  await frontEntered;
  let began = false;
  const back = background(async (store) => {
    began = true;
    const waves = await readHistory(store);
    await writeHistory(store, waves.map((wave) => wave.id === linked.id ? { ...wave, reminderMinutes: 710 } : wave));
  });
  try {
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(began, false);
    assert.equal((await f.connect().getFirstAsync('SELECT count(*) AS n FROM calendar_transfer_intents')).n, 1);
  } finally {
    openGate();
  }
  await Promise.all([front, back]);
  assert.equal(f.reads.filter((key) => key === KEYS.history).length, 1);
  assert.deepEqual((await foreground(readHistory)).map(({ id, reminderMinutes }) => [id, reminderMinutes]), [[quail.id, 495], [linked.id, 710]]);
});

test('les contraintes annulent un changement incomplet et une base d’une version future reste intacte', async (t) => {
  const f = fixture(t, { [KEYS.history]: history([linked, quail]) });
  const open = f.runtime();
  await assert.rejects(open((store) => writeHistory(store, [{ ...linked, reminderMinutes: 1440 }])), /CHECK constraint/);
  assert.equal((await open(readHistory)).length, 2);
  const duplicate = f.connect();
  await assert.rejects(duplicate.runAsync('INSERT INTO incubation_waves SELECT * FROM incubation_waves LIMIT 1'), /UNIQUE constraint/);
  await duplicate.execAsync('PRAGMA user_version = 999');
  await assert.rejects(f.runtime()(wrong), /Impossible d’ouvrir/);
  assert.equal((await duplicate.getFirstAsync('PRAGMA user_version')).user_version, 999);
});

test('sauvegardes M0 et M0R sur SQLite neuf et migré, destination préservée et point stable', async (t) => {
  const oldFile = JSON.parse(file);
  oldFile.backupVersion = 1;
  delete oldFile.data.waves[0].reminderMinutes;
  const migratedBackup = deserializeBackup(JSON.stringify(oldFile));
  for (const initial of [{}, { ...snapshot, [KEYS.history]: history([linked]), [KEYS.transfer]: JSON.stringify(intents) }]) {
    const imported = Object.hasOwn(initial, KEYS.history);
    const f = fixture(t, initial);
    const open = f.runtime();
    await open(async (store) => {
      for (const next of [migratedBackup, backup]) {
        const before = await readSnapshot(store);
        const preview = prepareRestore(next, before);
        const done = await restoreConfirmedData(store, preview, before, async (waves) => waves.length);
        assert.deepEqual(done, { changed: true, result: 2 });
        const saved = await readSnapshot(store);
        const checkpoint = await readRecoveryPoint(store);
        assert.deepEqual(checkpoint.before, before);
        assert.equal(saved[KEYS.destination], initial[KEYS.destination] ?? null);
        assert.deepEqual(toBackupData(saved).waves.map((wave) => wave.id).sort(), [hen.id, quail.id].sort());
        const reexport = deserializeBackup(serializeBackup(toBackupData(saved), '1.4.3', stamp));
        assert.deepEqual(reexport.data.waves.map(({ id, reminderMinutes }) => [id, reminderMinutes]),
          [...next.data.waves].reverse().map(({ id, reminderMinutes }) => [id, reminderMinutes]));
        assert.equal((await restoreConfirmedData(store, prepareRestore(next, saved), saved, wrong)).changed, false);
        assert.deepEqual(await readRecoveryPoint(store), checkpoint);
      }
      assert.equal(await store.getItem(KEYS.transfer), imported ? JSON.stringify(intents) : '[]');
    });
  }
});

test('aperçu portable et restauration transactionnelle avec échec après le remplacement', async (t) => {
  const f = fixture(t, { ...snapshot, [KEYS.history]: history([linked]), [KEYS.transfer]: JSON.stringify(intents) });
  const open = f.runtime();
  const preview = await open(async (store) => prepareRestore(backup, await readSnapshot(store)));
  await open(async (store) => {
    await writeHistory(store, [{ ...linked, notificationIds: ['actualisés'] }]);
    const old = await readSnapshot(store);
    f.failRunWith((_name, sql) => { if (sql.startsWith('UPDATE app_settings SET theme')) throw new Error('écriture interrompue'); });
    await assert.rejects(restoreConfirmedData(store, preview, old, wrong), /écriture interrompue/);
    assert.deepEqual(await readSnapshot(store), old);
    assert.equal(await readRecoveryPoint(store), null);
    f.failRunWith(() => {});
    await store.setItem(KEYS.theme, 'light');
    await assert.rejects(restoreConfirmedData(store, preview, await readSnapshot(store), wrong), /nouvel aperçu/);
    assert.equal((await readHistory(store)).length, 1);
    assert.deepEqual(await restoreConfirmedData(store, null, old, wrong), null);
  });
});

test('transfert calendrier interrompu puis repris avec nouvelle connexion SQLite et sans doublon', async (t) => {
  const f = fixture(t, { ...snapshot, [KEYS.history]: history([quail]) });
  const today = { year: 2026, month: 12, day: 23 };
  const devices = new Map([['événement préexistant', '42']]);
  let loseResult = true;
  let creates = 0;
  const port = {
    allowed: async () => true,
    calendars: async () => [{ id: '52', title: 'Incubations', account: 'LOCAL', accountType: 'LOCAL' }],
    find: async (_id, _day, marker) => devices.get(marker) ?? null,
    create: async (_id, wave, stage, marker) => {
      assert.equal(waveReminderMinutes(wave), 495);
      assert.notEqual(stage, 'mirage1');
      assert.equal(devices.has(marker), false);
      const id = String(200 + ++creates);
      devices.set(marker, id);
      if (loseResult) throw new Error('Résultat de création indisponible');
      return id;
    },
    verify: async (id, calendarId, minutes) => {
      assert.ok([...devices.values()].includes(id));
      assert.equal(calendarId, '52');
      assert.equal(minutes, 495);
    },
    requestSync: wrong,
  };
  const execute = async (store) => {
    const preview = await previewCalendarTransfer(store, port, today);
    return transferRestoredWaves(store, port, preview, today);
  };
  const partial = await f.runtime()(execute);
  assert.equal(partial.failed, 1);
  assert.equal((await f.connect().getFirstAsync('SELECT count(*) AS n FROM calendar_transfer_intents')).n, 1);
  f.closeAll();
  loseResult = false;
  const open = f.runtime();
  const done = await open(execute);
  assert.equal(done.recovered, 1);
  assert.equal(done.completed, 1);
  assert.equal(creates, 3);
  assert.equal(done.history[0].sync, 'device');
  assert.equal(done.history[0].events.length, 3);
  assert.equal(devices.get('événement préexistant'), '42');
  assert.equal((await open((store) => previewCalendarTransfer(store, port, today))).state, 'empty');
  assert.equal(await open((store) => store.getItem(KEYS.transfer)), '[]');
});

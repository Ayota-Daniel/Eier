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
const { MIGRATIONS } = require('../src/lib/sqlite/schema');
const { summarizeTracking, validateTracking, emptyTracking, parseEggCount, DISCARD_CATEGORIES } = require('../src/lib/tracking');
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
    assert.equal((await query.getFirstAsync('PRAGMA user_version')).user_version, MIGRATIONS.length);
    assert.equal((await query.getFirstAsync('SELECT legacy_imported FROM app_metadata')).legacy_imported, 1);
    const tables = await query.getAllAsync("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name");
    assert.deepEqual(tables.map(({ name }) => name), ['app_metadata', 'app_settings', 'calendar_transfer_intents', 'egg_discard_events',
      'incubation_waves', 'recovery_checkpoint', 'stock_inventories', 'stock_inventory_voids', 'stock_lots', 'stock_movements', 'stock_notices', 'stock_production_links', 'wave_assessments', 'wave_closure_eggs', 'wave_closures', 'wave_hatch_events',
      'wave_hatch_mortalities', 'wave_hatch_transfers', 'wave_observations']);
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

test('schéma 1 → 4 sur SQLite existant, rollback d’un DDL incomplet et reprise', async (t) => {
  const f = fixture(t);
  const old = f.connect();
  await old.execAsync(MIGRATIONS[0]);
  await old.execAsync('PRAGMA user_version = 1');
  await old.runAsync('UPDATE app_metadata SET legacy_imported = 1');
  await old.runAsync(`INSERT INTO incubation_waves (id,j0,species_id,days,added_at,destination,events,notification_ids,reminder_minutes,sync_state,position)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`, linked.id, linked.key, linked.speciesId, JSON.stringify(linked.days), linked.addedAt,
    linked.destination, JSON.stringify(linked.events), JSON.stringify(linked.notificationIds), linked.reminderMinutes, linked.sync, 0);
  await old.execAsync('CREATE TABLE wave_observations (blocker INTEGER)');
  f.failReadWith(wrong);
  await assert.rejects(f.runtime()(wrong), /Impossible d’ouvrir/);
  assert.equal((await old.getFirstAsync('PRAGMA user_version')).user_version, 1);
  assert.ok(!(await old.getAllAsync('PRAGMA table_info(incubation_waves)')).some((column) => column.name === 'initial_egg_count'));
  assert.equal(await old.getFirstAsync("SELECT name FROM sqlite_schema WHERE name='wave_assessments'"), null);
  await old.execAsync('DROP TABLE wave_observations');
  await f.runtime()(async (store) => {
    const [wave] = await readHistory(store);
    assert.deepEqual(wave.events, linked.events);
    assert.deepEqual(wave.notificationIds, linked.notificationIds);
    assert.equal(wave.reminderMinutes, linked.reminderMinutes);
    assert.deepEqual(await store.tracking.load(linked.id), emptyTracking());
  });
  assert.equal((await old.getFirstAsync('PRAGMA user_version')).user_version, MIGRATIONS.length);
  assert.equal((await old.getFirstAsync('SELECT initial_egg_count FROM incubation_waves')).initial_egg_count, null);
});

const mirage1 = (count, day = '2026-12-13') => ({
  kind: 'assessment', value: { stage: 'mirage1', occurredAt: day, qualifyingCount: count, note: 'Saisie après le jour prévu' },
});
const mirage2 = (count) => ({
  kind: 'assessment', value: { stage: 'mirage2', occurredAt: '2026-12-13', qualifyingCount: count, note: null },
});
const excluded = (stage, quantity, category = 'damaged', note = null, overlap = 0, day = '2026-12-13') => ({
  kind: 'discard', value: { stage, category, quantity, occurredAt: day, note,
    qualifiedDiscardCount: stage === 'mirage1' || stage === 'mirage2' ? overlap : null },
});
const observed = (occurredAt, content, stage = null) => ({ kind: 'observation', value: { occurredAt, content, stage } });
const then = '2026-12-13T07:25:00.000Z';
const later = '2026-12-13T09:00:00.000Z';

test('quantités facultatives, mirages tardifs et résultat nul confirmé sans inventer le Mirage 1', async (t) => {
  const f = fixture(t, { [KEYS.history]: history([quail]) });
  const access = f.runtime();
  assert.equal(parseEggCount(' 100 ', 1), 100);
  assert.equal(parseEggCount('0', 0), 0);
  for (const raw of ['-2', '1.5', '0', '', '1e2']) assert.throws(() => parseEggCount(raw, 1));
  await access(async (store) => {
    const repo = store.tracking;
    const save = (change, id, now = then) => repo.change(quail.id, change, id, now);
    const second = await save(mirage2(7), 'mirage-deux');
    assert.equal(second.assessments.length, 1);
    assert.equal(summarizeTracking(second).mirage1.qualifying, null);
    assert.equal(summarizeTracking(second).mirage2.available, null);
    assert.equal(summarizeTracking(second).remaining, null);
    const first = await save(mirage1(0), 'mirage-un');
    assert.equal(summarizeTracking(first).mirage1.qualifying, 0);
    for (const count of [0, -1, 2.5, 6]) await assert.rejects(save({ kind: 'quantity', count }, 'unused'));
    assert.equal((await repo.load(quail.id)).initialEggCount, null);
    await save({ kind: 'quantity', count: 10 }, 'unused');
    await assert.rejects(save(mirage2(11), 'unused'), /Mirage 2/);
    const edited = await save(mirage2(9), 'unused', later);
    const updated = edited.assessments.find((record) => record.stage === 'mirage2');
    assert.deepEqual([updated.id, updated.createdAt, updated.updatedAt, updated.qualifyingCount], ['mirage-deux', then, later, 9]);
    assert.equal(summarizeTracking(edited).remaining, 10);
    await assert.rejects(save(mirage1(11), 'unused'), /Mirage 1/);
    await assert.rejects(save(mirage1(1, '2026-02-31'), 'unused'), /date/);
  });
});

test('exclusions par étape et catégorie, quantités exactes et refus des corrections incohérentes', async (t) => {
  const f = fixture(t, { [KEYS.history]: history([quail]) });
  await f.runtime()(async ({ tracking: repo }) => {
    let nextId = 0;
    const save = (change, now = then) => repo.change(quail.id, change, `id-${++nextId}`, now);
    await save({ kind: 'quantity', count: 100 });
    await save(mirage1(80));
    const first = await save(excluded('mirage1', 15, 'unfertilized'));
    const firstId = first.discards[0].id;
    const secondStarted = await save(mirage2(75));
    const firstSummary = summarizeTracking(secondStarted).mirage1;
    assert.deepEqual([firstSummary.available, firstSummary.qualifying, firstSummary.excluded, firstSummary.unclassified], [100, 80, 15, 5]);
    assert.equal(summarizeTracking(secondStarted).mirage2.available, 85);
    const second = await save(excluded('mirage2', 8, 'embryonic_death'));
    const secondSummary = summarizeTracking(second).mirage2;
    assert.deepEqual([secondSummary.available, secondSummary.qualifying, secondSummary.excluded, secondSummary.unclassified], [85, 75, 8, 2]);
    assert.equal(summarizeTracking(second).remaining, 77);
    await assert.rejects(save({ ...excluded('mirage1', 18, 'unfertilized'), id: firstId }), /Mirage 2/);
    await assert.rejects(save(excluded('before_mirage1', 7)), /Mirage 1/);
    await assert.rejects(save(excluded('other', 95)), /quantité initiale/);
    await assert.rejects(save(excluded('other', 0)), /strictement positif/);
    await assert.rejects(save(excluded('other', 1, 'other', '  ')), /motif/);
    assert.deepEqual(await repo.load(quail.id), second);
    const correction = await save({ ...excluded('mirage1', 14, 'unfertilized'), id: firstId }, later);
    assert.equal(correction.discards.find((item) => item.id === firstId).updatedAt, later);
    const removed = await save({ kind: 'deleteDiscard', id: firstId });
    assert.equal(summarizeTracking(removed).mirage2.available, 100);
    for (const category of Object.keys(DISCARD_CATEGORIES)) {
      await save(excluded('after_mirage2', 1, category, category === 'other' ? 'Cassé lors du contrôle' : null));
    }
    const last = await repo.load(quail.id);
    assert.equal(last.discards.length, 9);
    assert.equal(summarizeTracking(last).remaining, 84);
  });
});

test('observations datées, édition, ordre chronologique et suppression en cascade après réouverture', async (t) => {
  const f = fixture(t, { [KEYS.history]: history([quail]) });
  const access = f.runtime();
  await access(async (store) => {
    await store.tracking.change(quail.id, observed(later, 'Deuxième observation', 'eclosoir'), 'later', then);
    await store.tracking.change(quail.id, observed(then, 'Première observation'), 'first', then);
    await store.tracking.change(quail.id, { ...observed(then, 'Texte corrigé'), id: 'first' }, 'unused', later);
    await store.tracking.change(quail.id, mirage1(1), 'assessment', then);
    await store.tracking.change(quail.id, excluded('after_mirage2', 1), 'discarded', then);
  });
  f.closeAll();
  await f.runtime()(async (store) => {
    const state = await store.tracking.load(quail.id);
    assert.deepEqual(state.observations.map(({ id, content, stage }) => [id, content, stage]),
      [['first', 'Texte corrigé', null], ['later', 'Deuxième observation', 'eclosoir']]);
    await assert.rejects(store.tracking.change(quail.id, observed(then, ' '), 'empty', later), /Saisissez/);
    await store.tracking.change(quail.id, { kind: 'deleteObservation', id: 'first' }, 'unused', later);
    assert.deepEqual((await store.tracking.load(quail.id)).observations.map((item) => item.id), ['later']);
    await writeHistory(store, []);
  });
  const sql = f.connect();
  for (const table of ['incubation_waves', 'wave_assessments', 'egg_discard_events', 'wave_observations']) {
    assert.equal((await sql.getFirstAsync(`SELECT count(*) AS n FROM ${table}`)).n, 0);
  }
  await sql.execAsync('PRAGMA foreign_keys = ON');
  await assert.rejects(sql.runAsync("INSERT INTO wave_observations VALUES ('orphan','absent',NULL,'note','a','b','c')"), /FOREIGN KEY/);
});

test('écritures de suivi concurrentes et rafraîchissement natif gardent la quantité et les entrées', async (t) => {
  const f = fixture(t);
  const front = f.runtime();
  const back = f.runtime();
  await front((store) => writeHistory(store, [{ ...linked, initialEggCount: 20 }]));
  await Promise.all([
    front((store) => store.tracking.change(linked.id, excluded('before_mirage1', 4), 'first-discard', then)),
    back(async (store) => {
      const [wave] = await readHistory(store);
      await writeHistory(store, [{ ...wave, initialEggCount: undefined, notificationIds: ['refreshed'] }]);
      await store.tracking.change(linked.id, mirage1(15), 'first-assessment', then);
    }),
  ]);
  const state = await front((store) => store.tracking.load(linked.id));
  assert.equal(state.initialEggCount, 20);
  assert.equal(state.discards.length, 1);
  assert.equal(state.assessments.length, 1);
  assert.equal(summarizeTracking(state).remaining, 16);
  assert.deepEqual((await front(readHistory))[0].notificationIds, ['refreshed']);
});

test('sauvegarde M2 et restauration atomique du suivi, aperçu périmé, point de récupération et fichiers M0R', async (t) => {
  const f = fixture(t, { ...snapshot, [KEYS.history]: history([linked, quail]) });
  const open = f.runtime();
  const exported = await open(async (store) => {
    await store.tracking.change(linked.id, { kind: 'quantity', count: 100 }, 'unused', then);
    await store.tracking.change(linked.id, mirage1(80), 'M1', then);
    await store.tracking.change(linked.id, mirage2(75), 'M2', then);
    await store.tracking.change(linked.id, excluded('mirage1', 15), 'D1', then);
    await store.tracking.change(linked.id, observed(then, 'Une observation', 'mirage2'), 'O1', then);
    return deserializeBackup(serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3', then));
  });
  const expected = exported.data.waves.find(({ id }) => id === linked.id);
  assert.equal(exported.backupVersion, 2);
  assert.equal(exported.dataModelVersion, 7); // M5R : modèle 7
  assert.equal(exported.data.waves.find(({ id }) => id === quail.id).initialEggCount, null);
  validateTracking(expected);
  assert.equal(summarizeTracking(expected).remaining, 85);

  await open(async (store) => {
    const initial = await readSnapshot(store);
    const preview = prepareRestore(backup, initial);
    await store.tracking.change(linked.id, observed(later, 'Nouvelle note'), 'O2', later);
    const before = await readSnapshot(store);
    await assert.rejects(restoreConfirmedData(store, preview, before, wrong), /nouvel aperçu/);
    const currentPreview = prepareRestore(backup, before);
    f.failRunWith((_name, sql) => { if (sql === 'DELETE FROM wave_observations') throw new Error('remplacement interrompu'); });
    await assert.rejects(restoreConfirmedData(store, currentPreview, before, wrong), /remplacement interrompu/);
    assert.deepEqual(await readSnapshot(store), before);
    assert.equal(await readRecoveryPoint(store), null);

    f.failRunWith(() => {});
    await restoreConfirmedData(store, currentPreview, before, async (waves) => waves.length);
    assert.deepEqual(await store.tracking.load(linked.id), emptyTracking());
    const recovery = await readRecoveryPoint(store);
    assert.deepEqual(recovery.before, before);
    assert.equal(recovery.version, 6); // M5R : point de récupération incluant le stock (version 6)
    assert.equal(toBackupData(recovery.before).waves.find(({ id }) => id === linked.id).observations.length, 2);

    const now = await readSnapshot(store);
    await restoreConfirmedData(store, prepareRestore(exported, now), now, async (waves) => waves.length);
    const done = await readSnapshot(store);
    assert.deepEqual(stable(toBackupData(done)), exported.data);
    assert.equal(done[KEYS.destination], destination);
    assert.deepEqual(await store.tracking.load(linked.id), {
      initialEggCount: expected.initialEggCount, assessments: expected.assessments, discards: expected.discards, observations: expected.observations,
    });
    const checkpoint = await readRecoveryPoint(store);
    assert.equal((await restoreConfirmedData(store, prepareRestore(exported, done), done, wrong)).changed, false);
    assert.deepEqual(await readRecoveryPoint(store), checkpoint);
  });

  const corrupt = structuredClone(exported);
  corrupt.data.waves.find(({ id }) => id === linked.id).discards[0].quantity = 101;
  assert.throws(() => deserializeBackup(JSON.stringify(corrupt)), /œufs écartés/);
  const duplicate = structuredClone(exported);
  duplicate.data.waves.find(({ id }) => id === quail.id).observations = expected.observations;
  assert.throws(() => deserializeBackup(JSON.stringify(duplicate)), /identifiant du suivi en double/);
});

test('90 œufs fécondés dont 5 écartés, 15 retraits et 85 restants sur 100 œufs', async (t) => {
  const f = fixture(t, { [KEYS.history]: history([quail]) });
  await f.runtime()(async ({ tracking }) => {
    const save = (change, id) => tracking.change(quail.id, change, id, then);
    await save({ kind: 'quantity', count: 100 }, 'unused');
    await save(mirage1(90), 'mirage');
    const dead = await save(excluded('mirage1', 5, 'embryonic_death', null, 5), 'dead');
    assert.equal(summarizeTracking(dead).mirage1.qualifying, 90);
    const complete = await save(excluded('mirage1', 10, 'unfertilized_confirmed', null, null), 'confirmed');
    const summary = summarizeTracking(complete);
    assert.deepEqual([summary.totalDiscarded, summary.remaining, summary.mirage1.available], [15, 85, 100]);
    assert.deepEqual([summary.mirage1.qualifying, summary.mirage1.qualifiedExcluded, summary.mirage1.unclassified], [90, 5, 0]);
    assert.equal(summary.mirage2.available, 85);
    await assert.rejects(save({ ...excluded('mirage1', 5, 'embryonic_death', null, 4), id: 'dead' }, 'unused'), /Mirage 1/);
    await assert.rejects(save({ ...excluded('mirage1', 10, 'unfertilized_confirmed', null, 1), id: 'confirmed' }, 'unused'), /compté/);
    assert.deepEqual(await tracking.load(quail.id), complete);
    const unknown = await save({ ...excluded('mirage1', 5, 'embryonic_death', null, null), id: 'dead' }, 'unused');
    assert.equal(unknown.discards.find((entry) => entry.id === 'dead').qualifiedDiscardCount, null);
    assert.equal(summarizeTracking(unknown).mirage1.unclassified, null);
    const clear = await save({ ...excluded('mirage1', 10, 'clear_undetermined', null, null), id: 'confirmed' }, 'unused');
    assert.equal(clear.discards.find((entry) => entry.id === 'confirmed').category, 'clear_undetermined');
    assert.equal(summarizeTracking(clear).remaining, 85);
    await save(mirage2(85), 'second');
    await assert.rejects(save({ ...excluded('mirage1', 6, 'embryonic_death', null, null), id: 'dead' }, 'unused'), /Mirage 2/);
  });
});

const oldLot = { ...linked, key: '2026-11-20', j0: { year: 2026, month: 11, day: 20 }, initialEggCount: 100 };

test('dates réelles, chronologie partielle, retraits du même jour et attribution des moments autres', async (t) => {
  const f = fixture(t);
  const open = f.runtime();
  await open((store) => writeHistory(store, [oldLot]));
  const timing = { j0: oldLot.key, today: '2026-12-13' };
  await open(async ({ tracking }) => {
    const save = (change, id) => tracking.change(oldLot.id, change, id, then);
    await assert.rejects(save(mirage1(80, '2026-11-19'), 'mirage'), /précède/);
    await assert.rejects(save(mirage1(80, '2026-12-14'), 'mirage'), /futur/);
    await assert.rejects(save(excluded('other', 1, 'damaged', null, null, '2026-11-19'), 'prior'), /précède/);
    await assert.rejects(save(excluded('other', 1, 'damaged', null, null, '2026-12-14'), 'prior'), /futur/);
    await save(mirage1(90, '2026-11-28'), 'mirage');
    await assert.rejects(save({ ...mirage2(70), value: { ...mirage2(70).value, occurredAt: '2026-11-27' } }, 'second'), /avant le Mirage 1/);
    const second = { ...mirage2(70), value: { ...mirage2(70).value, occurredAt: '2026-12-05' } };
    await save(second, 'second');
    await assert.rejects(save(excluded('before_mirage1', 2, 'damaged', null, null, '2026-11-29'), 'wrong'), /contredit/);
    await assert.rejects(save(excluded('mirage1', 2, 'damaged', null, 0, '2026-11-27'), 'wrong'), /contredit/);
    const early = await save(excluded('other', 3, 'damaged', null, null, '2026-11-21'), 'early');
    assert.equal(summarizeTracking(early, timing).mirage1.available, 97);
    const ambiguous = await save(excluded('other', 2, 'damaged', null, null, '2026-11-28'), 'same');
    assert.equal(summarizeTracking(ambiguous, timing).mirage1.available, null);
    assert.equal(summarizeTracking(ambiguous, timing).mirage2.available, 95);
    const clarified = await save({ ...excluded('before_mirage1', 2, 'damaged', null, null, '2026-11-28'), id: 'same' }, 'unused');
    assert.equal(summarizeTracking(clarified, timing).mirage1.available, 95);
    assert.equal(summarizeTracking(clarified, timing).mirage1.unclassified, 5);
    const after = await save(excluded('other', 4, 'damaged', null, null, '2026-12-06'), 'late');
    assert.equal(summarizeTracking(after, timing).mirage2.available, 95);
    assert.equal(summarizeTracking(after, timing).remaining, 91);
    // L’exclusion « avant le Mirage 1 » du 28 interdit de déplacer le mirage au 27.
    await assert.rejects(save(mirage1(90, '2026-11-27'), 'unused'), /contredit/);
  });
});

test('migration SQLite M2, ancien point de récupération et dates historiques mises en doute', async (t) => {
  const f = fixture(t);
  const v2 = f.connect();
  await v2.execAsync(MIGRATIONS[0]);
  await v2.execAsync(MIGRATIONS[1]);
  await v2.execAsync('PRAGMA user_version = 2');
  await v2.runAsync('UPDATE app_metadata SET legacy_imported = 1');
  await v2.runAsync(`INSERT INTO incubation_waves (id,j0,species_id,days,added_at,destination,events,sync_state,position,initial_egg_count)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, oldLot.id, oldLot.key, oldLot.speciesId, JSON.stringify(oldLot.days), oldLot.addedAt, 'local', '[]', 'local', 0, 100);
  await v2.runAsync('INSERT INTO wave_assessments VALUES (?,?,?,?,?,?,?,?)', 'v2-first', oldLot.id, 'mirage1', 90, '2026-11-19', null, then, later);
  await v2.runAsync('INSERT INTO egg_discard_events VALUES (?,?,?,?,?,?,?,?,?)', 'v2-discard', oldLot.id, 'mirage1', 'unfertilized', 10, '2026-11-19', null, then, later);
  await v2.execAsync('CREATE TABLE egg_discard_events_v3 (blocker INTEGER)');
  await assert.rejects(f.runtime()(wrong), /Impossible d’ouvrir/);
  assert.equal((await v2.getFirstAsync('PRAGMA user_version')).user_version, 2);
  assert.ok(!(await v2.getAllAsync('PRAGMA table_info(wave_assessments)')).some((column) => column.name === 'legacy_timing'));
  await v2.execAsync('DROP TABLE egg_discard_events_v3');

  await f.runtime()(async (store) => {
    const live = await store.tracking.load(oldLot.id);
    assert.deepEqual(live.assessments.map(({ id, occurredAt, legacyTiming }) => [id, occurredAt, legacyTiming]), [['v2-first', '2026-11-19', true]]);
    assert.deepEqual(live.discards.map(({ id, category, legacyTiming, qualifiedDiscardCount }) => [id, category, legacyTiming, qualifiedDiscardCount]),
      [['v2-discard', 'unfertilized', true, null]]);
    assert.equal(summarizeTracking(live, { j0: oldLot.key, today: '2026-12-13' }).mirage1.available, null);

    const now = await readSnapshot(store);
    const raw = toBackupData(now);
    const old = {
      format: 'app.eier.backup', backupVersion: 2, dataModelVersion: 2, appVersion: '1.4.3', createdAt: then,
      data: { ...raw, stock: undefined /* fichier antérieur à M5 */, waves: raw.waves.map(({ hatching, ...wave }) => ({
        ...wave, assessments: wave.assessments.map(({ legacyTiming, ...entry }) => entry),
        discards: wave.discards.map(({ legacyTiming, qualifiedDiscardCount, ...entry }) => entry),
      })) },
    };
    const previousWave = old.data.waves[0];
    const previous = { ...now, tracking: [{ waveId: oldLot.id, assessments: previousWave.assessments, discards: previousWave.discards, observations: [] }] };
    await store.setItem(KEYS.journal, JSON.stringify({ version: 2, state: 'committed', createdAt: then, before: previous }));
    const point = await readRecoveryPoint(store);
    const migrated = deserializeBackup(JSON.stringify(old));
    assert.deepEqual(migrated.data, deserializeBackup(serializeBackup(toBackupData(point.before, point.version === 2), '1.4.3', then)).data);
    assert.equal(migrated.data.waves[0].discards[0].qualifiedDiscardCount, null);
    assert.equal((await restoreConfirmedData(store, prepareRestore(migrated, now), now, wrong)).changed, false);
    assert.equal((await readRecoveryPoint(store)).version, 2);

    const unauthorized = structuredClone(migrated);
    delete unauthorized.data.waves[0].assessments[0].legacyTiming;
    assert.throws(() => deserializeBackup(JSON.stringify(unauthorized)), /précède/);
    await store.tracking.change(oldLot.id, { ...excluded('before_mirage1', 10, 'clear_undetermined', null, null, '2026-11-20'), id: 'v2-discard' }, 'unused', later);
    await store.tracking.change(oldLot.id, mirage1(90, '2026-11-22'), 'unused', later);
    const corrected = await store.tracking.load(oldLot.id);
    assert.equal(corrected.assessments[0].legacyTiming, undefined);
    assert.equal(summarizeTracking(corrected, { j0: oldLot.key, today: '2026-12-13' }).mirage1.available, 90);
  });
});

test('le reclassement temporel d’un retrait M2 n’invalide pas une sauvegarde historique ni un bilan fiable', async (t) => {
  const f = fixture(t);
  const { hatching: _hatching, ...oldWave } = backup.data.waves[0];
  const raw = {
    ...backup,
    dataModelVersion: 2,
    data: { ...backup.data, stock: undefined /* fichier antérieur à M5 */, waves: [{
      ...oldWave, j0: oldLot.j0, initialEggCount: 100,
      assessments: [{ id: 'm2-old-a', ...mirage1(95, '2026-11-27').value, createdAt: then, updatedAt: then }],
      discards: [{ id: 'm2-old-d', stage: 'other', quantity: 10, category: 'damaged', occurredAt: '2026-11-22', note: null, createdAt: then, updatedAt: then }],
    }] },
  };
  const migrated = deserializeBackup(JSON.stringify(raw));
  const wave = migrated.data.waves[0];
  const timing = { j0: oldLot.key, today: '2026-12-13' };
  assert.equal(summarizeTracking(wave, timing).mirage1.available, null);
  const open = f.runtime();
  await open(async (store) => {
    const now = await readSnapshot(store);
    await restoreConfirmedData(store, prepareRestore(migrated, now), now, async () => {});
    await assert.rejects(store.tracking.change(wave.id, { kind: 'quantity', count: 99 }, 'unused', then), /incompatible/);
    const fixed = await store.tracking.change(wave.id, mirage1(90, '2026-11-27'), 'unused', then);
    assert.equal(summarizeTracking(fixed, timing).mirage1.available, 90);
  });
});

test('fichier de plus de 512 Kio, limites en UTF-8 et refus atomique d’un ajout qui bloque l’export', async (t) => {
  const { BACKUP_GROWTH_BYTES, MAX_BACKUP_BYTES, utf8Size } = require('../src/lib/backupSize');
  assert.equal(utf8Size('abcé🪺\uD800'), new TextEncoder().encode('abcé🪺\uD800').length);
  const notes = Array.from({ length: 1000 }, (_, index) => ({
    id: `note-${index}`, occurredAt: then, createdAt: then, updatedAt: then, stage: null, content: 'a'.repeat(3990),
  }));
  const base = { ...backup.data.waves[0], observations: notes };
  const content = serializeBackup({ ...backup.data, waves: [base] }, '1.4.3', then);
  assert.ok(utf8Size(content) > 512 * 1024);
  const pageSize = utf8Size(content);
  assert.ok(pageSize > BACKUP_GROWTH_BYTES && pageSize < MAX_BACKUP_BYTES);
  const large = deserializeBackup(content);
  assert.equal(large.data.waves[0].observations.length, notes.length);
  const f = fixture(t);
  await f.runtime()(async (store) => {
    const now = await readSnapshot(store);
    await restoreConfirmedData(store, prepareRestore(large, now), now, async () => {});
    await assert.rejects(store.tracking.change(base.id, observed(then, 'Note suivante'), 'beyond', later), /limite de sauvegarde/);
    assert.equal((await store.tracking.load(base.id)).observations.length, 1000);
    await store.tracking.change(base.id, { ...observed(then, 'Note abrégée'), id: 'note-0' }, 'unused', later);
    const reexport = serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3', then);
    assert.ok(utf8Size(reexport) < pageSize);
    assert.equal(deserializeBackup(reexport).data.waves[0].observations.length, 1000);
  });
  assert.throws(() => deserializeBackup(content.padEnd(MAX_BACKUP_BYTES + 1, ' ')), /4 Mio/);
});

const {
  activeClosure, closureRevision, emptyHatching, hatchIndicators, hatchSummary,
} = require('../src/lib/hatching');
const { reconcileReminders } = require('../src/lib/reminderPlan');
const hatchTiming = { j0: oldLot.key, today: '2026-12-13' };
const transferTo = (count, occurredAt = '2026-12-06') => ({ kind: 'transfer', value: { mode: 'physical', count, occurredAt, note: null } });
const freshHatch = (alive, occurredAt, { dead = 0, afterTransfer = false, minute = null, editId } = {}) => ({
  kind: 'hatch', editId, value: { alive, dead, occurredAt, minute, afterTransfer, note: null },
});
const mortality = (count, occurredAt, afterSameDayHatches = false) => ({
  kind: 'mortality', value: { count, occurredAt, afterSameDayHatches, note: null },
});
const closeLot = ({ cycle, tracking }, nonHatched, { zero = false, allowIncomplete = false, actualEnd = '2026-12-10' } = {}) => ({
  kind: 'close', expected: closureRevision(cycle, tracking), allowIncomplete,
  value: { actualEnd, zeroConfirmed: zero, note: null, nonHatched: nonHatched === null ? null :
    nonHatched ? [{ category: 'unknown', count: nonHatched, note: null }] : [] },
});

test('scénarios A et B : progression sur plusieurs jours, mortalité et conservation des exclusions', async (t) => {
  for (const additional of [0, 3]) {
    const f = fixture(t);
    const open = f.runtime();
    await open(async (store) => {
      await writeHistory(store, [oldLot]);
      await store.tracking.change(oldLot.id, excluded('before_mirage1', 15, 'damaged', null, null, '2026-11-23'), 'before', then);
      const h = store.hatching;
      const save = (change, id) => h.change(oldLot.id, change, id, then);
      await save(transferTo(85), 'unused');
      if (additional) await store.tracking.change(oldLot.id, excluded('eclosion', additional, 'damaged', null, null, '2026-12-07'), 'inside', then);
      for (const [alive, date] of [[12, '2026-12-07'], [46, '2026-12-08'], [14, '2026-12-09']]) await save(freshHatch(alive, date), date);
      const data = await save(mortality(2, '2026-12-09'), 'dead');
      const stats = hatchSummary(data.tracking, data.cycle, hatchTiming);
      assert.deepEqual([stats.concerned, stats.totalHatched, stats.alive, stats.deaths, stats.remaining, stats.totalExcluded],
        [85, 72, 70, 2, 13 - additional, 15 + additional]);
      assert.equal(stats.before, 15);
      assert.equal(stats.inside, additional);
      assert.equal(stats.state, 'hatching');
      await assert.rejects(save(closeLot(data, 13 - additional + 1), 'wrong'), /équilibrer le bilan/);
      const closed = await save(closeLot(data, 13 - additional), 'closed');
      assert.equal(activeClosure(closed.cycle).completeness, 'complete');
      assert.equal(hatchIndicators(closed.tracking, closed.cycle, hatchTiming).indicators.liveYield.value, 0.7);
      assert.equal((await readHistory(store))[0].closed, true);
    });
  }
});

test('transfert partiel, retraits hors transfert et signalement d’un retrait non attribué', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [oldLot]);
    const save = (change, id) => store.hatching.change(oldLot.id, change, id, then);
    const discard = (change, id) => store.tracking.change(oldLot.id, change, id, then);
    await discard(excluded('other', 5, 'damaged', null, null, '2026-12-05'), 'early');
    await assert.rejects(save(transferTo(96), 'unused'), /dépassent/);
    await save(transferTo(80), 'unused');
    await save(freshHatch(30, '2026-12-07'), 'hatch');
    const withoutGroup = excluded('other', 3, 'damaged', null, null, '2026-12-07');
    await discard(withoutGroup, 'out');
    let data = await store.hatching.load(oldLot.id);
    let stats = hatchSummary(data.tracking, data.cycle, hatchTiming);
    assert.deepEqual([stats.notTransferred, stats.remaining, stats.uncertain], [15, null, 3]);
    await discard({ ...withoutGroup, id: 'out', value: { ...withoutGroup.value, hatchAllocation: 'outside' } }, 'unused');
    const outside = excluded('other', 12, 'damaged', null, null, '2026-12-07');
    await discard({ ...outside, value: { ...outside.value, hatchAllocation: 'outside' } }, 'out2');
    data = await store.hatching.load(oldLot.id);
    stats = hatchSummary(data.tracking, data.cycle, hatchTiming);
    assert.deepEqual([stats.notTransferred, stats.unexplained, stats.remaining, stats.outside, stats.totalExcluded], [15, 0, 50, 15, 20]);
    assert.equal(activeClosure((await save(closeLot(data, 50), 'closed')).cycle).completeness, 'complete');
  });
});

test('scénarios C et D : équipement inchangé, quantité inconnue et zéro confirmé', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    const unknown = { ...oldLot, id: 'unknown-hatch', initialEggCount: undefined };
    const zero = { ...oldLot, id: 'zero-hatch', initialEggCount: 50 };
    await writeHistory(store, [unknown, zero]);
    const h = store.hatching;
    const start = await h.load(unknown.id);
    assert.deepEqual(start.cycle, emptyHatching());
    assert.equal(hatchSummary(start.tracking, start.cycle, hatchTiming).state, 'incubating');
    await h.change(unknown.id, { kind: 'transfer', value: { mode: 'same_equipment', count: null, occurredAt: '2026-12-06', note: null } }, 'unused', then);
    await h.change(unknown.id, freshHatch(30, '2026-12-07'), 'hatch', then);
    const data = await h.change(unknown.id, mortality(2, '2026-12-08'), 'dead', then);
    const stats = hatchSummary(data.tracking, data.cycle, hatchTiming);
    assert.deepEqual([stats.concerned, stats.alive, stats.remaining], [null, 28, null]);
    await assert.rejects(h.change(unknown.id, closeLot(data, null), 'wrong', then), /bilan incomplet/);
    const incomplete = await h.change(unknown.id, closeLot(data, null, { allowIncomplete: true }), 'incomplete', then);
    assert.equal(activeClosure(incomplete.cycle).completeness, 'incomplete');
    assert.equal(hatchIndicators(incomplete.tracking, incomplete.cycle, hatchTiming).indicators.liveYield.value, null);
    const open = await h.load(zero.id);
    await assert.rejects(h.change(zero.id, closeLot(open, 50), 'wrong', then), /bilan incomplet/);
    const total = await h.change(zero.id, closeLot(open, 50, { zero: true, actualEnd: '2026-11-21' }), 'zero', then);
    assert.equal(activeClosure(total.cycle).completeness, 'complete');
    assert.deepEqual([hatchSummary(total.tracking, total.cycle, hatchTiming).observed, hatchIndicators(total.tracking, total.cycle, hatchTiming).indicators.liveYield.value], [true, 0]);
  });
});

test('journal : dates réelles, ordre du même jour, incréments, non-duplication, correction et suppression', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [oldLot]);
    const save = (change, id) => store.hatching.change(oldLot.id, change, id, then);
    await assert.rejects(save(transferTo(15, '2026-11-19'), 'unused'), /date réelle/);
    await save(transferTo(15), 'unused');
    await assert.rejects(save(freshHatch(1, '2026-12-14'), 'future'), /date réelle/);
    await assert.rejects(save(freshHatch(1, '2026-12-05'), 'before'), /suit|suivre/);
    await assert.rejects(save(freshHatch(10, '2026-12-06'), 'one'), /ordre/);
    await save(freshHatch(10, '2026-12-06', { dead: 1, minute: 480, afterTransfer: true }), 'one');
    await assert.rejects(save(freshHatch(10, '2026-12-06', { dead: 1, afterTransfer: true }), 'one'), /déjà été enregistré/);
    await assert.rejects(save(mortality(1, '2026-12-06'), 'inconnu'), /précisez l’ordre/i);
    await save(mortality(9, '2026-12-06', true), 'dead');
    await assert.rejects(save(mortality(2, '2026-12-06', true), 'excess'), /mortalité/i);
    const late = await save(freshHatch(2, '2026-12-06', { minute: 570, afterTransfer: true }), 'two');
    assert.deepEqual(late.cycle.events.map((record) => record.minute), [480, 570]);
    assert.deepEqual([hatchSummary(late.tracking, late.cycle, hatchTiming).deaths,
      hatchSummary(late.tracking, late.cycle, hatchTiming).alive], [10, 3]);
    await assert.rejects(save(freshHatch(1, '2026-12-07', { editId: 'one' }), 'unused'), /mortalité/i);
    await assert.rejects(save({ kind: 'deleteHatch', id: 'one' }, 'unused'), /mortalité/i);
    await assert.rejects(save(transferTo(12), 'unused'), /dépassent/);
    await assert.rejects(store.tracking.change(oldLot.id, excluded('other', 89, 'damaged', null, null, '2026-12-05'), 'too-many', then), /dépassent/);
    await save({ kind: 'deleteMortality', id: 'dead' }, 'unused');
    const edited = await save(freshHatch(7, '2026-12-06', { editId: 'one', afterTransfer: true }), 'unused');
    assert.deepEqual(edited.cycle.events.map((record) => record.id), ['one', 'two']);
    await save({ kind: 'deleteHatch', id: 'one' }, 'unused');
    assert.equal((await store.hatching.load(oldLot.id)).cycle.events.length, 1);
  });
});

test('clôture manuelle, révision contrôlée, réouverture et conservation des bilans antérieurs', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [oldLot]);
    const save = (change, id, stamp = then) => store.hatching.change(oldLot.id, change, id, stamp);
    const first = await save(freshHatch(20, '2026-12-07'), 'first');
    const preview = closeLot(first, 80);
    const second = await save(freshHatch(10, '2026-12-08'), 'second');
    await assert.rejects(save(preview, 'stale'), /bilan/);
    const closed = await save(closeLot(second, 70), 'first-close');
    await assert.rejects(save(freshHatch(2, '2026-12-09'), 'cannot'), /Rouvrez/);
    await assert.rejects(store.tracking.change(oldLot.id, { kind: 'quantity', count: 99 }, 'cannot', then), /Rouvrez/);
    const reopened = await save({ kind: 'reopen', reason: 'Corriger le premier relevé' }, 'unused', later);
    assert.equal(reopened.cycle.closures[0].closedAt, closed.cycle.closures[0].closedAt);
    assert.equal(reopened.cycle.closures[0].reopenedAt, later);
    assert.equal((await readHistory(store))[0].closed, undefined);
    await assert.rejects(save(mortality(1, '2026-12-11'), 'too-late', later), /fin réelle précédente/);
    const corrected = await save(freshHatch(19, '2026-12-07', { editId: 'first' }), 'unused', later);
    const final = await save(closeLot(corrected, 71), 'last-close', later);
    assert.deepEqual(final.cycle.closures.map(({ id, nonHatched }) => [id, nonHatched[0].count]), [['first-close', 70], ['last-close', 71]]);
    assert.equal(hatchSummary(final.tracking, final.cycle, hatchTiming).alive, 29);
    assert.equal(final.cycle.events.length, 2);
    assert.equal(final.cycle.closures[0].reopenNote, 'Corriger le premier relevé');
  });
});

test('rappels d’une vague clôturée : reprise après erreur, réouverture, autre vague et agenda préservés', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    const wave = { ...linked, initialEggCount: 20, restored: true, destination: 'local' };
    await writeHistory(store, [wave, { ...quail, restored: true }]);
    await store.setItem(KEYS.destination, destination);
    const records = new Map();
    const reference = Number(new Date(then));
    let fail = false;
    const port = {
      allowed: async () => true,
      list: async () => [...records.values()],
      cancel: async (id) => { if (fail) throw new Error('test'); records.delete(id); },
      schedule: async (id, time) => { records.set(id, { identifier: id, content: { data: { reminderAt: time.getTime() } } }); return id; },
    };
    const refresh = async () => reconcileReminders(await readHistory(store), port, () => reference, false);
    await refresh();
    const original = [...records.keys()].sort();
    assert.ok(original.some((id) => id.includes(wave.id)) && original.some((id) => id.includes(quail.id)));
    const data = await store.hatching.load(wave.id);
    await store.hatching.change(wave.id, closeLot(data, 20, { zero: true, actualEnd: '2026-12-13' }), 'done', then);
    fail = true;
    assert.equal((await refresh()).status, 'failed');
    assert.equal((await readHistory(store)).find((item) => item.id === wave.id).closed, true);
    fail = false;
    assert.equal((await refresh()).status, 'ok');
    assert.deepEqual([...records.keys()].sort(), original.filter((id) => id.includes(quail.id)));
    assert.deepEqual((await readHistory(store)).find((item) => item.id === wave.id).events, wave.events);
    const preview = await previewCalendarTransfer(store, {
      allowed: async () => true,
      calendars: async () => [{ id: '52', account: 'LOCAL', accountType: 'LOCAL', title: 'Incubations' }],
    }, { year: 2026, month: 12, day: 13 });
    assert.equal(preview.waves, 1);
    await store.hatching.change(wave.id, { kind: 'reopen', reason: 'Rectifier' }, 'unused', later);
    await refresh();
    await refresh();
    assert.deepEqual([...records.keys()].sort(), original);
  });
});

test('migration SQLite 3 → 4, rollback transactionnel et préservation de M2R', async (t) => {
  const f = fixture(t);
  const old = f.connect();
  for (const migration of MIGRATIONS.slice(0, 3)) await old.execAsync(migration);
  await old.execAsync('PRAGMA user_version=3');
  await old.runAsync('UPDATE app_metadata SET legacy_imported=1');
  await old.runAsync(`INSERT INTO incubation_waves(id,j0,species_id,days,added_at,destination,events,sync_state,position,initial_egg_count)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, oldLot.id, oldLot.key, oldLot.speciesId, JSON.stringify(oldLot.days), oldLot.addedAt, oldLot.destination,
  JSON.stringify(oldLot.events), oldLot.sync, 0, 100);
  await old.runAsync(`INSERT INTO egg_discard_events(id,wave_id,stage_key,category_key,quantity,occurred_at,note,created_at,updated_at,legacy_timing,qualified_discard_count)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`, 'old-exclusion', oldLot.id, 'mirage1', 'unfertilized', 15, '2026-11-27', null, then, later, 1, null);
  const checkpoint = { version: 3, state: 'committed', createdAt: then, before: snapshot };
  await old.runAsync('INSERT INTO recovery_checkpoint VALUES (1,?)', JSON.stringify(checkpoint));
  await old.execAsync('CREATE TABLE wave_hatch_mortalities(blocker INTEGER)');
  await assert.rejects(f.runtime()(wrong), /Impossible d’ouvrir/);
  assert.equal((await old.getFirstAsync('PRAGMA user_version')).user_version, 3);
  assert.ok(!(await old.getAllAsync('PRAGMA table_info(egg_discard_events)')).some((column) => column.name === 'hatch_allocation'));
  await old.execAsync('DROP TABLE wave_hatch_mortalities');
  f.failReadWith(wrong);
  await f.runtime()(async (store) => {
    const [wave] = await readHistory(store);
    assert.deepEqual([wave.id, wave.initialEggCount, wave.closed, wave.events], [oldLot.id, 100, undefined, oldLot.events]);
    assert.deepEqual((await store.hatching.load(oldLot.id)).cycle, emptyHatching());
    const [entry] = (await store.tracking.load(oldLot.id)).discards;
    assert.deepEqual([entry.id, entry.category, entry.qualifiedDiscardCount, entry.legacyTiming, entry.hatchAllocation],
      ['old-exclusion', 'unfertilized', null, true, undefined]);
    assert.deepEqual(await readRecoveryPoint(store), checkpoint);
  });
  assert.equal((await old.getFirstAsync('PRAGMA user_version')).user_version, MIGRATIONS.length);
});

test('deux runtimes concurrents ne peuvent pas dépasser les œufs disponibles ni modifier un bilan fermé', async (t) => {
  const f = fixture(t);
  const a = f.runtime();
  const b = f.runtime();
  await a((store) => writeHistory(store, [oldLot]));
  const results = await Promise.allSettled([
    a((store) => store.hatching.change(oldLot.id, freshHatch(60, '2026-12-07'), 'a', then)),
    b((store) => store.hatching.change(oldLot.id, freshHatch(60, '2026-12-07'), 'b', then)),
  ]);
  assert.deepEqual(results.map(({ status }) => status).sort(), ['fulfilled', 'rejected']);
  const active = await b((store) => store.hatching.load(oldLot.id));
  assert.equal(active.cycle.events.length, 1);
  await a((store) => store.hatching.change(oldLot.id, closeLot(active, 40), 'closed', later));
  await assert.rejects(b((store) => store.tracking.change(oldLot.id, excluded('after_mirage2', 1), 'new', later)), /Rouvrez/);
  f.closeAll();
  await f.runtime()(async (store) => {
    const persisted = await store.hatching.load(oldLot.id);
    assert.equal(activeClosure(persisted.cycle).id, 'closed');
    await writeHistory(store, []);
  });
  const sql = f.connect();
  for (const table of ['wave_hatch_events', 'wave_closures', 'wave_closure_eggs']) {
    assert.equal((await sql.getFirstAsync(`SELECT count(*) AS n FROM ${table}`)).n, 0);
  }
});

test('sauvegarde M3, aperçu obsolète, restauration transactionnelle et retour au modèle M2R', async (t) => {
  const f = fixture(t);
  const open = f.runtime();
  await open(async (store) => {
    await writeHistory(store, [oldLot]);
    await store.setItem(KEYS.destination, destination);
    const start = await readSnapshot(store);
    const startFile = deserializeBackup(serializeBackup(toBackupData(start), '1.4.3', then));
    const stale = prepareRestore(startFile, start);
    const h = store.hatching;
    await h.change(oldLot.id, transferTo(90), 'unused', then);
    const after = await h.change(oldLot.id, freshHatch(80, '2026-12-07', { dead: 2 }), 'hatch', then);
    await assert.rejects(restoreConfirmedData(store, stale, await readSnapshot(store), wrong), /nouvel aperçu/);
    await h.change(oldLot.id, closeLot(after, 8, { allowIncomplete: true }), 'historical', then);
    await h.change(oldLot.id, { kind: 'reopen', reason: 'Préciser le retrait' }, 'unused', later);
    const removal = excluded('other', 10, 'damaged', null, null, '2026-12-07');
    await store.tracking.change(oldLot.id, { ...removal, value: { ...removal.value, hatchAllocation: 'outside' } }, 'outside', later);
    const updated = await h.load(oldLot.id);
    await h.change(oldLot.id, closeLot(updated, 8), 'active', later);
    const snapshotM3 = await readSnapshot(store);
    const complete = deserializeBackup(serializeBackup(toBackupData(snapshotM3), '1.4.3', later));
    const preview = prepareRestore(startFile, snapshotM3);
    f.failRunWith((_name, sql) => { if (sql === 'DELETE FROM wave_closures') throw new Error('test de rollback M3'); });
    await assert.rejects(restoreConfirmedData(store, preview, snapshotM3, wrong), /rollback M3/);
    assert.deepEqual(await readSnapshot(store), snapshotM3);
    assert.equal(await readRecoveryPoint(store), null);

    f.failRunWith(() => {});
    const { hatching: _hatching, ...previousWave } = startFile.data.waves[0];
    const previousFile = deserializeBackup(JSON.stringify({ ...startFile, dataModelVersion: 3, data: { ...startFile.data, stock: undefined, waves: [previousWave] } }));
    assert.deepEqual(previousFile.data.waves[0].hatching, emptyHatching());
    await restoreConfirmedData(store, prepareRestore(previousFile, snapshotM3), snapshotM3, async (waves) => assert.equal(waves[0].closed, undefined));
    const checkpoint = await readRecoveryPoint(store);
    assert.deepEqual(checkpoint.before, snapshotM3);
    assert.equal(checkpoint.version, 6); // M5R : point de récupération incluant le stock (version 6)

    const now = await readSnapshot(store);
    await restoreConfirmedData(store, prepareRestore(complete, now), now, async (waves) => assert.equal(waves[0].closed, true));
    const result = await readSnapshot(store);
    assert.equal(result[KEYS.destination], destination);
    assert.deepEqual(stable(toBackupData(result)), complete.data);
    const recovery = await readRecoveryPoint(store);
    assert.equal((await restoreConfirmedData(store, prepareRestore(complete, result), result, wrong)).changed, false);
    assert.deepEqual(await readRecoveryPoint(store), recovery);
  });
});

test('la réserve de sauvegarde permet de clôturer près de 4 Mio sans tronquer le journal', async (t) => {
  const { BACKUP_GROWTH_BYTES, MAX_BACKUP_BYTES, utf8Size } = require('../src/lib/backupSize');
  const records = Array.from({ length: 1000 }, (_, index) => ({
    id: `reserved-${index}`, occurredAt: then, createdAt: then, updatedAt: then, stage: null, content: 'a'.repeat(3990),
  }));
  const base = { ...backup.data.waves[0], initialEggCount: 100, observations: records, hatching: {
    ...emptyHatching(), events: [{ id: 'existing', ...freshHatch(11, '2026-12-13').value, createdAt: then, updatedAt: then }],
  } };
  const path = serializeBackup({ ...backup.data, waves: [base] }, '1.4.3', then);
  assert.ok(utf8Size(path) > BACKUP_GROWTH_BYTES && utf8Size(path) < MAX_BACKUP_BYTES);
  const incoming = deserializeBackup(path);
  const f = fixture(t);
  await f.runtime()(async (store) => {
    const before = await readSnapshot(store);
    await restoreConfirmedData(store, prepareRestore(incoming, before), before, async () => {});
    await assert.rejects(store.hatching.change(base.id, freshHatch(1, '2026-12-13'), 'too-large', then), /limite de sauvegarde/);
    const status = await store.hatching.load(base.id);
    assert.equal(status.cycle.events.length, 1);
    const closed = await store.hatching.change(base.id, closeLot(status, 89, { actualEnd: '2026-12-13' }), 'closed', then);
    assert.equal(activeClosure(closed.cycle).completeness, 'complete');
    const saved = deserializeBackup(serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3', later));
    assert.equal(saved.data.waves[0].observations.length, records.length);
    assert.equal(saved.data.waves[0].hatching.closures[0].nonHatched[0].count, 89);
  });
});

// ---- M3R : indicateurs, chronologie, bilans figés et fin réelle -------------------------------

const { eggBalance, fertilityKnowledge, effectiveEnd } = require('../src/lib/hatching');
const { HATCH_NOTE_LIMIT, CLASSIFICATION_NOTE_LIMIT } = require('../src/lib/hatching');
const lot = (id, initialEggCount = 100) => ({ ...oldLot, id, initialEggCount });
const indicatorsOf = (data) => hatchIndicators(data.tracking, data.cycle, hatchTiming);

test('M3R : mirage partiel, éclosion sur fécondés inconnue malgré un bilan de production complet', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [lot('partial')]);
    await store.tracking.change('partial', mirage1(50, '2026-11-27'), 'm1', then);
    const open = await store.hatching.change('partial', freshHatch(45, '2026-12-07'), 'h', then);
    let result = indicatorsOf(open);
    assert.equal(result.production, 'open');
    assert.deepEqual([result.indicators.hatchingOnInitial.value, result.indicators.hatchingOnInitial.nature], [0.45, 'partial']);
    const closed = await store.hatching.change('partial', closeLot(open, 55), 'close', then);
    result = indicatorsOf(closed);
    assert.equal(result.production, 'complete');
    assert.deepEqual([result.biology.status, result.biology.fertile, result.biology.undetermined, result.biology.infertile], ['incomplete', 50, 50, 0]);
    assert.deepEqual(result.indicators.hatchingOnInitial, {
      numerator: 45, denominator: 100, value: 0.45, nature: 'definitive', reason: null, population: 'initial',
    });
    // 45 / 50 = 90 % ne doit jamais apparaître comme un taux définitif.
    assert.deepEqual(result.indicators.hatchingOnFertile, {
      numerator: 45, denominator: null, value: null, nature: 'unknown', reason: 'fertility_unknown', population: 'fertile_known',
    });
    assert.deepEqual([result.indicators.fertility.value, result.indicators.fertility.nature, result.indicators.fertility.population],
      [0.5, 'partial', 'mirage1_available']);
    assert.equal(result.populations.fertile, null);
  });
});

test('M3R : exclusions à fécondation indéterminée et aucune infertilité déduite', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [lot('clear'), lot('damaged')]);
    for (const [id, category] of [['clear', 'clear_undetermined'], ['damaged', 'damaged']]) {
      await store.tracking.change(id, mirage1(50, '2026-11-27'), `${id}-m1`, then);
      await store.tracking.change(id, excluded('mirage1', 50, category, null, 0, '2026-11-27'), `${id}-out`, then);
      const data = await store.hatching.change(id, freshHatch(45, '2026-12-07'), `${id}-h`, then);
      assert.equal(summarizeTracking(data.tracking, hatchTiming).mirage1.unclassified, 0);
      const closed = await store.hatching.change(id, closeLot(data, 5), `${id}-close`, then);
      const result = indicatorsOf(closed);
      assert.deepEqual([result.production, result.biology.status, result.biology.infertile, result.biology.undetermined], ['complete', 'incomplete', 0, 50]);
      assert.deepEqual([result.indicators.hatchingOnFertile.value, result.indicators.hatchingOnFertile.reason], [null, 'fertility_unknown']);
      assert.deepEqual([result.indicators.excluded.value, result.indicators.excluded.nature], [0.5, 'definitive']);
    }
  });
});

test('M3R : mirage entièrement classé, données biologiques fiables et taux définitif sur fécondés', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [lot('full'), lot('early')]);
    await store.tracking.change('full', mirage1(90, '2026-11-27'), 'm1', then);
    await store.tracking.change('full', excluded('mirage1', 10, 'unfertilized_confirmed', null, 0, '2026-11-27'), 'infertile', then);
    const open = await store.hatching.change('full', freshHatch(72, '2026-12-07'), 'h', then);
    let result = indicatorsOf(open);
    assert.deepEqual([result.biology.status, result.biology.known], ['complete', 100]);
    assert.deepEqual([result.indicators.hatchingOnFertile.value, result.indicators.hatchingOnFertile.nature], [0.8, 'partial']);
    result = indicatorsOf(await store.hatching.change('full', closeLot(open, 18), 'close', then));
    assert.deepEqual(result.indicators.fertility, {
      numerator: 90, denominator: 100, value: 0.9, nature: 'definitive', reason: null, population: 'mirage1_available',
    });
    assert.deepEqual(result.indicators.hatchingOnFertile, {
      numerator: 72, denominator: 90, value: 0.8, nature: 'definitive', reason: null, population: 'fertile_known',
    });
    assert.equal(result.indicators.hatchingOnTransferred.reason, 'no_physical_transfer');

    // Un retrait avant le mirage : taux de fécondation exact sur les disponibles, mais pas sur la vague entière.
    await store.tracking.change('early', excluded('before_mirage1', 4, 'damaged', null, null, '2026-11-23'), 'cracked', then);
    await store.tracking.change('early', mirage1(86, '2026-11-27'), 'early-m1', then);
    await store.tracking.change('early', excluded('mirage1', 10, 'unfertilized_confirmed', null, 0, '2026-11-27'), 'early-infertile', then);
    const early = await store.hatching.change('early', freshHatch(70, '2026-12-07'), 'early-h', then);
    const knowledge = fertilityKnowledge(early.tracking, hatchTiming);
    assert.deepEqual([knowledge.status, knowledge.undetermined, knowledge.availableAtMirage1], ['incomplete', 0, 96]);
    result = indicatorsOf(early);
    assert.equal(result.indicators.fertility.nature, 'definitive');
    assert.equal(result.indicators.hatchingOnFertile.value, null);
  });
});

test('M3R : chronologie sans transfert, saisie tardive valide et corrections dans les deux sens', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [lot('chrono'), lot('same')]);
    const hatch = (change, id) => store.hatching.change('chrono', change, id, then);
    const track = (change, id) => store.tracking.change('chrono', change, id, then);
    await hatch(freshHatch(10, '2026-12-07'), 'first');
    // Mirage déclaré réellement effectué après les éclosions : refusé, y compris le Mirage 2.
    await assert.rejects(track(mirage1(80, '2026-12-08'), 'late'), /ne peut pas suivre les premières éclosions/);
    await assert.rejects(track({ kind: 'assessment', value: { stage: 'mirage2', occurredAt: '2026-12-09', qualifyingCount: 70, note: null } }, 'late2'), /Mirage 2/);
    // Saisie le 13 décembre d’un mirage réellement fait avant : acceptée. Le même jour reste incertain, donc accepté.
    await track(mirage1(80, '2026-11-27'), 'm1');
    await track({ kind: 'assessment', value: { stage: 'mirage2', occurredAt: '2026-12-07', qualifyingCount: 70, note: null } }, 'm2');
    // Correction d’un mirage vers une date postérieure : refusée.
    await assert.rejects(track({ kind: 'assessment', value: { stage: 'mirage2', occurredAt: '2026-12-10', qualifyingCount: 70, note: null } }, 'unused'), /ne peut pas suivre/);
    // Ajout ou correction d’une éclosion antérieure aux mirages : refusé.
    await assert.rejects(hatch(freshHatch(2, '2026-12-05'), 'before'), /ne peut pas suivre/);
    await assert.rejects(hatch(freshHatch(10, '2026-12-01', { editId: 'first' }), 'unused'), /ne peut pas suivre/);
    // Retraits M2R rattachés aux mirages après les éclosions : refusés ; un « autre moment » reste possible.
    await writeHistory(store, [lot('chrono'), lot('same'), lot('nomirage')]);
    await store.hatching.change('nomirage', freshHatch(5, '2026-12-07'), 'nomirage-h', then);
    await assert.rejects(store.tracking.change('nomirage', excluded('before_mirage1', 1, 'damaged', null, null, '2026-12-08'), 'x1', then), /retrait rattaché aux mirages/);
    await store.tracking.change('nomirage', excluded('before_mirage1', 1, 'damaged', null, null, '2026-12-01'), 'x0', then);
    await track(excluded('other', 1, 'damaged', null, null, '2026-12-08'), 'x2');
    const data = await store.hatching.load('chrono');
    assert.deepEqual(data.tracking.assessments.map((entry) => entry.occurredAt), ['2026-11-27', '2026-12-07']);
    assert.equal(data.cycle.events[0].occurredAt, '2026-12-07');

    // Même équipement : aucun retrait ne peut concerner des œufs « non transférés ».
    await store.hatching.change('same', { kind: 'transfer', value: { mode: 'same_equipment', count: null, occurredAt: '2026-12-06', note: null } }, 'unused', then);
    const outside = excluded('other', 2, 'damaged', null, null, '2026-12-07');
    await assert.rejects(store.tracking.change('same', { ...outside, value: { ...outside.value, hatchAllocation: 'outside' } }, 'o', then), /non transférés/);
  });
});

test('M3R : dates historiques M2 préservées et restauration refusant une contradiction manifeste', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [lot('history')]);
    await store.hatching.change('history', freshHatch(10, '2026-12-07'), 'h', then);
    const snapshotNow = await readSnapshot(store);
    const data = toBackupData(snapshotNow);
    const late = { id: 'm1', stage: 'mirage1', occurredAt: '2026-12-09', qualifyingCount: 80, note: null, createdAt: then, updatedAt: then };
    // Une date M2 mise en doute (legacyTiming) reste lisible ; une date fiable contradictoire est refusée.
    const legacy = { ...data, waves: [{ ...data.waves[0], assessments: [{ ...late, legacyTiming: true }] }] };
    assert.equal(deserializeBackup(serializeBackup(legacy, '1.4.3', then)).data.waves[0].assessments[0].legacyTiming, true);
    assert.throws(() => serializeBackup({ ...data, waves: [{ ...data.waves[0], assessments: [late] }] }, '1.4.3', then), /ne peut pas suivre/);
  });
});

test('M3R : bilan figé conservé après réouverture, nouvelle clôture distincte sans double production', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [lot('trace')]);
    const save = (change, id, stamp = then) => store.hatching.change('trace', change, id, stamp);
    await store.tracking.change('trace', excluded('before_mirage1', 15, 'damaged', null, null, '2026-11-23'), 'x', then);
    await save(transferTo(85), 'unused');
    await save(freshHatch(72, '2026-12-07'), 'h');
    let data = await save(mortality(2, '2026-12-09'), 'd');
    data = await save(closeLot(data, 13), 'first');
    const original = stable(data.cycle.closures[0].snapshot);
    assert.deepEqual(original, {
      version: 1, kind: 'production', replaces: null, initial: 100, excluded: 15, transferMode: 'physical', transferred: 85,
      hatched: 72, alive: 70, dead: 2, nonHatched: 13, completeness: 'complete',
    });
    await save({ kind: 'reopen', reason: 'Un relevé était compté deux fois' }, 'unused', later);
    data = await save(freshHatch(70, '2026-12-07', { editId: 'h' }), 'unused', later);
    data = await save(closeLot(data, 15), 'second', later);
    const [first, second] = data.cycle.closures;
    assert.deepEqual(first.snapshot, original);
    assert.deepEqual([second.id, second.snapshot.kind, second.snapshot.replaces, second.snapshot.hatched, second.snapshot.nonHatched],
      ['second', 'correction', 'first', 70, 15]);
    // Une seule production par vague : les clôtures suivantes la corrigent, le bilan courant reste calculé.
    assert.equal(data.cycle.closures.filter((entry) => entry.snapshot.kind === 'production').length, 1);
    assert.equal(activeClosure(data.cycle).id, 'second');
    assert.equal(hatchSummary(data.tracking, data.cycle, hatchTiming).totalHatched, 70);
    const sql = f.connect();
    await assert.rejects(sql.runAsync(`UPDATE wave_closures SET snapshot = '{}' WHERE id = 'first'`), /ne peut pas être réécrit/);
    await assert.rejects(sql.runAsync(`UPDATE wave_closures SET actual_end = '2026-12-11' WHERE id = 'first'`), /ne peut pas être réécrit/);
    await assert.rejects(sql.runAsync(`UPDATE wave_closure_eggs SET quantity = 1 WHERE closure_id = 'first'`), /ne peut pas être réécrit/);
    const tampered = stable(data.cycle);
    tampered.closures[1].snapshot.hatched = 71;
    assert.throws(() => require('../src/lib/hatching').validateHatching(tampered, data.tracking, hatchTiming), /incohérente/);
  });
});

test('M3R : correction explicite et motivée de la fin réelle sans déplacer de décès', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [lot('end')]);
    const save = (change, id, stamp = then) => store.hatching.change('end', change, id, stamp);
    const data = await save(freshHatch(60, '2026-12-07'), 'h');
    await assert.rejects(save({ kind: 'correctEnd', actualEnd: '2026-12-12', reason: 'Erreur' }, 'unused'), /Aucune fin réelle/);
    await save(closeLot(data, 40), 'first');
    await assert.rejects(save({ kind: 'correctEnd', actualEnd: '2026-12-12', reason: 'Erreur' }, 'unused'), /Rouvrez/);
    await save({ kind: 'reopen', reason: 'Date de fin erronée' }, 'unused', later);
    await assert.rejects(save(mortality(1, '2026-12-11'), 'too-late', later), /corrigez d’abord la fin réelle/);
    await assert.rejects(save({ kind: 'correctEnd', actualEnd: '2026-12-12', reason: '  ' }, 'unused', later), /pourquoi/);
    await assert.rejects(save({ kind: 'correctEnd', actualEnd: '2026-12-10', reason: 'Même date' }, 'unused', later), /différente/);
    await assert.rejects(save({ kind: 'correctEnd', actualEnd: '2026-12-06', reason: 'Trop tôt' }, 'unused', later), /jamais déplacés/);
    let corrected = await save({ kind: 'correctEnd', actualEnd: '2026-12-12', reason: 'Le dernier œuf a éclos le 12' }, 'unused', later);
    const [closure] = corrected.cycle.closures;
    assert.deepEqual([closure.actualEnd, effectiveEnd(closure), closure.endCorrection.reason, closure.snapshot.hatched],
      ['2026-12-10', '2026-12-12', 'Le dernier œuf a éclos le 12', 60]);
    corrected = await save(mortality(1, '2026-12-11'), 'dead', later);
    // Revenir avant un décès enregistré le déplacerait implicitement hors de l’incubation : refusé.
    await assert.rejects(save({ kind: 'correctEnd', actualEnd: '2026-12-10', reason: 'Retour' }, 'unused', later), /jamais déplacés/);
    const final = await save(closeLot(corrected, 40, { actualEnd: '2026-12-12' }), 'second', later);
    assert.deepEqual(final.cycle.closures.map((entry) => [entry.id, entry.actualEnd, entry.endCorrection?.actualEnd ?? null]),
      [['first', '2026-12-10', '2026-12-12'], ['second', '2026-12-12', null]]);
    await save({ kind: 'reopen', reason: 'Vérifier' }, 'unused', later);
    await assert.rejects(save({ kind: 'correctEnd', actualEnd: '2026-12-12', reason: 'Identique' }, 'unused', later), /différente/);
    // Une nouvelle correction vise la dernière clôture ; celle de la clôture précédente reste figée.
    const reread = await save({ kind: 'correctEnd', actualEnd: '2026-12-13', reason: 'Après coup' }, 'unused', later);
    assert.deepEqual(reread.cycle.closures.map((entry) => entry.endCorrection?.actualEnd), ['2026-12-12', '2026-12-13']);
  });
});

test('M3R : anciennes clôtures M3 préservées sans bilan inventé (SQLite 4 → 5 et sauvegarde modèle 4)', async (t) => {
  const f = fixture(t);
  const old = f.connect();
  for (const migration of MIGRATIONS.slice(0, 4)) await old.execAsync(migration);
  await old.execAsync('PRAGMA user_version=4');
  await old.runAsync('UPDATE app_metadata SET legacy_imported=1');
  await old.runAsync(`INSERT INTO incubation_waves(id,j0,species_id,days,added_at,destination,events,sync_state,position,initial_egg_count)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, oldLot.id, oldLot.key, oldLot.speciesId, JSON.stringify(oldLot.days), oldLot.addedAt, oldLot.destination,
  JSON.stringify(oldLot.events), oldLot.sync, 0, 100);
  await old.runAsync(`INSERT INTO wave_hatch_events(id,wave_id,occurred_at,minute,hatched_alive_count,hatched_dead_count,after_transfer,note,created_at,updated_at)
    VALUES ('h',?,?,NULL,60,0,0,NULL,?,?)`, oldLot.id, '2026-12-07', then, then);
  await old.runAsync(`INSERT INTO wave_closures(id,wave_id,position,actual_end,closed_at,reopened_at,reopen_note,note,completeness,zero_confirmed,non_hatched_known)
    VALUES ('m3-close',?,0,'2026-12-10',?,?,'Corriger',NULL,'complete',0,1)`, oldLot.id, then, later);
  await old.runAsync(`INSERT INTO wave_closure_eggs(closure_id,category_key,quantity,note) VALUES ('m3-close','unknown',40,NULL)`);
  await f.runtime()(async (store) => {
    assert.equal((await old.getFirstAsync('PRAGMA user_version')).user_version, MIGRATIONS.length);
    const data = await store.hatching.load(oldLot.id);
    const [closure] = data.cycle.closures;
    assert.deepEqual([closure.id, closure.snapshot, closure.endCorrection, closure.nonHatched[0].count], ['m3-close', null, null, 40]);
    const next = await store.hatching.change(oldLot.id, closeLot(data, 40), 'm3r-close', later);
    assert.deepEqual([next.cycle.closures[0].snapshot, next.cycle.closures[1].snapshot.kind, next.cycle.closures[1].snapshot.replaces],
      [null, 'correction', 'm3-close']);
    // Une sauvegarde M3 (modèle 4) se lit avec des bilans historiques indisponibles.
    const current = toBackupData(await readSnapshot(store));
    const wave = current.waves[0];
    const m3 = {
      format: 'app.eier.backup', backupVersion: 2, dataModelVersion: 4, appVersion: '1.4.3', createdAt: then, preferences: undefined,
      data: { ...current, stock: undefined, waves: [{ ...wave, hatching: { ...wave.hatching, closures: [wave.hatching.closures[0]].map(({ snapshot: _s, endCorrection: _e, ...entry }) => entry)
        .map((entry) => ({ ...entry, reopenedAt: null, reopenNote: null })) } }] },
    };
    delete m3.preferences;
    const decoded = deserializeBackup(JSON.stringify(m3));
    assert.deepEqual([decoded.dataModelVersion, decoded.data.waves[0].hatching.closures[0].snapshot], [7, null]); // M5R : modèle courant 7
    // Un bilan absent ne peut pas suivre un bilan figé.
    await store.hatching.change(oldLot.id, { kind: 'reopen', reason: 'Encore' }, 'unused', later);
    const third = await store.hatching.change(oldLot.id, closeLot(await store.hatching.load(oldLot.id), 40), 'third', later);
    const broken = stable(third.cycle);
    broken.closures[2].snapshot = null;
    assert.throws(() => require('../src/lib/hatching').validateHatching(broken, third.tracking, hatchTiming), /manquant/);
  });
});

test('M3R : export, restauration, point de récupération et restauration identique avec bilans figés', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [lot('io')]);
    const save = (change, id, stamp = then) => store.hatching.change('io', change, id, stamp);
    let data = await save(freshHatch(50, '2026-12-07'), 'h');
    data = await save(closeLot(data, 50), 'first');
    await save({ kind: 'reopen', reason: 'Fin erronée' }, 'unused', later);
    data = await save({ kind: 'correctEnd', actualEnd: '2026-12-11', reason: 'Dernière éclosion le 11' }, 'unused', later);
    await save(closeLot(data, 50, { actualEnd: '2026-12-11' }), 'second', later);
    const full = await readSnapshot(store);
    const file = deserializeBackup(serializeBackup(toBackupData(full), '1.4.3', later));
    const closures = file.data.waves[0].hatching.closures;
    assert.deepEqual(closures.map((entry) => [entry.id, entry.snapshot.kind, entry.endCorrection?.actualEnd ?? null]),
      [['first', 'production', '2026-12-11'], ['second', 'correction', null]]);
    // Un ancien point de récupération M3 (clôtures sans bilan figé) reste exportable.
    const m3Point = stable(full);
    for (const cycle of m3Point.hatching) for (const closure of cycle.closures) { delete closure.snapshot; delete closure.endCorrection; }
    const legacyExport = deserializeBackup(serializeBackup(toBackupData(m3Point), '1.4.3', later));
    assert.deepEqual(legacyExport.data.waves[0].hatching.closures.map((entry) => [entry.snapshot, entry.endCorrection]), [[null, null], [null, null]]);
    // Restauration transactionnelle vers l’état vide puis retour, sans réécrire de bilan.
    await writeHistory(store, []);
    const emptied = await readSnapshot(store);
    await restoreConfirmedData(store, prepareRestore(file, emptied), emptied, async () => {});
    const restored = await readSnapshot(store);
    assert.deepEqual(stable(restored.hatching), stable(full.hatching));
    assert.deepEqual((await readRecoveryPoint(store)).before, emptied);
    const point = await readRecoveryPoint(store);
    assert.equal((await restoreConfirmedData(store, prepareRestore(file, restored), restored, wrong)).changed, false);
    assert.deepEqual(await readRecoveryPoint(store), point);
  });
});

test('M3R : la réserve de clôture couvre le bilan figé et une sauvegarde proche de 4 Mio reste valide', async (t) => {
  const { MAX_BACKUP_BYTES, utf8Size } = require('../src/lib/backupSize');
  // Bilan maximal d’une clôture : 4 catégories, notes au plafond en caractères UTF-8 de 4 octets, nombres maximaux.
  const big = Number.MAX_SAFE_INTEGER;
  const closure = {
    id: 'x'.repeat(128), actualEnd: '2026-12-13', closedAt: then, reopenedAt: null, reopenNote: null, zeroConfirmed: false,
    note: '😀'.repeat(HATCH_NOTE_LIMIT / 2), completeness: 'incomplete', endCorrection: null,
    nonHatched: ['unknown', 'embryonic_death', 'shell_death', 'other'].map((category) => ({ category, count: big, note: '😀'.repeat(CLASSIFICATION_NOTE_LIMIT / 2) })),
    snapshot: { version: 1, kind: 'correction', replaces: 'y'.repeat(128), initial: big, excluded: big, transferMode: 'same_equipment', transferred: null,
      hatched: big, alive: big, dead: big, nonHatched: big, completeness: 'incomplete' },
  };
  assert.ok(utf8Size(JSON.stringify(closure)) < 8192 - 1024, `bilan maximal ${utf8Size(JSON.stringify(closure))} octets`);
  // Le scénario de la réserve M3 enregistre désormais un bilan figé sans tronquer le journal.
  const records = Array.from({ length: 1000 }, (_, index) => ({
    id: `reserved-${index}`, occurredAt: then, createdAt: then, updatedAt: then, stage: null, content: 'a'.repeat(3990),
  }));
  const base = { ...backup.data.waves[0], initialEggCount: 100, observations: records, hatching: {
    ...emptyHatching(), events: [{ id: 'existing', ...freshHatch(11, '2026-12-13').value, createdAt: then, updatedAt: then }],
  } };
  const incoming = deserializeBackup(serializeBackup({ ...backup.data, waves: [base] }, '1.4.3', then));
  const f = fixture(t);
  await f.runtime()(async (store) => {
    const before = await readSnapshot(store);
    await restoreConfirmedData(store, prepareRestore(incoming, before), before, async () => {});
    const status = await store.hatching.load(base.id);
    const closed = await store.hatching.change(base.id, closeLot(status, 89, { actualEnd: '2026-12-13' }), 'closed', then);
    assert.equal(activeClosure(closed.cycle).snapshot.hatched, 11);
    const contents = serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3', later);
    assert.ok(utf8Size(contents) <= MAX_BACKUP_BYTES);
    const saved = deserializeBackup(contents);
    assert.equal(saved.data.waves[0].observations.length, records.length);
    assert.equal(saved.data.waves[0].hatching.closures[0].snapshot.nonHatched, 89);
  });
});

test('M3R : quantités affichées distinctes après éclosions et clôture (100 / 15 / 72 / 13)', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [lot('balance')]);
    await store.tracking.change('balance', excluded('before_mirage1', 15, 'damaged', null, null, '2026-11-23'), 'x', then);
    const empty = await store.hatching.load('balance');
    assert.deepEqual([eggBalance(empty.tracking, empty.cycle, hatchTiming).notExcluded, eggBalance(empty.tracking, empty.cycle, hatchTiming).started], [85, false]);
    await store.hatching.change('balance', transferTo(85), 'unused', then);
    let data = await store.hatching.change('balance', freshHatch(72, '2026-12-07'), 'h', then);
    let balance = eggBalance(data.tracking, data.cycle, hatchTiming);
    assert.deepEqual([balance.initial, balance.excluded, balance.notExcluded, balance.hatched, balance.notHatchedNotExcluded, balance.toClassify, balance.classifiedNonHatched],
      [100, 15, 85, 72, 13, 13, null]);
    data = await store.hatching.change('balance', closeLot(data, 13), 'c', then);
    balance = eggBalance(data.tracking, data.cycle, hatchTiming);
    assert.deepEqual([balance.closed, balance.classifiedNonHatched, balance.toClassify], [true, 13, 0]);
    // L’historique M2R reste celui des mirages : quantité initiale − exclusions.
    assert.equal(summarizeTracking(data.tracking, hatchTiming).remaining, 85);
  });
});

test('M3R : rappels et agenda inchangés par une correction de fin réelle puis une nouvelle clôture', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    const wave = { ...linked, initialEggCount: 20, restored: true, destination: 'local' };
    await writeHistory(store, [wave, { ...quail, restored: true }]);
    const records = new Map();
    const port = {
      allowed: async () => true,
      list: async () => [...records.values()],
      cancel: async (id) => { records.delete(id); },
      schedule: async (id, time) => { records.set(id, { identifier: id, content: { data: { reminderAt: time.getTime() } } }); return id; },
    };
    const refresh = async () => reconcileReminders(await readHistory(store), port, () => Number(new Date(then)), false);
    await refresh();
    const original = [...records.keys()].sort();
    const save = (change, id, stamp = then) => store.hatching.change(wave.id, change, id, stamp);
    await save(closeLot(await store.hatching.load(wave.id), 20, { zero: true, actualEnd: '2026-12-12' }), 'done');
    await refresh();
    const others = original.filter((id) => !id.includes(wave.id));
    assert.deepEqual([...records.keys()].sort(), others);
    await save({ kind: 'reopen', reason: 'Fin erronée' }, 'unused', later);
    const corrected = await save({ kind: 'correctEnd', actualEnd: '2026-12-13', reason: 'Fin le 13' }, 'unused', later);
    await save(closeLot(corrected, 20, { zero: true, actualEnd: '2026-12-13' }), 'again', later);
    await refresh();
    assert.deepEqual([...records.keys()].sort(), others);
    assert.deepEqual((await readHistory(store)).find((item) => item.id === wave.id).events, wave.events);
  });
});

// ---- M3R : contradictions chronologiques héritées de M3 ----------------------------------------

const { hatchChronologyConflicts } = require('../src/lib/hatching');

async function m3Base(f) {
  const old = f.connect();
  for (const migration of MIGRATIONS.slice(0, 4)) await old.execAsync(migration);
  await old.execAsync('PRAGMA user_version=4');
  await old.runAsync('UPDATE app_metadata SET legacy_imported=1');
  await old.runAsync(`INSERT INTO incubation_waves(id,j0,species_id,days,added_at,destination,events,sync_state,position,initial_egg_count)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, oldLot.id, oldLot.key, oldLot.speciesId, JSON.stringify(oldLot.days), oldLot.addedAt, oldLot.destination,
  JSON.stringify(oldLot.events), oldLot.sync, 0, 100);
  // M3 acceptait un mirage et un retrait « au Mirage 2 » datés après les premières éclosions, sans transfert.
  await old.runAsync(`INSERT INTO wave_assessments(id,wave_id,stage_key,qualifying_count,occurred_at,note,created_at,updated_at,legacy_timing)
    VALUES ('m3-m1',?,'mirage1',80,'2026-12-08',NULL,?,?,0)`, oldLot.id, then, then);
  await old.runAsync(`INSERT INTO egg_discard_events(id,wave_id,stage_key,category_key,quantity,occurred_at,note,created_at,updated_at,legacy_timing,qualified_discard_count)
    VALUES ('m3-x','${oldLot.id}','mirage2','damaged',3,'2026-12-09',NULL,?,?,0,NULL)`, then, then);
  await old.runAsync(`INSERT INTO wave_hatch_events(id,wave_id,occurred_at,minute,hatched_alive_count,hatched_dead_count,after_transfer,note,created_at,updated_at)
    VALUES ('m3-h',?,'2026-12-07',NULL,10,0,0,NULL,?,?)`, oldLot.id, then, then);
  return old;
}

test('M3R : base M3 contradictoire migrée, signalée, exportée et réimportée avec son incertitude', async (t) => {
  const f = fixture(t);
  const old = await m3Base(f);
  // Point de récupération M3 contenant la même contradiction, sans marquage historique.
  const point = { version: 4, state: 'committed', createdAt: then, before: {
    ...snapshot, [KEYS.history]: history([{ ...oldLot }]),
    tracking: [{ waveId: oldLot.id, observations: [],
      assessments: [{ id: 'p-m1', stage: 'mirage1', qualifyingCount: 80, occurredAt: '2026-12-08', note: null, createdAt: then, updatedAt: then }],
      discards: [] }],
    hatching: [{ waveId: oldLot.id, transfer: null, mortalities: [], closures: [],
      events: [{ id: 'p-h', occurredAt: '2026-12-07', minute: null, alive: 10, dead: 0, afterTransfer: false, note: null, createdAt: then, updatedAt: then }] }],
  } };
  await old.runAsync('INSERT INTO recovery_checkpoint VALUES (1,?)', JSON.stringify(point));
  let exported;
  await f.runtime()(async (store) => {
    const data = await store.hatching.load(oldLot.id);
    // Dates, quantités et identifiants d’origine conservés ; contradiction marquée comme historique.
    assert.deepEqual(data.tracking.assessments.map((e) => [e.id, e.occurredAt, e.qualifyingCount, e.legacyTiming]), [['m3-m1', '2026-12-08', 80, true]]);
    assert.deepEqual(data.tracking.discards.map((e) => [e.id, e.occurredAt, e.quantity, e.legacyTiming]), [['m3-x', '2026-12-09', 3, true]]);
    assert.deepEqual(hatchChronologyConflicts(data.cycle, data.tracking).map((e) => e.id), ['m3-m1', 'm3-x']);
    const result = indicatorsOf(data);
    assert.deepEqual([result.indicators.fertility.nature, result.indicators.fertility.reason, result.indicators.fertility.value], ['partial', 'historical_timing', 0.8]);
    assert.deepEqual([result.biology.status, result.indicators.hatchingOnFertile.value, result.indicators.hatchingOnFertile.reason],
      ['incomplete', null, 'historical_timing']);
    // Export après migration.
    exported = serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3', later);
    // Export de l’ancien point de récupération.
    const recovery = await readRecoveryPoint(store);
    const fromPoint = deserializeBackup(serializeBackup(toBackupData(recovery.before, false, true), '1.4.3', later));
    assert.deepEqual(fromPoint.data.waves[0].assessments.map((e) => [e.id, e.occurredAt, e.legacyTiming]), [['p-m1', '2026-12-08', true]]);
    // Nouvelle contradiction toujours refusée, même à côté d’une donnée historique.
    await assert.rejects(store.tracking.change(oldLot.id, { kind: 'assessment', value: { stage: 'mirage2', occurredAt: '2026-12-09', qualifyingCount: 70, note: null } }, 'new', later), /ne peut pas suivre/);
    // Modifier la quantité sans changer la date conserve le marquage ; la régularisation explicite le retire.
    let tracking = await store.tracking.change(oldLot.id, mirage1(81, '2026-12-08'), 'unused', later);
    assert.equal(tracking.assessments[0].legacyTiming, true);
    await assert.rejects(store.tracking.change(oldLot.id, mirage1(81, '2026-12-09'), 'unused', later), /ne peut pas suivre/);
    tracking = await store.tracking.change(oldLot.id, mirage1(81, '2026-11-27'), 'unused', later);
    assert.deepEqual([tracking.assessments[0].occurredAt, tracking.assessments[0].legacyTiming], ['2026-11-27', undefined]);
    tracking = await store.tracking.change(oldLot.id, { kind: 'discard', id: 'm3-x', value: { stage: 'mirage2', category: 'damaged', quantity: 3, occurredAt: '2026-12-04', note: null, qualifiedDiscardCount: null } }, 'unused', later);
    const regular = await store.hatching.load(oldLot.id);
    assert.deepEqual(hatchChronologyConflicts(regular.cycle, regular.tracking), []);
    assert.equal(indicatorsOf(regular).indicators.fertility.reason, 'fertility_unknown');
  });
  // Réimport de l’export : l’incertitude historique est conservée, puis réexportée à l’identique.
  const file = deserializeBackup(exported);
  assert.deepEqual(file.data.waves[0].assessments.map((e) => e.legacyTiming), [true]);
  const g = fixture(t);
  await g.runtime()(async (store) => {
    const before = await readSnapshot(store);
    await restoreConfirmedData(store, prepareRestore(file, before), before, async () => {});
    const again = deserializeBackup(serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3', later));
    assert.deepEqual(again.data.waves, file.data.waves);
  });
});

test('M3R : ancienne sauvegarde au modèle 4 contradictoire restaurée, modèle 5 non marqué toujours refusé', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [lot('m4')]);
    await store.hatching.change('m4', freshHatch(10, '2026-12-07'), 'm4-h', then);
    const data = toBackupData(await readSnapshot(store));
    const wave = { ...data.waves[0], assessments: [{ id: 'm4-m1', stage: 'mirage1', qualifyingCount: 80, occurredAt: '2026-12-08', note: null, createdAt: then, updatedAt: then }] };
    const m4 = JSON.parse(JSON.stringify({ format: 'app.eier.backup', backupVersion: 2, dataModelVersion: 4, appVersion: '1.4.3', createdAt: then,
      data: { ...data, stock: undefined, waves: [wave] } }));
    for (const closure of m4.data.waves[0].hatching.closures) { delete closure.snapshot; delete closure.endCorrection; }
    const decoded = deserializeBackup(JSON.stringify(m4));
    assert.deepEqual(decoded.data.waves[0].assessments.map((e) => [e.id, e.occurredAt, e.qualifyingCount, e.legacyTiming]), [['m4-m1', '2026-12-08', 80, true]]);
    const before = await readSnapshot(store);
    await restoreConfirmedData(store, prepareRestore(decoded, before), before, async () => {});
    assert.equal((await store.tracking.load('m4')).assessments[0].legacyTiming, true);
    // Le même contenu au modèle 5 sans marquage reste une contradiction manifeste.
    assert.throws(() => deserializeBackup(JSON.stringify({ ...m4, dataModelVersion: 5, data: { ...m4.data, waves: [{ ...m4.data.waves[0],
      hatching: { ...m4.data.waves[0].hatching, closures: [] } }] } })), /ne peut pas suivre/);
    // Les erreurs structurelles du modèle 4 restent refusées.
    const broken = JSON.parse(JSON.stringify(m4));
    broken.data.waves[0].assessments[0].qualifyingCount = -1;
    assert.throws(() => deserializeBackup(JSON.stringify(broken)), /invalides|Résultat|résultat/);
  });
});

// ---- M4 : statistiques de production ------------------------------------------------
const { productionResults, productionDashboard, readProductionData, periodRange } = require('../src/lib/analytics');
const { mirageRateText } = require('../src/lib/indicatorText');
const statsToday = '2026-12-13';
const resultsOf = async (store) => productionResults(await readProductionData(store), statsToday);
const board = (results, filters = {}) => productionDashboard(results, { from: null, to: null, speciesId: null, ...filters }, statsToday);
function lotOn(id, key, initialEggCount = 100, speciesId = 'poule') {
  const [year, month, day] = key.split('-').map(Number);
  const wave = { ...oldLot, id, key, j0: { year, month, day }, speciesId, initialEggCount };
  if (initialEggCount === null) delete wave.initialEggCount;
  return wave;
}
async function produce(store, id, alive, hatchDay, end, nonHatched, options = {}) {
  const data = await store.hatching.change(id, freshHatch(alive, hatchDay), `${id}-h`, then);
  return store.hatching.change(id, closeLot(data, nonHatched, { actualEnd: end, ...options }), `${id}-c`, then);
}
async function dump(f) {
  const sql = f.connect();
  const tables = await sql.getAllAsync(`SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`);
  const out = {};
  for (const { name } of tables) out[name] = await sql.getAllAsync(`SELECT * FROM "${name}"`);
  await sql.closeAsync();
  return JSON.stringify(out);
}

test('M4 : taux agrégés pondérés 59/110 et non moyenne des pourcentages', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [lotOn('a', '2026-11-01', 10), lotOn('b', '2026-11-01', 100)]);
    await produce(store, 'a', 9, '2026-11-22', '2026-11-23', 1);
    await produce(store, 'b', 50, '2026-11-22', '2026-11-23', 50);
    const { closed } = board(await resultsOf(store));
    const rate = closed.rates.hatchingOnInitial;
    assert.deepEqual([rate.definitive.numerator, rate.definitive.denominator, rate.definitive.waves, rate.excluded], [59, 110, 2, 0]);
    assert.equal(rate.definitive.value, 59 / 110);
    assert.notEqual(Math.round(rate.definitive.value * 1000), 700);
    assert.equal(rate.population, 'initial');
    // Sans mirage, la fécondation est inconnue : vagues exclues avec leur raison, aucun zéro inventé.
    assert.deepEqual([closed.rates.fertility.definitive.waves, closed.rates.fertility.definitive.value, closed.rates.fertility.reasons],
      [0, null, { missing_assessment: 2 }]);
    assert.deepEqual(closed.rates.hatchingOnTransferred.reasons, { no_physical_transfer: 2 });
    assert.deepEqual(closed.counts.hatched, { total: 59, waves: 2, unknown: 0 });
  });
});

test('M4 : filtres ce mois, cette année, tout, période personnalisée et espèce', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [lotOn('p-old', '2025-12-01'), lotOn('p-nov', '2026-10-20'), lotOn('p-dec', '2026-11-15'),
      lotOn('c-dec', '2026-11-20', 40, 'caille-japonaise'), lotOn('p-open', '2026-11-25')]);
    await produce(store, 'p-old', 70, '2025-12-21', '2025-12-22', 30);
    await produce(store, 'p-nov', 80, '2026-11-09', '2026-11-10', 20);
    await produce(store, 'p-dec', 60, '2026-12-05', '2026-12-06', 40);
    await produce(store, 'c-dec', 30, '2026-12-07', '2026-12-08', 10);
    const results = await resultsOf(store);
    const ids = (filters) => {
      const view = board(results, filters);
      return [view.closed.waves.map((entry) => entry.waveId).sort(), view.open.waves.map((entry) => entry.waveId)];
    };
    assert.deepEqual(periodRange('month', statsToday), { from: '2026-12-01', to: '2026-12-31' });
    assert.deepEqual(periodRange('month', '2027-02-10'), { from: '2027-02-01', to: '2027-02-28' });
    assert.deepEqual(periodRange('year', statsToday), { from: '2026-01-01', to: '2026-12-31' });
    assert.deepEqual(periodRange('custom', statsToday, { from: '2026-11-30', to: '2026-11-01' }), { from: '2026-11-01', to: '2026-11-30' });
    assert.deepEqual(ids(periodRange('month', statsToday)), [['c-dec', 'p-dec'], ['p-open']]);
    assert.deepEqual(ids(periodRange('year', statsToday)), [['c-dec', 'p-dec', 'p-nov'], ['p-open']]);
    assert.deepEqual(ids({}), [['c-dec', 'p-dec', 'p-nov', 'p-old'], ['p-open']]);
    assert.deepEqual(ids({ from: '2026-11-01', to: '2026-11-30' }), [['p-nov'], ['p-open']]);
    // Une vague commencée après la période n’y était pas en cours.
    assert.deepEqual(ids({ from: '2025-01-01', to: '2025-12-31' }), [['p-old'], []]);
    assert.deepEqual(ids({ ...periodRange('year', statsToday), speciesId: 'caille-japonaise' }), [['c-dec'], []]);
    const view = board(results, periodRange('year', statsToday));
    assert.deepEqual(view.species, ['caille-japonaise', 'poule']);
    // Série mensuelle : les mois sans clôture n’ont aucune donnée (pas un zéro mesuré).
    assert.equal(view.series.unit, 'month');
    assert.deepEqual(view.series.points.map((point) => [point.key, point.waves, point.hatched.waves]).slice(10),
      [['2026-11', 1, 1], ['2026-12', 2, 2]]);
    assert.equal(view.series.points[0].hatching.value, null);
    assert.equal(view.series.points[11].hatching.numerator, 90);
    assert.equal(view.series.points[11].hatching.denominator, 140);
    assert.deepEqual(board(results).series.points.map((point) => [point.key, point.waves]), [['2025', 1], ['2026', 3]]);
    assert.deepEqual(view.bySpecies.map((row) => [row.speciesId, row.waves, row.hatchingOnInitial.definitive.value]),
      [['poule', 2, 140 / 200], ['caille-japonaise', 1, 30 / 40]]);
  });
});

test('M4 : quantités inconnues distinctes de zéro, zéro confirmé et vague en cours provisoire', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [lotOn('unknown', '2026-11-01', null), lotOn('zero', '2026-11-01', 20), lotOn('running', '2026-11-20', 50)]);
    await produce(store, 'unknown', 30, '2026-11-22', '2026-11-23', null, { allowIncomplete: true });
    const zero = await store.hatching.load('zero');
    await store.hatching.change('zero', closeLot(zero, 20, { zero: true, actualEnd: '2026-11-23' }), 'zero-c', then);
    const { closed, open, quality } = board(await resultsOf(store));
    assert.deepEqual(closed.counts.initial, { total: 20, waves: 1, unknown: 1 });
    assert.deepEqual(closed.counts.hatched, { total: 30, waves: 2, unknown: 0 });
    const rate = closed.rates.hatchingOnInitial;
    assert.deepEqual([rate.definitive.numerator, rate.definitive.denominator, rate.definitive.value, rate.definitive.waves], [0, 20, 0, 1]);
    assert.equal(rate.excluded, 1);
    assert.equal(rate.partial.waves, 0);
    assert.deepEqual([quality.unknownInitial, quality.productionIncomplete, closed.incomplete], [1, 1, 1]);
    // Vague en cours sans éclosion : éclosions inconnues, jamais nulles.
    assert.deepEqual(open.counts.hatched, { total: 0, waves: 0, unknown: 1 });
    assert.deepEqual(open.rates.hatchingOnInitial.reasons, { not_observed: 1 });
    assert.equal(open.rates.hatchingOnInitial.definitive.value, null);
  });
});

test('M4 : clôtures incomplètes, biologie incomplète et anciennes clôtures sans bilan figé', async (t) => {
  const f = fixture(t);
  const old = f.connect();
  for (const migration of MIGRATIONS.slice(0, 4)) await old.execAsync(migration);
  await old.execAsync('PRAGMA user_version=4');
  await old.runAsync('UPDATE app_metadata SET legacy_imported=1');
  await old.runAsync(`INSERT INTO incubation_waves(id,j0,species_id,days,added_at,destination,events,sync_state,position,initial_egg_count)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, oldLot.id, oldLot.key, oldLot.speciesId, JSON.stringify(oldLot.days), oldLot.addedAt, oldLot.destination,
  JSON.stringify(oldLot.events), oldLot.sync, 0, 100);
  await old.runAsync(`INSERT INTO wave_hatch_events(id,wave_id,occurred_at,minute,hatched_alive_count,hatched_dead_count,after_transfer,note,created_at,updated_at)
    VALUES ('m3-h',?,'2026-12-07',NULL,60,0,0,NULL,?,?)`, oldLot.id, then, then);
  await old.runAsync(`INSERT INTO wave_closures(id,wave_id,position,actual_end,closed_at,reopened_at,reopen_note,note,completeness,zero_confirmed,non_hatched_known)
    VALUES ('m3-close',?,0,'2026-12-10',?,NULL,NULL,NULL,'complete',0,1)`, oldLot.id, then);
  await old.runAsync(`INSERT INTO wave_closure_eggs(closure_id,category_key,quantity,note) VALUES ('m3-close','unknown',40,NULL)`);
  await old.closeAsync();
  await f.runtime()(async (store) => {
    await writeHistory(store, [...await readHistory(store), lotOn('inc', '2026-11-20'), lotOn('bio', '2026-11-20')]);
    await produce(store, 'inc', 60, '2026-12-08', '2026-12-10', null, { allowIncomplete: true });
    await produce(store, 'bio', 70, '2026-12-08', '2026-12-10', 30);
    const results = await resultsOf(store);
    const legacy = results.find((entry) => entry.waveId === oldLot.id);
    assert.deepEqual([legacy.status, legacy.source, legacy.production, legacy.counts.nonHatched, legacy.counts.hatched], ['closed', 'recomputed', 'complete', 40, 60]);
    assert.equal(results.find((entry) => entry.waveId === 'bio').source, 'snapshot');
    const { closed, quality, breakdown } = board(results);
    const rate = closed.rates.hatchingOnInitial;
    // Le bilan incomplet reste séparé : il ne contamine pas le taux définitif.
    assert.deepEqual([rate.definitive.numerator, rate.definitive.denominator, rate.partial.numerator, rate.partial.denominator, rate.partial.waves],
      [130, 200, 60, 100, 1]);
    assert.deepEqual(rate.reasons, { production_incomplete: 1 });
    // Bilans complets mais fécondation inconnue : pas de taux sur œufs fécondés.
    assert.deepEqual([closed.rates.hatchingOnFertile.definitive.waves, closed.rates.hatchingOnFertile.excluded], [0, 3]);
    assert.deepEqual([quality.noSnapshot, quality.biologyIncomplete, quality.productionIncomplete, quality.complete], [1, 2, 1, 0]);
    assert.deepEqual([breakdown.waves, breakdown.skipped, breakdown.initial, breakdown.alive, breakdown.nonHatched, breakdown.excluded],
      [2, 1, 200, 130, 70, 0]);
  });
});

test('M4 : contradiction historique sur une population classée, libellé observé, réouverture et clôture corrective', async (t) => {
  const f = fixture(t);
  const old = await m3Base(f);
  await old.runAsync(`INSERT INTO egg_discard_events(id,wave_id,stage_key,category_key,quantity,occurred_at,note,created_at,updated_at,legacy_timing,qualified_discard_count)
    VALUES ('m3-inf',?,'mirage1','unfertilized_confirmed',20,'2026-12-08',NULL,?,?,0,0)`, oldLot.id, then, then);
  await f.runtime()(async (store) => {
    let data = await store.hatching.load(oldLot.id);
    let result = indicatorsOf(data);
    // Population entièrement classée (80 fécondés + 20 non fécondés) mais date héritée contradictoire.
    assert.deepEqual([result.biology.undetermined, result.indicators.fertility.nature, result.indicators.fertility.reason], [0, 'partial', 'historical_timing']);
    const text = mirageRateText(result.indicators.fertility, 'mirage1', result.biology.undetermined);
    assert.match(text.label, /^Taux de fécondation observé · 80/);
    assert.match(text.hint, /date historique/);
    assert.equal(text.definitive, false);
    data = await store.hatching.change(oldLot.id, closeLot(data, 67), 'close-1', then);
    let view = board(await resultsOf(store));
    assert.deepEqual([view.quality.historical, view.closed.rates.fertility.definitive.waves, view.closed.rates.fertility.partial.value],
      [1, 0, 0.8]);
    assert.deepEqual(view.closed.rates.fertility.reasons, { historical_timing: 1 });
    assert.deepEqual(view.closed.rates.hatchingOnFertile.reasons, { historical_timing: 1 });
    assert.deepEqual([view.closed.rates.hatchingOnInitial.definitive.numerator, view.closed.rates.hatchingOnInitial.definitive.denominator], [10, 100]);
    // Rouverte : elle ne contribue plus aux statistiques définitives.
    await store.hatching.change(oldLot.id, { kind: 'reopen', reason: 'Dates à corriger' }, 'unused', later);
    view = board(await resultsOf(store));
    assert.deepEqual([view.closed.waves.length, view.open.waves.length, view.closed.counts.hatched.total], [0, 1, 0]);
    // Régularisation par la date réelle des éclosions (le relevé du 07/12 datait en fait du 10/12).
    await store.hatching.change(oldLot.id, freshHatch(10, '2026-12-10', { editId: 'm3-h' }), 'unused', later);
    data = await store.hatching.load(oldLot.id);
    result = indicatorsOf(data);
    assert.equal(mirageRateText(result.indicators.fertility, 'mirage1', result.biology.undetermined).label.startsWith('Taux de fécondation · 80'), true);
    await store.hatching.change(oldLot.id, closeLot(data, 67), 'close-2', later);
    view = board(await resultsOf(store));
    // Une seule contribution : la clôture corrective remplace la précédente.
    assert.deepEqual([view.closed.waves.length, view.closed.counts.hatched.total, view.quality.corrected, view.quality.historical], [1, 10, 1, 0]);
    assert.deepEqual([view.closed.rates.fertility.definitive.numerator, view.closed.rates.fertility.definitive.denominator], [80, 100]);
    assert.deepEqual([view.closed.rates.hatchingOnFertile.definitive.numerator, view.closed.rates.hatchingOnFertile.definitive.denominator], [10, 80]);
  });
});

test('M4 : correction de la fin réelle, déplacement de période sans double comptage', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [lotOn('move', '2026-11-01')]);
    await produce(store, 'move', 50, '2026-11-22', '2026-11-28', 50);
    const november = { from: '2026-11-01', to: '2026-11-30' };
    const december = periodRange('month', statsToday);
    const count = (view) => [view.closed.waves.length, view.open.waves.length];
    let results = await resultsOf(store);
    assert.deepEqual([count(board(results, november)), count(board(results, december))], [[1, 0], [0, 0]]);
    await store.hatching.change('move', { kind: 'reopen', reason: 'Fin erronée' }, 'unused', later);
    let data = await store.hatching.change('move', { kind: 'correctEnd', actualEnd: '2026-12-02', reason: 'Dernier œuf le 2' }, 'unused', later);
    results = await resultsOf(store);
    assert.deepEqual([count(board(results, november)), count(board(results, december))], [[0, 1], [0, 1]]);
    await store.hatching.change('move', closeLot(data, 50, { actualEnd: '2026-12-02' }), 'move-2', later);
    results = await resultsOf(store);
    assert.deepEqual([results[0].end, results[0].closureId, results[0].closures], ['2026-12-02', 'move-2', 2]);
    assert.deepEqual([count(board(results, november)), count(board(results, december))], [[0, 0], [1, 0]]);
    assert.deepEqual(board(results).closed.counts.hatched, { total: 50, waves: 1, unknown: 0 });
  });
});

test('M4 : statistiques relues après restauration, sans écriture des données opérationnelles', async (t) => {
  const f = fixture(t);
  const open = f.runtime();
  let expected;
  let file;
  await open(async (store) => {
    await writeHistory(store, [lotOn('r1', '2026-11-01'), lotOn('r2', '2026-11-20', 30)]);
    await produce(store, 'r1', 72, '2026-11-22', '2026-11-23', 28);
    await store.hatching.change('r2', freshHatch(5, '2026-12-10'), 'r2-h', then);
    expected = await resultsOf(store);
    file = deserializeBackup(serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3', later));
  });
  // Lecture seule : aucune requête d’écriture et base identique octet pour octet dans ses tables.
  const before = await dump(f);
  f.failRunWith((name, sql) => { if (name === DATABASE_NAME) assert.fail(`Écriture inattendue : ${sql}`); });
  const data = await open(readProductionData);
  f.failRunWith(() => {});
  assert.deepEqual(productionResults(data, statsToday), expected);
  assert.equal(await dump(f), before);
  await open(async (store) => {
    await writeHistory(store, []);
    assert.deepEqual(board(await resultsOf(store)).closed.waves, []);
    const current = await readSnapshot(store);
    await restoreConfirmedData(store, prepareRestore(file, current), current, async () => {});
    const restored = await resultsOf(store);
    assert.deepEqual(restored, expected);
    const view = board(restored);
    assert.deepEqual([view.closed.waves.length, view.open.waves.length, view.closed.counts.alive.total, view.open.counts.hatched.total], [1, 1, 72, 5]);
  });
});

// ---- M4UX : actions quotidiennes calculées depuis SQLite ------------------------------
const { dailyDashboard } = require('../src/lib/dailyActions');
const opsNow = '2026-12-16T09:00:00.000Z';
const opsToday = '2026-12-16';
const actionIds = (board) => [...board.attention, ...board.todayActions].map((action) => action.id).sort();

test('M4UX : une tâche disparaît seulement après l’enregistrement réel de l’opération', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [lotOn('t1', '2026-12-09', 30), lotOn('t2', '2026-11-25', 20)]);
    let board = dailyDashboard(await readProductionData(store), opsToday);
    assert.deepEqual(board.todayActions.map((action) => action.id), ['t2:hatch', 't1:mirage1']);
    // Rien n’est supposé fait : la mise en éclosoir et les mirages de t2 restent à vérifier.
    assert.deepEqual(board.attention.map((action) => action.id).sort(), ['t2:missing_mirage1', 't2:missing_mirage2', 't2:missing_transfer']);
    await store.tracking.change('t1', { kind: 'assessment', value: { stage: 'mirage1', qualifyingCount: 27, occurredAt: opsToday, note: null } }, 't1-m1', opsNow);
    board = dailyDashboard(await readProductionData(store), opsToday);
    assert.ok(!actionIds(board).includes('t1:mirage1'));
    assert.equal(board.byWave.get('t1').steps[0].status, 'recorded');
    // Un premier relevé d’éclosion ne termine pas l’éclosion : la surveillance reste.
    await store.hatching.change('t2', freshHatch(6, opsToday), 't2-h', opsNow);
    board = dailyDashboard(await readProductionData(store), opsToday);
    assert.ok(board.todayActions.some((action) => action.id === 't2:hatch'));
    // La clôture (bilan incomplet explicitement confirmé) retire toutes les tâches de t2.
    const current = await store.hatching.load('t2');
    await store.hatching.change('t2', closeLot(current, null, { allowIncomplete: true, actualEnd: opsToday }), 't2-c', opsNow);
    board = dailyDashboard(await readProductionData(store), opsToday);
    assert.deepEqual(actionIds(board).filter((id) => id.startsWith('t2')), []);
    assert.equal(board.byWave.get('t2').state, 'closed');
    assert.equal(board.open, 1);
  });
});

test('M4UX : restauration remplaçant les données, tâches recalculées et vagues disparues oubliées', async (t) => {
  const f = fixture(t);
  const open = f.runtime();
  let file;
  await open(async (store) => {
    await writeHistory(store, [lotOn('r1', '2026-12-09', 30)]);
    file = deserializeBackup(serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3', later));
    await writeHistory(store, [lotOn('n1', '2026-12-09', 12), lotOn('n2', '2026-12-09', 8)]);
    const before = dailyDashboard(await readProductionData(store), opsToday);
    assert.deepEqual(actionIds(before), ['n1:mirage1', 'n2:mirage1']);
    const current = await readSnapshot(store);
    await restoreConfirmedData(store, prepareRestore(file, current), current, async () => {});
    const after = dailyDashboard(await readProductionData(store), opsToday);
    assert.deepEqual(actionIds(after), ['r1:mirage1']);
    assert.deepEqual([...after.byWave.keys()], ['r1']);
    assert.equal(after.byWave.get('n1'), undefined);
  });
});

// ---- M4UXR : données partagées relues en une seule lecture ------------------------------
const { readDailyActions } = require('../src/lib/dailyActionsService');
const { filterWaves: filterForSearch, DEFAULT_FILTER: allWaves } = require('../src/lib/waveFilters');

test('M4UXR : quantité modifiée de 100 à 120, historique, recherche et tâches relus ensemble', async (t) => {
  const f = fixture(t);
  const texts = new Map();
  const find = (history, query) => filterForSearch(history, { ...allWaves, status: 'all', query }, undefined, texts).map((w) => w.id);
  await f.runtime()(async (store) => {
    await writeHistory(store, [lotOn('q1', '2026-12-09', 100)]);
    // Même lecture groupée que l’appli : historique partagé et tâches du jour.
    let loaded = await readDailyActions(store, opsToday);
    assert.equal(loaded.history[0].initialEggCount, 100);
    assert.deepEqual(find(loaded.history, '100'), ['q1']);
    await store.tracking.change('q1', { kind: 'quantity', count: 120 }, 'q1-qty', opsNow);
    loaded = await readDailyActions(store, opsToday);
    assert.equal(loaded.history[0].initialEggCount, 120);
    assert.deepEqual([find(loaded.history, '120'), find(loaded.history, '100')], [['q1'], []]);
    assert.deepEqual(loaded.board.todayActions.map((action) => action.id), ['q1:mirage1']);
    assert.equal(loaded.board.byWave.get('q1').state, 'incubating');
  });
});

test('M4UXR : restauration avec le même identifiant et d’autres données, recherche à jour', async (t) => {
  const f = fixture(t);
  const texts = new Map();
  const find = (history, query) => filterForSearch(history, { ...allWaves, status: 'all', query }, undefined, texts).map((w) => w.id);
  await f.runtime()(async (store) => {
    await writeHistory(store, [lotOn('same', '2026-12-09', 48)]);
    const file = deserializeBackup(serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3', later));
    // Données actuelles différentes sous le même identifiant (la quantité passe par le suivi).
    await writeHistory(store, [lotOn('same', '2026-11-02', 300, 'caille-japonaise')]);
    await store.tracking.change('same', { kind: 'quantity', count: 300 }, 'same-qty', opsNow);
    let loaded = await readDailyActions(store, opsToday);
    assert.deepEqual([find(loaded.history, '300'), find(loaded.history, 'caille'), find(loaded.history, '48')], [['same'], ['same'], []]);
    const current = await readSnapshot(store);
    await restoreConfirmedData(store, prepareRestore(file, current), current, async () => {});
    loaded = await readDailyActions(store, opsToday);
    assert.deepEqual([find(loaded.history, '48'), find(loaded.history, 'poule'), find(loaded.history, '300'), find(loaded.history, 'caille')], [['same'], ['same'], [], []]);
    assert.deepEqual(loaded.board.todayActions.map((action) => action.id), ['same:mirage1']);
  });
});

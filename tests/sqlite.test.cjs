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
    assert.equal((await query.getFirstAsync('PRAGMA user_version')).user_version, 2);
    assert.equal((await query.getFirstAsync('SELECT legacy_imported FROM app_metadata')).legacy_imported, 1);
    const tables = await query.getAllAsync("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name");
    assert.deepEqual(tables.map(({ name }) => name), ['app_metadata', 'app_settings', 'calendar_transfer_intents', 'egg_discard_events',
      'incubation_waves', 'recovery_checkpoint', 'wave_assessments', 'wave_observations']);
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

test('schéma 1 → 2 sur SQLite existant, rollback d’un DDL incomplet et reprise', async (t) => {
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
  assert.equal((await old.getFirstAsync('PRAGMA user_version')).user_version, 2);
  assert.equal((await old.getFirstAsync('SELECT initial_egg_count FROM incubation_waves')).initial_egg_count, null);
});

const mirage1 = (count, day = '2027-01-03') => ({
  kind: 'assessment', value: { stage: 'mirage1', occurredAt: day, qualifyingCount: count, note: 'Saisie après le jour prévu' },
});
const mirage2 = (count) => ({
  kind: 'assessment', value: { stage: 'mirage2', occurredAt: '2027-01-04', qualifyingCount: count, note: null },
});
const excluded = (stage, quantity, category = 'damaged', note = null) => ({
  kind: 'discard', value: { stage, category, quantity, occurredAt: '2026-12-25', note },
});
const observed = (occurredAt, content, stage = null) => ({ kind: 'observation', value: { occurredAt, content, stage } });
const then = '2027-01-05T07:25:00.000Z';
const later = '2027-01-05T09:00:00.000Z';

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
    assert.deepEqual(summarizeTracking(secondStarted).mirage1, { available: 100, qualifying: 80, excluded: 15, unclassified: 5 });
    assert.equal(summarizeTracking(secondStarted).mirage2.available, 85);
    const second = await save(excluded('mirage2', 8, 'embryonic_death'));
    assert.deepEqual(summarizeTracking(second).mirage2, { available: 85, qualifying: 75, excluded: 8, unclassified: 2 });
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
    assert.equal(last.discards.length, 7);
    assert.equal(summarizeTracking(last).remaining, 86);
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
  assert.equal(exported.dataModelVersion, 2);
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
    assert.equal(recovery.version, 2);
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

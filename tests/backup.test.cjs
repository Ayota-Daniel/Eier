const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const { after, beforeEach, test } = require('node:test');
const ts = require('typescript');

// Compile les modules métier TypeScript en mémoire, avec les ports natifs simulés.
const previousTsLoader = require.extensions['.ts'];
require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    fileName: filename,
  });
  module._compile(outputText, filename);
};

function memoryStore(snapshot = {}) {
  const entries = new Map(Object.entries(snapshot).filter(([, value]) => value !== null));
  return {
    entries,
    async getItem(key) { return entries.get(key) ?? null; },
    async setItem(key, value) { entries.set(key, value); },
    async removeItem(key) { entries.delete(key); },
  };
}

const appStore = memoryStore();
const picker = {};
const postCommit = { calls: 0, status: 'ok' };
const load = Module._load;
Module._load = function (request, parent, ...args) {
  if (request === '@react-native-async-storage/async-storage') return appStore;
  if (request === 'expo-file-system') return {
    Directory: { pickDirectoryAsync: () => picker.directory() },
    File: { pickFileAsync: () => picker.file() }, FileMode: { ReadOnly: 'read' },
  };
  if (request === './sync' && parent.filename.endsWith('/backupService.ts')) return {
    async rearmRemindersIn(_store, history) {
      postCommit.calls++;
      return { history, status: postCommit.status };
    },
  };
  return load.call(this, request, parent, ...args);
};

const {
  BACKUP_VERSION, MAX_BACKUP_BYTES, deserializeBackup, serializeBackup,
} = require('../src/lib/backupFormat');
const { fromBackupData, restoreConfirmedData, toBackupData } = require('../src/lib/backupData');
const { KEYS, createPersistence, readSnapshot, replaceSnapshot } = require('../src/lib/persistenceCore');
const { exportBackup, getBackupInfo, previewBackup, restoreBackup } = require('../src/lib/backupService');
const { reconcileReminders } = require('../src/lib/reminderPlan');
after(() => {
  require.extensions['.ts'] = previousTsLoader;
  Module._load = load;
});

const date = '2026-12-12T12:15:00.000Z';
const prefs = { appearance: 'dark', defaultReminderMinutes: 0, lastSpeciesId: 'caille-japonaise' };
const hen = {
  id: 'm0-poule-1', j0: { year: 2028, month: 2, day: 29 }, speciesId: 'poule',
  days: { mirage1: 7, mirage2: 14, eclosoir: 18, eclosion: 21 },
  reminderMinutes: 385, addedAt: date, exportedAt: date,
};
const quail = {
  ...hen, id: 'm0-caille-1', speciesId: 'caille-japonaise', reminderMinutes: 0,
  days: { mirage1: 6, mirage2: 11, eclosoir: 14, eclosion: 17 }, until: { mirage1: 7, eclosion: 18 },
};
const data = { waves: [hen, quail], preferences: prefs };
const source = serializeBackup(data, '1.4.3', date);
const backup = deserializeBackup(source);
const existing = fromBackupData({ waves: [quail], preferences: { ...prefs, appearance: 'light' } });
const proposed = fromBackupData(data);

function inputFile(contents) {
  const bytes = new TextEncoder().encode(contents);
  return { size: bytes.length, open: () => ({ readBytes: async (max) => bytes.slice(0, max), close() {} }) };
}

beforeEach(() => {
  appStore.entries.clear();
  postCommit.calls = 0;
  postCommit.status = 'ok';
  picker.file = async () => inputFile(source);
});

test('export vide, aller-retour et préservation exacte des champs métier', () => {
  const empty = toBackupData({ ...existing, [KEYS.history]: null, [KEYS.species]: null });
  assert.deepEqual(deserializeBackup(serializeBackup(empty, '1.4.3', date)).data, empty);
  assert.deepEqual(backup.data, data);
  assert.equal(backup.backupVersion, BACKUP_VERSION);
  assert.equal(backup.dataModelVersion, 1);
  assert.equal(backup.appVersion, '1.4.3');
  assert.equal(backup.createdAt, date);
  const example = fs.readFileSync(require.resolve('../docs/exemple-sauvegarde.eier.json'), 'utf8');
  assert.equal(deserializeBackup(example).data.waves.length, 2);
});

test('migrations du format et des vagues locales anciennes', () => {
  const v1 = JSON.parse(source);
  v1.backupVersion = 1;
  delete v1.data.waves[1].reminderMinutes;
  assert.deepEqual(deserializeBackup(JSON.stringify(v1)), backup);
  const raw = JSON.stringify([
    { j0: hen.j0, addedAt: date, method: 'ics' },
    { ...quail, key: '2028-02-29', days: undefined, until: undefined, reminderMinutes: undefined, reminderHour: 8, destination: 'local' },
  ]);
  const converted = toBackupData({ ...existing, [KEYS.history]: raw });
  const migratedHen = converted.waves.find((w) => w.id === date);
  const migratedQuail = converted.waves.find((w) => w.id === quail.id);
  assert.equal(migratedHen.speciesId, 'poule');
  assert.equal(migratedHen.exportedAt, date);
  assert.deepEqual(migratedQuail.days, quail.days);
  assert.equal(migratedQuail.reminderMinutes, 480);
});

test('rejet des fichiers corrompus, futurs, invalides, incohérents et volumineux', () => {
  const reject = (change, message) => {
    const parsed = JSON.parse(source);
    change(parsed);
    assert.throws(() => deserializeBackup(JSON.stringify(parsed)), message);
  };
  assert.throws(() => deserializeBackup('{'), /incomplet/);
  assert.throws(() => deserializeBackup('{}'), /pas une sauvegarde/);
  assert.throws(() => deserializeBackup(' '.repeat(MAX_BACKUP_BYTES + 1)), /512 Kio/);
  assert.throws(() => deserializeBackup('é'.repeat(MAX_BACKUP_BYTES / 2 + 1)), /512 Kio/);
  reject((b) => { b.backupVersion = 99; }, /incompatible/);
  reject((b) => { b.dataModelVersion = 99; }, /incompatible/);
  reject((b) => { delete b.data.waves[0].id; }, /identifiant/);
  reject((b) => { b.data.waves[1].id = hen.id; }, /en double/);
  reject((b) => { b.data.waves[0].j0.year = 2027; }, /jour J0/);
  reject((b) => { b.data.waves[0].reminderMinutes = 1440; }, /heure/);
  reject((b) => { b.data.waves[0].days.eclosion = 4; }, /ordre/);
  reject((b) => { b.data.waves[1].until.eclosion = 5; }, /fin de eclosion/);
  reject((b) => { b.data.waves[0].speciesId = 'inconnue'; }, /espèce/);
  reject((b) => { b.data.waves[0].notificationIds = ['ancien']; }, /vague/);
  reject((b) => { b.createdAt = '2026-02-31T12:15:00.000Z'; }, /date de création/);
});

test('export confirmé seulement après écriture et relecture, annulation et erreur sans date enregistrée', async () => {
  picker.directory = async () => { throw { code: 'ERR_A', message: 'Caused by: The file picker was cancelled by the user' }; };
  assert.equal(await exportBackup(), null);
  assert.equal((await getBackupInfo()).lastExport, null);
  let deleted = false;
  picker.directory = async () => ({ createFile: () => ({ ...inputFile('{}'), async write() {}, delete() { deleted = true; } }) });
  await assert.rejects(exportBackup(), /Impossible de vérifier le fichier/);
  assert.equal(deleted, true);
  assert.equal((await getBackupInfo()).lastExport, null);
  let stored;
  picker.directory = async () => ({ createFile: (name, type) => {
    assert.match(name, /\.json$/);
    assert.equal(type, 'application/json');
    return { async write(value) { stored = value; }, get size() { return inputFile(stored).size; }, open: () => inputFile(stored).open() };
  } });
  const result = await exportBackup();
  assert.equal((await getBackupInfo()).lastExport, result.date);
  assert.equal(result.recorded, true);
  assert.deepEqual(deserializeBackup(stored).data.waves, []);
});

test('lecture invalidante, aperçu et annulation laissent toutes les données intactes', async () => {
  const store = memoryStore(existing);
  const skip = await restoreConfirmedData(store, null, existing, () => assert.fail('Action externe après annulation'));
  assert.equal(skip, null);
  assert.deepEqual(await readSnapshot(store), existing);
  assert.equal(await store.getItem(KEYS.journal), null);
  picker.file = async () => { throw new Error('Caused by: File picking was cancelled by the user'); };
  assert.equal(await previewBackup(), null);
  picker.file = async () => ({ size: MAX_BACKUP_BYTES + 1, open: () => assert.fail('Fichier volumineux ouvert') });
  await assert.rejects(previewBackup(), /512 Kio/);
  picker.file = async () => ({ size: 0, open: () => ({ readBytes: async () => { throw new Error(); }, close() {} }) });
  await assert.rejects(previewBackup(), /Impossible de lire/);
  picker.file = async () => inputFile(source);
  assert.equal((await previewBackup()).backup.data.waves.length, 2);
  assert.equal(appStore.entries.size, 0);
  assert.equal(postCommit.calls, 0);
});

test('restauration répétée, réconciliation après commit et aucune liaison native réutilisée', async () => {
  const legacy = JSON.parse(existing[KEYS.history]);
  Object.assign(legacy[0], {
    destination: 'calendar', calendarId: 'natif', calendarAccount: 'prive@example.invalid',
    events: [{ stageKey: 'mirage1', eventId: '123' }], notificationIds: ['ancien'], sync: 'synced',
  });
  appStore.entries.set(KEYS.history, JSON.stringify(legacy));
  appStore.entries.set(KEYS.destination, '{"kind":"calendar","id":"natif"}');
  appStore.entries.set(KEYS.keepAlive, 'on');
  const old = await readSnapshot(appStore);
  assert.doesNotMatch(serializeBackup(toBackupData(old), '1.4.3', date), /natif|prive|ancien|\b123\b/);
  postCommit.status = 'failed';
  const active = await restoreBackup(await previewBackup());
  assert.equal(active.status, 'failed');
  assert.equal(postCommit.calls, 1);
  assert.ok(active.history.every((w) => w.destination === 'local' && w.events.length === 0 && w.sync === 'local' && w.notificationIds.length === 0));
  assert.deepEqual(await readSnapshot(appStore), proposed);
  assert.equal(await appStore.getItem(KEYS.keepAlive), 'on');
  assert.deepEqual(JSON.parse(await appStore.getItem(KEYS.journal)).before, old);
  await restoreBackup(await previewBackup());
  assert.deepEqual(await readSnapshot(appStore), proposed);
});

test('refuse un aperçu devenu inexact avant le remplacement', async () => {
  const store = memoryStore(existing);
  await assert.rejects(restoreConfirmedData(store, { backup, currentCount: 0 }, existing, () => assert.fail()), /nombre de vagues a changé/);
  assert.equal(await store.getItem(KEYS.journal), null);
});

test('erreur de lecture ou d’écriture et retour à l’état précédent', async () => {
  const store = memoryStore(existing);
  const write = store.setItem;
  store.getItem = async () => { throw new Error('inaccessible'); };
  await assert.rejects(createPersistence(store)(readSnapshot), /inaccessible/);
  assert.equal(store.entries.get(KEYS.history), existing[KEYS.history]);
  store.getItem = async (key) => store.entries.get(key) ?? null;
  store.setItem = async (key, value) => {
    if (key === KEYS.journal) throw new Error('disque plein');
    await write(key, value);
  };
  await assert.rejects(replaceSnapshot(store, existing, proposed), /n’a pas commencé/);
  assert.deepEqual(await readSnapshot(store), existing);
  store.setItem = async (key, value) => {
    if (key === KEYS.theme && value === 'dark') throw new Error('disque plein');
    await write(key, value);
  };
  await assert.rejects(restoreConfirmedData(store, { backup, currentCount: 1 }, existing, () => assert.fail()), /données précédentes ont été récupérées/);
  assert.deepEqual(await readSnapshot(store), existing);
});

test('interruption et redémarrage, protection contre les écritures concurrentes', async () => {
  const store = memoryStore(proposed);
  await store.setItem(KEYS.journal, JSON.stringify({ version: 1, state: 'pending', createdAt: date, before: existing }));
  const run = createPersistence(store);
  assert.deepEqual(await run(readSnapshot), existing);
  assert.equal(JSON.parse(await store.getItem(KEYS.journal)).state, 'rolledBack');
  let release;
  const pause = new Promise((resolve) => { release = resolve; });
  const restore = run(async (locked) => {
    await pause;
    await replaceSnapshot(locked, existing, proposed);
  });
  const background = run(async (locked) => {
    const current = await readSnapshot(locked);
    assert.deepEqual(current, proposed);
    await locked.setItem(KEYS.history, current[KEYS.history]);
  });
  release();
  await Promise.all([restore, background]);
  assert.deepEqual(await readSnapshot(store), proposed);
  assert.deepEqual(await createPersistence(store)(readSnapshot), proposed);
});

test('échec de rollback durable et récupération au prochain accès', async () => {
  const store = memoryStore(existing);
  const write = store.setItem;
  store.setItem = async (key, value) => {
    if (key === KEYS.theme) throw new Error('stockage indisponible');
    return write(key, value);
  };
  const run = createPersistence(store);
  await assert.rejects(run((locked) => replaceSnapshot(locked, existing, proposed)), /point de récupération est conservé/);
  await assert.rejects(run(readSnapshot), /point de récupération est conservé/);
  store.setItem = write;
  assert.deepEqual(await run(readSnapshot), existing);
});

test('rappels futurs aux heures des vagues, suppression ciblée et tentative après refus ou échec', async () => {
  const history = JSON.parse(proposed[KEYS.history]);
  const scheduled = new Map([
    ['legacy', { data: { lot: '29/02/2028', stage: 'mirage1', species: 'poule' } }],
    ['tester', { data: {} }],
  ]);
  let granted = false;
  let fail = true;
  const port = {
    allowed: async () => granted,
    list: async () => [...scheduled].map(([identifier, content]) => ({ identifier, content })),
    cancel: async (id) => scheduled.delete(id),
    schedule: async (id, when) => {
      if (fail && id.endsWith(':mirage2')) throw new Error('Android');
      scheduled.set(id, { when });
      return id;
    },
  };
  const now = () => new Date(2028, 2, 7, 0).getTime();
  assert.equal((await reconcileReminders(history, port, now)).status, 'blocked');
  assert.deepEqual([...scheduled.keys()], ['tester']);
  granted = true;
  assert.equal((await reconcileReminders(history, port, now)).status, 'failed');
  fail = false;
  assert.equal((await reconcileReminders(history, port, now)).status, 'ok');
  assert.equal(scheduled.size, 8);
  assert.equal(scheduled.get('eier:wave:m0-poule-1:mirage1').when.getMinutes(), 25);
  assert.equal(scheduled.get('eier:wave:m0-caille-1:mirage2').when.getHours(), 0);
  assert.equal(scheduled.has('eier:wave:m0-caille-1:mirage1'), false);
  await reconcileReminders(history, port, now);
  assert.equal(scheduled.size, 8);
});

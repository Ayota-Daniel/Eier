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
  if (request === './persistence' && parent.filename.includes('/src/lib/')) {
    return { withStorage: legacyTestAccess };
  }
  if (request === 'react-native') return {};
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
const { createPersistence, KEYS, readSnapshot, replaceSnapshot } = require('../src/lib/persistenceCore');
const legacyTestAccess = createPersistence(appStore);
const { fromBackupData, prepareRestore, restoreConfirmedData, toBackupData } = require('../src/lib/backupData');
const { exportBackup, getBackupInfo, previewBackup, restoreBackup } = require('../src/lib/backupService');
const { reconcileReminders } = require('../src/lib/reminderPlan');
const { previewCalendarTransfer, transferRestoredWaves } = require('../src/lib/calendarTransfer');
const { createDialogController, DIALOG_VARIANTS } = require('../src/lib/dialog');
const { LIGHT, DARK } = require('../src/theme');
const { emptyTracking } = require('../src/lib/tracking');
const { emptyHatching } = require('../src/lib/hatching');
after(() => {
  require.extensions['.ts'] = previousTsLoader;
  Module._load = load;
});

const date = '2026-12-12T12:15:00.000Z';
const prefs = { appearance: 'dark', defaultReminderMinutes: 0, lastSpeciesId: 'caille-japonaise' };
const hen = {
  ...emptyTracking(),
  hatching: emptyHatching(),
  id: 'm0-poule-1', j0: { year: 2028, month: 2, day: 29 }, speciesId: 'poule',
  days: { mirage1: 7, mirage2: 14, eclosoir: 18, eclosion: 21 },
  reminderMinutes: 385, addedAt: date, exportedAt: date,
};
const quail = {
  ...hen, id: 'm0-caille-1', speciesId: 'caille-japonaise', reminderMinutes: 0,
  days: { mirage1: 6, mirage2: 11, eclosoir: 14, eclosion: 17 }, until: { mirage1: 7, eclosion: 18 },
};
const data = { waves: [hen, quail], preferences: prefs, stock: null }; // M5 : modèle 6, stock non initialisé
const source = serializeBackup(data, '1.4.3', date);
const backup = deserializeBackup(source);
const existing = fromBackupData({ waves: [quail], preferences: { ...prefs, appearance: 'light' }, stock: null }, null);
const proposed = fromBackupData(data, null);

function inputFile(contents) {
  const bytes = new TextEncoder().encode(contents);
  return { size: bytes.length, open: () => {
    let offset = 0;
    return { async readBytes(max) {
      const part = bytes.slice(offset, offset + max);
      offset += part.length;
      return part;
    }, close() {} };
  } };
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
  assert.equal(backup.dataModelVersion, 7); // M5R : modèle 7
  assert.equal(backup.appVersion, '1.4.3');
  assert.equal(backup.createdAt, date);
  const example = fs.readFileSync(require.resolve('../docs/exemple-sauvegarde.eier.json'), 'utf8');
  assert.equal(deserializeBackup(example).data.waves.length, 2);
});

test('migrations du format et des vagues locales anciennes', () => {
  const v1 = JSON.parse(source);
  v1.backupVersion = 1;
  v1.dataModelVersion = 1;
  delete v1.data.stock; // fichier antérieur à M5
  v1.data.waves = v1.data.waves.map(({ initialEggCount, assessments, discards, observations, hatching, ...legacy }) => legacy);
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
  assert.throws(() => deserializeBackup(' '.repeat(MAX_BACKUP_BYTES + 1)), /4 Mio/);
  assert.throws(() => deserializeBackup('é'.repeat(MAX_BACKUP_BYTES / 2 + 1)), /4 Mio/);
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
  await assert.rejects(previewBackup(), /4 Mio/);
  picker.file = async () => ({ ...inputFile(' '.repeat(MAX_BACKUP_BYTES + 1)), size: 0 });
  await assert.rejects(previewBackup(), /4 Mio/);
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
  const updated = { ...proposed, [KEYS.destination]: old[KEYS.destination] };
  assert.deepEqual(await readSnapshot(appStore), updated);
  assert.equal(await appStore.getItem(KEYS.keepAlive), 'on');
  assert.deepEqual(JSON.parse(await appStore.getItem(KEYS.journal)).before, old);
  const checkpoint = await appStore.getItem(KEYS.journal);
  assert.equal((await restoreBackup(await previewBackup())).changed, false);
  assert.deepEqual(await readSnapshot(appStore), updated);
  assert.equal(await appStore.getItem(KEYS.journal), checkpoint);
  assert.equal(postCommit.calls, 1);
});

test('un aperçu expire si une vague change sans variation du nombre de vagues', async () => {
  const store = memoryStore(existing);
  const preview = prepareRestore(backup, existing);
  const raw = JSON.parse(existing[KEYS.history]);
  raw[0].reminderMinutes = 180;
  await store.setItem(KEYS.history, JSON.stringify(raw));
  await assert.rejects(restoreConfirmedData(store, preview, await readSnapshot(store), () => assert.fail()), /nouvel aperçu/);
  assert.equal(await store.getItem(KEYS.journal), null);
  assert.equal(JSON.parse(await store.getItem(KEYS.history))[0].reminderMinutes, 180);
});

test('la révision détecte une préférence portable modifiée mais ignore les métadonnées locales', async () => {
  const store = memoryStore(existing);
  const preview = prepareRestore(backup, existing);
  await store.setItem(KEYS.theme, 'dark');
  await assert.rejects(restoreConfirmedData(store, preview, await readSnapshot(store), () => assert.fail()), /nouvel aperçu/);
  await store.setItem(KEYS.theme, 'light');
  const [wave] = JSON.parse(existing[KEYS.history]);
  const remoteMetadata = { ...wave, sync: 'pending', calendarId: 'native', notificationIds: ['new'], calendarReminderMinutes: 122 };
  await store.setItem(KEYS.history, JSON.stringify([remoteMetadata]));
  const current = await readSnapshot(store);
  assert.equal((await restoreConfirmedData(store, preview, current, async () => 'ok')).result, 'ok');
  assert.deepEqual(JSON.parse(await store.getItem(KEYS.journal)).before, current);
});

test('un import identique conserve le point de récupération et les liaisons existantes', async () => {
  const store = memoryStore(proposed);
  const [a, b] = JSON.parse(proposed[KEYS.history]);
  a.destination = 'calendar';
  a.events = [{ stageKey: 'mirage1', eventId: 'identifiant-natif' }];
  a.j0 = { day: a.j0.day, month: a.j0.month, year: a.j0.year };
  await store.setItem(KEYS.history, JSON.stringify([b, a]));
  const before = await readSnapshot(store);
  const checkpoint = '{"version":1,"state":"committed"}';
  await store.setItem(KEYS.journal, checkpoint);
  const preview = prepareRestore(backup, before);
  assert.equal(preview.identical, true);
  const result = await restoreConfirmedData(store, preview, before, () => assert.fail('Réarmement non nécessaire'));
  assert.equal(result.changed, false);
  assert.deepEqual(await readSnapshot(store), before);
  assert.equal(await store.getItem(KEYS.journal), checkpoint);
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
  await assert.rejects(restoreConfirmedData(store, prepareRestore(backup, existing), existing, () => assert.fail()), /données précédentes ont été récupérées/);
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

const today = { year: 2028, month: 3, day: 7 };
const destination = JSON.stringify({ kind: 'calendar', id: '1', title: 'Incubations', account: 'test' });

function calendarPort(accountType = 'LOCAL') {
  const state = { allowed: true, options: [{ id: '1', title: 'Incubations', account: 'test', accountType }], createCalls: [], events: new Map(), requests: [] };
  const port = {
    allowed: async () => state.allowed,
    calendars: async () => state.options,
    find: async (_, _day, marker) => state.events.get(marker)?.id ?? null,
    create: async (target, wave, key, marker) => {
      const id = `event-${state.events.size + 1}`;
      state.createCalls.push({ target, wave: wave.id, key });
      state.events.set(marker, { id });
      return id;
    },
    verify: async (id, _, minutes) => {
      const event = [...state.events.values()].find((item) => item.id === id);
      assert.ok(event);
      event.minutes = minutes;
    },
    requestSync: async (id) => { state.requests.push(id); return accountType; },
  };
  return { port, state };
}

const transferStore = () => memoryStore({ ...proposed, [KEYS.destination]: destination });

test('calendrier non choisi, révoqué ou indisponible avant ou après confirmation', async () => {
  const { port, state } = calendarPort();
  const store = memoryStore(proposed);
  assert.equal((await previewCalendarTransfer(store, port, today)).state, 'unselected');
  await store.setItem(KEYS.destination, destination);
  const allowed = await previewCalendarTransfer(store, port, today);
  state.allowed = false;
  assert.equal((await previewCalendarTransfer(store, port, today)).state, 'permission');
  await assert.rejects(transferRestoredWaves(store, port, allowed, today), /droits/);
  state.allowed = true;
  state.options = [];
  assert.equal((await previewCalendarTransfer(store, port, today)).state, 'unavailable');
  await assert.rejects(transferRestoredWaves(store, port, allowed, today), /droits/);
  assert.equal(state.createCalls.length, 0);
});

test('annulation, transfert confirmé et répétition avec calendrier local, heures historiques et étapes du jour', async () => {
  const { port, state } = calendarPort();
  const store = transferStore();
  state.events.set('ancien événement indépendant', { id: 'separate' });
  const preview = await previewCalendarTransfer(store, port, today);
  assert.equal(preview.events, 7);
  assert.equal(preview.waves, 2);
  assert.equal(await transferRestoredWaves(store, port, null, today), null);
  const result = await transferRestoredWaves(store, port, preview, today);
  assert.equal(result.completed, 2);
  assert.equal(result.created, 7);
  assert.equal(result.pending, 0);
  assert.ok(result.history.every((w) => w.sync === 'device'));
  assert.equal(state.events.get('ancien événement indépendant').id, 'separate');
  assert.equal(state.events.get(`Référence Eier : ${hen.id}/mirage1`).minutes, 385);
  assert.equal(state.events.get(`Référence Eier : ${quail.id}/mirage2`).minutes, 0);
  assert.equal(state.events.has(`Référence Eier : ${quail.id}/mirage1`), false);
  assert.equal((await previewCalendarTransfer(store, port, today)).state, 'empty');
  await assert.rejects(transferRestoredWaves(store, port, preview, today), /nouvel aperçu/);
  assert.equal(state.createCalls.length, 7);
});

test('échec partiel après effet natif et reprise vérifiée sans recréation, puis suivi Google habituel', async () => {
  const { port, state } = calendarPort('com.google');
  const store = transferStore();
  const run = () => createPersistence(store)(async (locked) => transferRestoredWaves(locked, port, await previewCalendarTransfer(locked, port, today), today));
  const create = port.create;
  port.create = async (target, wave, stage, marker) => {
    const id = await create(target, wave, stage, marker);
    if (wave.id === quail.id && stage === 'mirage2') throw new Error('Retour Android interrompu');
    return id;
  };
  const partial = await run();
  assert.equal(partial.failed, 1);
  assert.equal(partial.completed, 1);
  assert.equal(partial.pending, 1);
  const result = await run();
  assert.equal(result.recovered, 1);
  assert.equal(result.completed, 1);
  assert.equal(result.pending, 1);
  assert.ok(result.history.every((w) => w.sync === 'pending'));
  assert.equal(state.createCalls.length, 7);
  assert.equal(state.events.size, 7);
  assert.deepEqual(state.requests, ['1', '1']);
});

test('un événement incertain ne peut être recréé que sur vérification et confirmation manuelle', async () => {
  const { port, state } = calendarPort();
  const store = transferStore();
  const preview = () => previewCalendarTransfer(store, port, today);
  const create = port.create;
  port.create = async (target, wave, stage, marker) => {
    if (wave.id === quail.id && stage === 'mirage2') throw new Error('Création non confirmée');
    return create(target, wave, stage, marker);
  };
  assert.equal((await transferRestoredWaves(store, port, await preview(), today)).failed, 1);
  port.create = create;
  const partial = await transferRestoredWaves(store, port, await preview(), today);
  assert.equal(partial.uncertain.length, 1);
  assert.equal(partial.uncertain[0].allowRetry, true);
  assert.equal(state.createCalls.some((call) => call.wave === quail.id && call.key === 'mirage2'), false);
  const retry = await transferRestoredWaves(store, port, await preview(), today, new Set([partial.uncertain[0].key]));
  assert.equal(retry.completed, 1);
  assert.equal(state.events.size, 7);
});

test('interruption d’écriture des identifiants : le marqueur durable empêche une deuxième insertion', async () => {
  const { port, state } = calendarPort();
  const store = transferStore();
  const original = store.setItem;
  store.setItem = async (key, value) => {
    if (key === KEYS.history && state.createCalls.length === 1) throw new Error('Disque indisponible');
    await original(key, value);
  };
  const run = () => createPersistence(store)(async (locked) => transferRestoredWaves(locked, port, await previewCalendarTransfer(locked, port, today), today));
  await assert.rejects(run(), /Disque/);
  store.setItem = original;
  assert.equal((await run()).recovered, 1);
  assert.equal(state.createCalls.length, 7);
});

test('dialogue : variantes contrastées dans les deux palettes, Retour et action destructive unique', async () => {
  assert.equal(new Set(Object.values(DIALOG_VARIANTS).map((variant) => variant.icon)).size, 6);
  for (const variant of Object.values(DIALOG_VARIANTS)) {
    for (const palette of [LIGHT, DARK]) assert.notEqual(palette[variant.ink], palette[variant.tint]);
    assert.notEqual(LIGHT[variant.tint], DARK[variant.tint]);
  }
  let visible;
  const controller = createDialogController((value) => { visible = value; });
  const options = { title: 'Confirmer', variant: 'destructive', actions: [{ key: 'delete', label: 'Supprimer', tone: 'destructive' }] };
  const cancel = controller.show(options);
  const firstId = visible.id;
  assert.equal(await controller.show(options), null);
  controller.close(firstId, null); // Retour Android et fond empruntent cette voie.
  assert.equal(await cancel, null);
  const confirm = controller.show(options);
  const secondId = visible.id;
  controller.close(firstId, 'delete');
  assert.equal(visible.id, secondId);
  controller.close(secondId, 'unknown');
  assert.equal(visible.id, secondId);
  controller.close(secondId, 'delete');
  controller.close(secondId, 'delete');
  assert.equal(await confirm, 'delete');
  assert.equal(visible, null);
});

test('la reprise incertaine survit à un nouvel import et reste attachée au calendrier essayé', async () => {
  const { port, state } = calendarPort();
  const store = transferStore();
  const create = port.create;
  port.create = async (target, wave, stage, marker) => {
    await create(target, wave, stage, marker);
    throw new Error('Résultat perdu');
  };
  const first = await transferRestoredWaves(store, port, await previewCalendarTransfer(store, port, today), today);
  assert.equal(first.failed, 2);
  const before = await readSnapshot(store);
  const restored = { ...data, preferences: { ...prefs, appearance: 'light' } };
  const replacement = deserializeBackup(serializeBackup(restored, '1.4.3', date));
  await restoreConfirmedData(store, prepareRestore(replacement, before), before, async () => 'ok');

  state.options.push({ id: '2', title: 'Second agenda', account: 'test', accountType: 'LOCAL' });
  await store.setItem(KEYS.destination, JSON.stringify({ kind: 'calendar', id: '2', account: 'test' }));
  assert.equal((await previewCalendarTransfer(store, port, today)).conflicts, 2);
  await store.setItem(KEYS.destination, destination);
  port.create = create;
  const result = await transferRestoredWaves(store, port, await previewCalendarTransfer(store, port, today), today);
  assert.equal(result.recovered, 2);
  assert.equal(state.createCalls.length, 7);
});

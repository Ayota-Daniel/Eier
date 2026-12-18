// M5 : stock de poussins sur de vrais fichiers SQLite (schéma 7, modèle de sauvegarde 6).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { after, test } = require('node:test');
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
const { KEYS, readRecoveryPoint, readSnapshot } = require('../src/lib/persistenceCore');
const { readHistory, writeHistory } = require('../src/lib/storage');
const { prepareRestore, restoreConfirmedData, toBackupData, fromBackupData, portableRevision } = require('../src/lib/backupData');
const { deserializeBackup, serializeBackup } = require('../src/lib/backupFormat');
const { MIGRATIONS } = require('../src/lib/sqlite/schema');
const { closureRevision } = require('../src/lib/hatching');
const { productionResults, readProductionData } = require('../src/lib/analytics');
const { lotTotals, negativeDay, stockToPortable } = require('../src/lib/stock');
after(() => {
  require.extensions['.ts'] = previousTsLoader;
  Module._load = load;
});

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
async function rows(store) {
  const stock = await store.stock.read();
  return { ...stock, byType: stock.movements.map((m) => `${m.type}:${m.direction * m.quantity}`) };
}
async function balances(store) {
  const { lots } = await store.stock.overview();
  return Object.fromEntries(lots.map((lot) => [lot.waveId ?? lot.origin, lot.balance]));
}
async function aliveOf(store, id) {
  return productionResults(await readProductionData(store), '2026-12-13').find((result) => result.waveId === id).counts.alive;
}
const stable = (value) => JSON.parse(JSON.stringify(value));
const lotOf = async (store, id) => (await store.stock.waveStock(id)).lot;
const sale = (lotId, quantity, effectiveDate = '2026-12-12', type = 'sale', note = null) => ({ type, lotId, quantity, effectiveDate, note });

test('M5-1/2 : migration 6 → 7 depuis M4UXR, interrompue puis reprise, sans aucun stock automatique', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [waveOn('old'), waveOn('open', '2026-11-25')]);
    await reference(store, 'old');
  });
  // Ramène la base au schéma 6 de M4UXR.
  const sql = f.connect();
  for (const name of ['stock_notices', 'stock_inventory_voids', 'stock_production_links', 'stock_movements', 'stock_inventories', 'stock_lots']) await sql.execAsync(`DROP TABLE ${name}`); // M5R : tables du schéma 8 retirées aussi
  for (const column of ['stock_activated_at', 'stock_activation_day', 'stock_replacing']) await sql.execAsync(`ALTER TABLE app_metadata DROP COLUMN ${column}`);
  await sql.execAsync('PRAGMA user_version = 6');
  const dump = async () => JSON.stringify(await Promise.all(['incubation_waves', 'wave_closures', 'wave_hatch_events', 'wave_hatch_mortalities', 'app_settings']
    .map((table) => sql.getAllAsync(`SELECT * FROM ${table} ORDER BY rowid`))));
  const before = await dump();
  // Interruption : un objet en conflit fait échouer la migration au milieu de son DDL.
  await sql.execAsync('CREATE TABLE stock_movements (x INTEGER)');
  await assert.rejects(f.runtime()(readHistory), /Impossible d’ouvrir/);
  assert.equal((await sql.getFirstAsync('PRAGMA user_version')).user_version, 6);
  assert.equal((await sql.getAllAsync("SELECT name FROM pragma_table_info('app_metadata') WHERE name LIKE 'stock%'")).length, 0);
  assert.equal(await dump(), before);
  await sql.execAsync('DROP TABLE stock_movements');
  await f.runtime()(async (store) => {
    assert.equal((await readHistory(store)).length, 2);
    assert.equal(await dump(), before, 'les vagues, clôtures et réglages restent identiques');
    const stock = await store.stock.read();
    assert.deepEqual([stock.meta, stock.lots.length, stock.movements.length, stock.links.length], [null, 0, 0, 0]);
    assert.equal((await readSnapshot(store)).stock, undefined);
    // Une clôture avant l’initialisation n’entre pas dans le stock.
    await store.hatching.change('open', hatch(5, '2026-12-12'), 'oh', then);
    await store.hatching.change('open', close(await store.hatching.load('open'), 95, { actualEnd: '2026-12-12' }), 'oc', then);
    assert.equal((await store.stock.read()).movements.length, 0);
  });
  assert.equal((await sql.getFirstAsync('PRAGMA user_version')).user_version, MIGRATIONS.length);
});

test('M5-3 : initialisation positive par espèce et par lot, et stock initial nul confirmé', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [waveOn('closed'), waveOn('caille', '2026-11-20', 'caille-japonaise'), waveOn('fresh', '2026-11-28')]);
    await reference(store, 'closed');
    await assert.rejects(store.stock.initialize([], false, ACTIVATION), /confirmez explicitement/);
    await assert.rejects(store.stock.initialize([{ speciesId: 'poule', quantity: 12, hatchDate: null, label: null, note: null, waveId: 'caille' }], false, ACTIVATION), /même espèce/);
    await assert.rejects(store.stock.initialize([{ speciesId: 'poule', quantity: 1.5, hatchDate: null, label: null, note: null, waveId: null }], false, ACTIVATION), /entier/);
    await store.stock.initialize([
      { speciesId: 'poule', quantity: 40, hatchDate: '2026-11-15', label: 'Parquet A', note: null, waveId: 'closed' },
      { speciesId: 'poule', quantity: 40, hatchDate: '2026-11-15', label: null, note: null, waveId: null },
      { speciesId: 'caille-japonaise', quantity: 7, hatchDate: null, label: null, note: 'Provenance inconnue', waveId: null },
    ], false, ACTIVATION);
    const stock = await store.stock.read();
    assert.equal(stock.meta.activationDay, '2026-12-01');
    assert.deepEqual(stock.movements.map((m) => [m.type, m.quantity, m.effectiveDate]), [['opening', 40, '2026-12-01'], ['opening', 40, '2026-12-01'], ['opening', 7, '2026-12-01']]);
    assert.notEqual(stock.lots[0].id, stock.lots[1].id, 'deux lots identiques en apparence restent distincts');
    assert.deepEqual(stock.links.map((l) => [l.waveId, l.state]), [['closed', 'opening']]);
    await assert.rejects(store.stock.initialize([], true, NOW), /déjà initialisé/);
    // Rouverte puis clôturée, la vague déjà comptée dans l’inventaire initial ne crée pas de seconde entrée.
    await reopen(store, 'closed');
    await store.hatching.change('closed', close(await store.hatching.load('closed'), 28), 'closed-c2', later);
    assert.equal((await store.stock.read()).movements.length, 3);
  });
  const zero = fixture(t);
  await zero.runtime()(async (store) => {
    await assert.rejects(store.stock.initialize([{ speciesId: 'poule', quantity: 3, hatchDate: null, label: null, note: null, waveId: null }], true, ACTIVATION), /nul/);
    await store.stock.initialize([], true, ACTIVATION);
    const { meta, lots, alerts } = await store.stock.overview();
    assert.deepEqual([meta.activationDay, lots.length, alerts.length], ['2026-12-01', 0, 0]);
  });
});

test('M5-4/9/11/26/28 : scénario de référence 100 / 72 / 70 vivants / 5 décès / 20 vendus / 10 entrants', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([], true, ACTIVATION);
    await reference(store);
    const lot = await lotOf(store, 'ref');
    assert.deepEqual([lot.origin, lot.speciesId, lot.originDate, lot.hatchDate], ['incubation', 'poule', '2026-12-10', '2026-12-07']);
    assert.deepEqual((await rows(store)).byType, ['production:70']);
    const production = await aliveOf(store, 'ref');
    await store.stock.recordExit(sale(lot.id, 5, '2026-12-11', 'mortality'), NOW);
    await store.stock.recordExit(sale(lot.id, 20), NOW);
    await store.stock.recordEntry({ type: 'purchase', speciesId: 'poule', quantity: 10, effectiveDate: '2026-12-12', hatchDate: null, label: 'Couvoir voisin', note: null }, NOW);
    assert.deepEqual(await balances(store), { ref: 45, purchase: 10 });
    const { lots } = await store.stock.overview();
    assert.equal(lots.reduce((sum, item) => sum + item.balance, 0), 55);
    // La production historique reste 70 : elle ne se recalcule jamais à partir du stock.
    assert.deepEqual([production, await aliveOf(store, 'ref')], [70, 70]);
    const detail = await store.stock.lot(lot.id);
    assert.deepEqual([detail.totals.entries, detail.totals.exits, detail.totals.mortality, detail.totals.sold, detail.totals.balance], [70, 25, 5, 20, 45]);
    // Statistiques du stock : flux de période, solde à la fin de la période et solde actuel distincts.
    const { byType, balances: bySpecies } = await store.stock.flows({ from: '2026-12-11', to: '2026-12-11' });
    assert.deepEqual(byType.map((row) => [row.type, row.quantity]), [['mortality', 5]]);
    assert.deepEqual(bySpecies.map((row) => [row.speciesId, row.current, row.atEnd, row.atStart]), [['poule', 55, 65, 70]]);
    // Même lot et même solde vus depuis la vague.
    assert.deepEqual([(await store.stock.waveStock('ref')).balance, (await store.stock.waveStock('ref')).link.quantity], [45, 70]);
  });
});

test('M5-5/6/20 : vivants inconnus en attente, zéro connu sans mouvement, quantité devenue inconnue', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([], true, ACTIVATION);
    await writeHistory(store, [waveOn('unknown'), waveOn('zero'), waveOn('ref')]);
    await store.hatching.change('unknown', close(await store.hatching.load('unknown'), null, { allowIncomplete: true }), 'u-c', then);
    await store.hatching.change('zero', close(await store.hatching.load('zero'), 100, { zero: true }), 'z-c', then);
    let stock = await store.stock.read();
    assert.equal(stock.movements.length, 0, 'aucune quantité inventée, aucun mouvement positif fictif');
    assert.deepEqual(stock.links.map((l) => [l.waveId, l.state, l.lotId, l.quantity]), [['unknown', 'pending', null, 0], ['zero', 'integrated', null, 0]]);
    assert.deepEqual((await store.stock.alerts()).map((a) => [a.kind, a.waveId]), [['pending', 'unknown']]);
    // Bilan corrigé dont la quantité devient inconnue : les mouvements restent, rapprochement signalé.
    await reference(store);
    const lot = await lotOf(store, 'ref');
    await store.stock.recordExit(sale(lot.id, 10), NOW);
    await reopen(store, 'ref');
    const data = await store.hatching.load('ref');
    for (const event of data.cycle.mortalities) await store.hatching.change('ref', { kind: 'deleteMortality', id: event.id }, 'x', later);
    for (const event of data.cycle.events) await store.hatching.change('ref', { kind: 'deleteHatch', id: event.id }, 'x', later);
    await store.hatching.change('ref', close(await store.hatching.load('ref'), null, { allowIncomplete: true }), 'ref-c2', later);
    stock = await store.stock.read();
    assert.deepEqual(stock.movements.map((m) => m.type), ['production', 'sale']);
    assert.deepEqual(stable(stock.links.find((l) => l.waveId === 'ref')), { waveId: 'ref', lotId: lot.id, state: 'pending', closureId: 'ref-c2', quantity: 70, updatedAt: later });
    assert.equal((await balances(store)).ref, 60);
  });
});

test('M5-7/8 : intégration idempotente (répétition, redémarrage, restauration) et vagues identiques distinctes', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([], true, ACTIVATION);
    await writeHistory(store, [waveOn('a'), waveOn('b')]);
    await reference(store, 'a');
    await reference(store, 'b');
    await assert.rejects(store.hatching.change('a', close(await store.hatching.load('a'), 28), 'a-c', then), /Rouvrez/);
    // Un second passage du rapprochement sur la même clôture n’ajoute rien.
    const { cycle } = await store.hatching.load('a');
    await store.stock.onHatchChange('a', { kind: 'close' }, cycle, then);
    const stock = await store.stock.read();
    assert.deepEqual(stock.movements.map((m) => [m.lotId === stock.lots[0].id ? 'A' : 'B', m.quantity]), [['A', 70], ['B', 70]]);
    assert.notEqual(stock.lots[0].id, stock.lots[1].id);
  });
  await f.runtime()(async (store) => {
    assert.equal((await store.stock.read()).movements.length, 2, 'redémarrage sans doublon');
    const file = deserializeBackup(serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3'));
    assert.equal(prepareRestore(file, await readSnapshot(store)).identical, true);
    await store.stock.recordExit(sale((await store.stock.read()).lots[0].id, 3), NOW);
    const before = await readSnapshot(store);
    await restoreConfirmedData(store, prepareRestore(file, before), before, async () => {});
    assert.equal((await store.stock.read()).movements.length, 2, 'restauration sans doublon');
  });
});

test('M5-9/13/14 : entrées et sorties manuelles, refus du négatif et des saisies rétroactives incohérentes', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await assert.rejects(store.stock.recordEntry({ type: 'purchase', speciesId: 'poule', quantity: 3, effectiveDate: '2026-12-05', hatchDate: null, label: null, note: null }, NOW), /Initialisez/);
    await store.stock.initialize([], true, ACTIVATION);
    const entry = (quantity, effectiveDate, type = 'purchase', note = null) =>
      store.stock.recordEntry({ type, speciesId: 'poule', quantity, effectiveDate, hatchDate: null, label: null, note }, NOW);
    await assert.rejects(entry(3, '2026-11-30'), /précéder/);
    await assert.rejects(entry(3, '2026-12-14'), /futur/);
    await assert.rejects(entry(0, '2026-12-05'), /entier/);
    await assert.rejects(entry(-4, '2026-12-05'), /entier/);
    await assert.rejects(entry('8', '2026-12-05'), /entier/);
    await assert.rejects(entry(2_000_000, '2026-12-05'), /entier/);
    await assert.rejects(entry(3, '2026-12-05', 'other_in'), /motif/);
    const lotId = await entry(10, '2026-12-05');
    await assert.rejects(store.stock.recordExit(sale(lotId, 11), NOW), /négatif le 12\/12\/2026 \(-1\)/);
    await assert.rejects(store.stock.recordExit(sale(lotId, 1, '2026-12-04'), NOW), /précéder/);
    await assert.rejects(store.stock.recordExit(sale(lotId, 2, '2026-12-12', 'other_out'), NOW), /motif/);
    await store.stock.recordExit(sale(lotId, 8), NOW);
    // Une sortie rétroactive dans les limites du jour mais incompatible avec les sorties suivantes.
    await assert.rejects(store.stock.recordExit(sale(lotId, 5, '2026-12-06', 'donation_out'), NOW), /négatif le 12\/12\/2026 \(-3\)/);
    await store.stock.recordExit(sale(lotId, 2, '2026-12-06', 'donation_out'), NOW);
    // Même jour : seul le solde de fin de journée compte, l’heure n’est pas inventée.
    const other = await entry(1, '2026-12-13');
    await store.stock.recordExit(sale(other, 1, '2026-12-13'), NOW);
    assert.deepEqual(await balances(store), { purchase: 0 });
    const stock = await store.stock.read();
    assert.deepEqual(stock.movements.map((m) => [m.seq, m.type, m.effectiveDate]), [
      [1, 'purchase', '2026-12-05'], [2, 'sale', '2026-12-12'], [3, 'donation_out', '2026-12-06'], [4, 'purchase', '2026-12-13'], [5, 'sale', '2026-12-13']]);
    const page = await store.stock.journal({ before: null, limit: 2 });
    const next = await store.stock.journal({ before: page.at(-1), limit: 10 });
    assert.deepEqual([...page, ...next].map((m) => m.seq), [5, 4, 2, 3, 1], 'ordre déterministe : date effective puis ordre d’enregistrement');
    // Les contraintes SQLite refusent aussi une écriture directe incohérente.
    const sql = f.connect();
    await assert.rejects(sql.runAsync(`INSERT INTO stock_movements(id,seq,lot_id,type,direction,quantity,effective_date,recorded_at) VALUES ('x',99,'nope','sale',-1,1,'2026-12-12','${then}')`), /FOREIGN KEY/);
    await assert.rejects(sql.runAsync(`INSERT INTO stock_movements(id,seq,lot_id,type,direction,quantity,effective_date,recorded_at) VALUES ('x',99,?,'sale',1,1,'2026-12-12','${then}')`, lotId), /CHECK/);
    await assert.rejects(sql.runAsync(`INSERT INTO stock_movements(id,seq,lot_id,type,direction,quantity,effective_date,recorded_at) VALUES ('x',99,?,'sale',-1,2.5,'2026-12-12','${then}')`, lotId), /CHECK/);
  });
});

test('M5-10/11/12 : mortalité avant clôture, après clôture, et aucun décès compté deux fois', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([], true, ACTIVATION);
    await reference(store);
    const lot = await lotOf(store, 'ref');
    // Les 2 décès avant clôture sont déjà déduits : 72 éclos, 70 intégrés.
    assert.deepEqual((await rows(store)).byType, ['production:70']);
    // Décès après la clôture, le jour même de la fin réelle.
    await store.stock.recordExit(sale(lot.id, 3, '2026-12-10', 'mortality'), NOW);
    assert.equal(await aliveOf(store, 'ref'), 70, 'la mortalité après clôture ne réécrit pas la production');
    await reopen(store, 'ref');
    // Le même décès ne peut pas être rattaché aussi à l’incubation.
    await assert.rejects(store.hatching.change('ref', death(3, '2026-12-10'), 'dup', later), /compté deux fois/);
    await assert.rejects(store.hatching.change('ref', death(3, '2026-12-11'), 'dup', later), /postérieurs à la fin réelle/);
    const stock = await store.stock.read();
    assert.deepEqual(stock.movements.filter((m) => m.type === 'mortality').map((m) => [m.quantity, m.waveId]), [[3, 'ref']]);
    // Un décès réellement antérieur à la fin de l’incubation reste rattaché à la vague.
    await store.hatching.change('ref', death(1, '2026-12-09'), 'pre', later);
    await store.hatching.change('ref', close(await store.hatching.load('ref'), 28), 'ref-c2', later);
    assert.deepEqual((await rows(store)).byType, ['production:70', 'mortality:-3', 'production_adjust:-1']);
    assert.equal((await balances(store)).ref, 66);
    // Si le décès avait été saisi au mauvais endroit, la correction du stock libère la date.
    await reopen(store, 'ref', 'Décès mal placé');
    const mortality = (await store.stock.read()).movements.find((m) => m.type === 'mortality');
    await store.stock.correct({ movementId: mortality.id, reason: 'Décès survenu avant la fin de l’incubation', replacement: null }, NOW);
    await store.hatching.change('ref', death(3, '2026-12-10'), 'moved', later);
    await store.hatching.change('ref', close(await store.hatching.load('ref'), 28), 'ref-c3', later);
    assert.deepEqual([await aliveOf(store, 'ref'), (await balances(store)).ref], [66, 66]);
  });
});

test('M5-15 : inventaire physique, écart motivé, historique et écart d’espèce non attribué', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([], true, ACTIVATION);
    await reference(store);
    const lot = await lotOf(store, 'ref');
    await store.stock.recordExit(sale(lot.id, 25), NOW);
    await assert.rejects(store.stock.recordInventory({ speciesId: 'poule', lotId: lot.id, countedOn: '2026-12-13', observed: 43, note: null, allocations: [] }, NOW), /motif/);
    const result = await store.stock.recordInventory({ speciesId: 'poule', lotId: lot.id, countedOn: '2026-12-13', observed: 43, note: 'Comptage du soir', allocations: [] }, NOW);
    assert.deepEqual([result.theoretical, result.gap], [45, -2]);
    let stock = await store.stock.read();
    assert.deepEqual(stable(stock.movements.at(-1)), { ...stable(stock.movements.at(-1)), type: 'adjust_out', direction: -1, quantity: 2, note: 'Comptage du soir', inventoryId: result.id });
    assert.deepEqual(stock.inventories.map((i) => [i.theoretical, i.observed]), [[45, 43]]);
    assert.equal((await balances(store)).ref, 43);
    // Inventaire sans écart : conservé, aucun mouvement.
    await store.stock.recordInventory({ speciesId: 'poule', lotId: lot.id, countedOn: '2026-12-13', observed: 43, note: null, allocations: [] }, NOW);
    assert.equal((await store.stock.read()).movements.length, stock.movements.length);
    // Écart sur l’espèce sans répartition connue : aucune attribution inventée.
    await store.stock.recordEntry({ type: 'purchase', speciesId: 'poule', quantity: 10, effectiveDate: '2026-12-12', hatchDate: null, label: null, note: null }, NOW);
    const species = await store.stock.recordInventory({ speciesId: 'poule', lotId: null, countedOn: '2026-12-13', observed: 50, note: 'Trois manquants', allocations: [] }, NOW);
    assert.equal(species.gap, -3);
    assert.deepEqual((await store.stock.alerts()).map((a) => [a.kind, a.remaining]), [['inventory', -3]]);
    const external = (await store.stock.read()).lots.find((l) => l.origin === 'purchase');
    await assert.rejects(store.stock.resolveInventory(species.id, [{ lotId: external.id, quantity: -2 }], NOW), /égale à l’écart/);
    await store.stock.resolveInventory(species.id, [{ lotId: external.id, quantity: -1 }, { lotId: lot.id, quantity: -2 }], NOW);
    assert.deepEqual(await store.stock.alerts(), []);
    stock = await store.stock.read();
    assert.deepEqual(await balances(store), { ref: 41, purchase: 9 });
    assert.equal(stock.inventories.length, 3);
    await assert.rejects(f.connect().runAsync('UPDATE stock_inventories SET observed = 45'), /ne peut pas être modifié/);
  });
});

test('M5-16 : correction historisée et atomique d’un mouvement validé', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([], true, ACTIVATION);
    await reference(store);
    const lot = await lotOf(store, 'ref');
    await store.stock.recordExit(sale(lot.id, 20), NOW);
    const sold = (await store.stock.read()).movements.at(-1);
    await assert.rejects(store.stock.correct({ movementId: sold.id, reason: '  ', replacement: null }, NOW), /motif/);
    await assert.rejects(store.stock.correct({ movementId: sold.id, reason: 'Erreur', replacement: { quantity: 90, effectiveDate: '2026-12-12' } }, NOW), /négatif/);
    assert.equal((await store.stock.read()).movements.length, 2, 'la correction refusée n’a rien écrit');
    await store.stock.correct({ movementId: sold.id, reason: 'Deux poussins rendus le jour même', replacement: { quantity: 18, effectiveDate: '2026-12-12' } }, NOW);
    const stock = await store.stock.read();
    assert.deepEqual(stock.movements.map((m) => [m.type, m.direction * m.quantity, m.correctsId === sold.id]), [
      ['production', 70, false], ['sale', -20, false], ['correction', 20, true], ['sale', -18, false]]);
    assert.deepEqual(lotTotals(stock.movements), { ...lotTotals(stock.movements), balance: 52, sold: 18, exits: 18 });
    await assert.rejects(store.stock.correct({ movementId: sold.id, reason: 'Encore', replacement: null }, NOW), /déjà été corrigé/);
    await assert.rejects(store.stock.correct({ movementId: stock.movements[0].id, reason: 'Non', replacement: null }, NOW), /depuis la vague/);
    const sql = f.connect();
    await assert.rejects(sql.runAsync('UPDATE stock_movements SET quantity = 1 WHERE id = ?', sold.id), /ne peut pas être modifié/);
    await assert.rejects(sql.runAsync('DELETE FROM stock_movements WHERE id = ?', sold.id), /ne peut pas être supprimé/);
    await assert.rejects(sql.runAsync('DELETE FROM stock_lots'), /ne peut pas être supprimé/);
  });
});

test('M5-17/18/19 : réouverture sans perte, corrections négative et positive, correction incompatible refusée', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([], true, ACTIVATION);
    await reference(store);
    const lot = await lotOf(store, 'ref');
    await store.stock.recordEntry({ type: 'purchase', speciesId: 'poule', quantity: 10, effectiveDate: '2026-12-11', hatchDate: null, label: null, note: null }, NOW);
    await store.stock.recordExit(sale(lot.id, 5, '2026-12-11', 'mortality'), NOW);
    await store.stock.recordExit(sale(lot.id, 20), NOW);
    await reopen(store, 'ref');
    const during = await store.stock.lot(lot.id);
    assert.deepEqual([during.totals.balance, during.wave.correcting, during.link.state], [45, true, 'integrated']);
    // 70 → 68 : un ajustement de −2, jamais une nouvelle entrée de 68.
    await store.hatching.change('ref', death(2, '2026-12-09'), 'more', later);
    await store.hatching.change('ref', close(await store.hatching.load('ref'), 28), 'ref-c2', later);
    assert.deepEqual((await rows(store)).byType.filter((r) => r.startsWith('production')), ['production:70', 'production_adjust:-2']);
    assert.deepEqual(await balances(store), { ref: 43, purchase: 10 });
    assert.equal((await store.stock.overview()).lots.reduce((sum, item) => sum + item.balance, 0), 53);
    assert.equal(await aliveOf(store, 'ref'), 68);
    // Correction positive : 68 → 71.
    await reopen(store, 'ref');
    let data = await store.hatching.change('ref', hatch(3, '2026-12-09'), 'late', later);
    await store.hatching.change('ref', close(data, 25), 'ref-c3', later);
    assert.equal((await balances(store)).ref, 46);
    assert.equal((await store.stock.waveStock('ref')).link.quantity, 71);
    // Correction incompatible avec les sorties déjà enregistrées : clôture refusée, rien d’écrit.
    await store.stock.recordExit(sale(lot.id, 46, '2026-12-13'), NOW);
    await reopen(store, 'ref');
    const deaths = (await store.hatching.load('ref')).cycle.mortalities.map((m) => m.id);
    data = await store.hatching.change('ref', death(4, '2026-12-09'), 'too-many', later);
    const before = JSON.stringify(await store.stock.read());
    await assert.rejects(store.hatching.change('ref', close(data, 25), 'ref-c4', later), /rendrait le lot négatif le 13\/12\/2026 \(-4\).*Corrigez d’abord les sorties/);
    assert.equal(JSON.stringify(await store.stock.read()), before);
    assert.equal((await store.hatching.load('ref')).cycle.closures.length, 3, 'la clôture refusée n’existe pas');
    // Régularisation de la sortie erronée puis nouvelle tentative.
    const wrong = (await store.stock.read()).movements.at(-1);
    await store.stock.correct({ movementId: wrong.id, reason: 'Vente saisie en double', replacement: { quantity: 42, effectiveDate: '2026-12-13' } }, NOW);
    await store.hatching.change('ref', close(await store.hatching.load('ref'), 25), 'ref-c4', later);
    assert.deepEqual([(await balances(store)).ref, (await store.stock.waveStock('ref')).link.quantity, deaths.length], [0, 67, 2]);
  });
});

test('M5-21 : correction de la fin réelle sans déplacer ni dupliquer les mouvements', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([], true, ACTIVATION);
    await reference(store);
    const lot = await lotOf(store, 'ref');
    await store.stock.recordExit(sale(lot.id, 5, '2026-12-11'), NOW);
    await reopen(store, 'ref', 'Fin erronée');
    await assert.rejects(store.hatching.change('ref', { kind: 'correctEnd', actualEnd: '2026-12-12', reason: 'Fin plus tardive' }, 'e', later), /postérieure/);
    await store.hatching.change('ref', { kind: 'correctEnd', actualEnd: '2026-12-09', reason: 'Fin réelle le 9' }, 'e', later);
    const before = JSON.stringify((await store.stock.read()).movements);
    await store.hatching.change('ref', close(await store.hatching.load('ref'), 28, { actualEnd: '2026-12-09' }), 'ref-c2', later);
    assert.equal(JSON.stringify((await store.stock.read()).movements), before, 'mêmes mouvements, aux mêmes dates');
    const result = productionResults(await readProductionData(store), '2026-12-13').find((r) => r.waveId === 'ref');
    assert.deepEqual([result.end, result.counts.alive], ['2026-12-09', 70]);
  });
});

test('M5-22 : suppression d’une vague liée bloquée, journal intact ; vague sans lot supprimable', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([], true, ACTIVATION);
    await writeHistory(store, [waveOn('ref'), waveOn('zero')]);
    await reference(store);
    await store.hatching.change('zero', close(await store.hatching.load('zero'), 100, { zero: true }), 'z', then);
    const waves = await readHistory(store);
    await assert.rejects(writeHistory(store, waves.filter((w) => w.id !== 'ref')), /lot de poussins/);
    assert.deepEqual([(await readHistory(store)).length, (await store.stock.read()).movements.length], [2, 1]);
    await assert.rejects(f.connect().runAsync("DELETE FROM incubation_waves WHERE id = 'ref'"), /FOREIGN KEY/);
    await writeHistory(store, waves.filter((w) => w.id !== 'zero'));
    assert.deepEqual((await store.stock.read()).links.map((l) => l.waveId), ['ref']);
  });
});

test('M5-23/27 : ancienne sauvegarde sans stock, avertissement, point de récupération conservé et récupérable', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([], true, ACTIVATION);
    await reference(store);
    await store.stock.recordExit(sale((await lotOf(store, 'ref')).id, 4), NOW);
    const original = await store.stock.read();
    const old = JSON.parse(serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3'));
    old.dataModelVersion = 5;
    delete old.data.stock;
    const decoded = deserializeBackup(JSON.stringify(old));
    assert.equal(decoded.data.stock, null);
    const before = await readSnapshot(store);
    const preview = prepareRestore(decoded, before);
    assert.deepEqual([preview.identical, preview.stockReset, preview.currentStock, preview.backupStock], [false, true, { lots: 1, movements: 2 }, null]);
    await restoreConfirmedData(store, preview, before, async () => {});
    const reset = await store.stock.read();
    assert.deepEqual([reset.meta, reset.lots.length, reset.movements.length, reset.links.length], [null, 0, 0, 0]);
    assert.equal((await readHistory(store)).length, 1, 'les vagues restent restaurées');
    const point = await readRecoveryPoint(store);
    assert.equal(point.version, 7); // M5R : point de récupération version 7
    assert.deepEqual(point.before.stock, stable(original));
    // L’export du point de récupération contient le stock et le restaure intégralement.
    const recovery = deserializeBackup(serializeBackup(toBackupData(point.before, false, true), '1.4.3', point.createdAt));
    const now = await readSnapshot(store);
    await restoreConfirmedData(store, prepareRestore(recovery, now), now, async () => {});
    assert.deepEqual(stable(await store.stock.read()), stable(original));
    // Un point de récupération M4 (version 4, sans stock) reste lisible.
    await f.connect().runAsync('UPDATE recovery_checkpoint SET snapshot = ?', JSON.stringify({ ...point, version: 4, before: { ...point.before, stock: undefined } }));
    assert.equal((await readRecoveryPoint(store)).version, 4);
  });
});

test('M5-24/25 : export et restauration d’un stock complet, réexport identique, refus des fichiers incohérents', async (t) => {
  const source = fixture(t);
  let file;
  let original;
  await source.runtime()(async (store) => {
    await writeHistory(store, [waveOn('ref'), waveOn('old', '2026-11-10'), waveOn('pending')]);
    await reference(store, 'old', '2026-11-10');
    await store.stock.initialize([{ speciesId: 'poule', quantity: 12, hatchDate: null, label: 'Ancien', note: null, waveId: 'old' }], false, ACTIVATION);
    await reference(store);
    await store.hatching.change('pending', close(await store.hatching.load('pending'), null, { allowIncomplete: true }), 'p-c', then);
    const lot = await lotOf(store, 'ref');
    await store.stock.recordExit(sale(lot.id, 20), NOW);
    await store.stock.correct({ movementId: (await store.stock.read()).movements.at(-1).id, reason: 'Erreur de saisie', replacement: { quantity: 19, effectiveDate: '2026-12-12' } }, NOW);
    await store.stock.recordInventory({ speciesId: 'poule', lotId: lot.id, countedOn: '2026-12-13', observed: 50, note: 'Recompte', allocations: [] }, NOW);
    original = await store.stock.read();
    file = serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3');
  });
  const backup = deserializeBackup(file);
  assert.equal(backup.dataModelVersion, 8); // M5R : modèle 8
  assert.deepEqual(backup.data.stock.columns.movements.slice(0, 4), ['id', 'seq', 'lotId', 'type']);
  const target = fixture(t);
  await target.runtime()(async (store) => {
    await writeHistory(store, [waveOn('autre', '2026-11-01')]);
    const before = await readSnapshot(store);
    await restoreConfirmedData(store, prepareRestore(backup, before), before, async () => {});
    assert.deepEqual(await store.stock.read(), original);
    const again = toBackupData(await readSnapshot(store));
    assert.equal(portableRevision(again), portableRevision(backup.data), 'réexport identique');
    assert.deepEqual(await balances(store), { old: 12, ref: 50 });
  });
  const tamper = (edit) => {
    const value = JSON.parse(file);
    edit(value.data.stock, value.data);
    return () => deserializeBackup(JSON.stringify(value));
  };
  const col = (table, name) => backup.data.stock.columns[table].indexOf(name);
  assert.throws(tamper((s) => { s.lots[1][col('lots', 'balance')] += 1; }), /solde enregistré/);
  assert.throws(tamper((s) => { s.movements[2][col('movements', 'lotId')] = 'absent'; }), /orphelin/);
  assert.throws(tamper((s) => { s.movements.filter((m) => m[3] === 'sale').at(-1)[col('movements', 'quantity')] = 500; }), /solde négatif/);
  assert.throws(tamper((s) => { s.movements[1][col('movements', 'quantity')] = 2.5; }), /quantité|movements\.quantity/);
  assert.throws(tamper((s) => { s.links.find((l) => l[2] === 'integrated')[col('links', 'quantity')] = 71; }), /quantité intégrée/);
  assert.throws(tamper((s, d) => { d.waves = d.waves.filter((w) => w.id !== 'ref'); }), /vague absente/);
  assert.throws(tamper((s) => { s.columns.movements = [...s.columns.movements].reverse(); }), /colonnes/);
  assert.throws(tamper((s) => { s.movements[1][col('movements', 'seq')] = s.movements[0][col('movements', 'seq')]; }), /ordre/);
  assert.throws(tamper((s) => { s.lots.push([...s.lots[1]]); }), /identifiant de lot|en double/);
  assert.throws(tamper((s, d) => { delete d.stock; }), /stock/);
  // Les vérifications métier ne dépendent pas du formulaire : un journal négatif est refusé.
  assert.deepEqual(negativeDay([{ direction: 1, quantity: 2, effectiveDate: '2026-12-01' }, { direction: -1, quantity: 3, effectiveDate: '2026-12-02' }]), { day: '2026-12-02', balance: -1 });
  assert.equal(stockToPortable(null), null);
});

test('M5 : clôtures historiques avant activation, décision explicite et rattachement à l’inventaire initial', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [waveOn('before'), waveOn('late', '2026-11-05'), waveOn('decide', '2026-11-05')]);
    await reference(store, 'before');
    await store.stock.initialize([], true, new Date('2026-12-12T08:00:00.000Z'));
    assert.deepEqual((await store.stock.read()).links.map((l) => [l.waveId, l.state]), [['before', 'historical']]);
    // Fin réelle antérieure à l’activation : rien n’est intégré sans décision.
    await reference(store, 'late', '2026-11-05');
    await reference(store, 'decide', '2026-11-05');
    assert.deepEqual((await store.stock.alerts()).map((a) => [a.kind, a.waveId, a.end, a.alive]), [['decision', 'decide', '2026-12-10', 70], ['decision', 'late', '2026-12-10', 70]]);
    assert.equal((await store.stock.read()).movements.length, 0);
    await store.stock.resolveDecision('late', 'historical', NOW);
    await store.stock.resolveDecision('decide', 'integrate', NOW);
    await assert.rejects(store.stock.resolveDecision('decide', 'integrate', NOW), /n’attend plus/);
    const stock = await store.stock.read();
    assert.deepEqual(stock.movements.map((m) => [m.type, m.quantity, m.effectiveDate]), [['production', 70, '2026-12-12']]);
    assert.deepEqual(stock.links.map((l) => [l.waveId, l.state]), [['before', 'historical'], ['decide', 'integrated'], ['late', 'historical']]);
    // Une vague historique rouverte puis clôturée reste hors stock.
    await reopen(store, 'before');
    await store.hatching.change('before', close(await store.hatching.load('before'), 28), 'before-c2', later);
    assert.equal((await store.stock.read()).movements.length, 1);
  });
});

test('M5 : échecs simulés entre la clôture, le lot, le mouvement et la liaison', async (t) => {
  for (const failing of ['INSERT INTO stock_lots', 'INSERT INTO stock_movements', 'INSERT INTO stock_production_links', 'INSERT INTO wave_closures']) {
    const f = fixture(t);
    await f.runtime()(async (store) => {
      await store.stock.initialize([], true, ACTIVATION);
      await writeHistory(store, [waveOn('ref')]);
      let data = await store.hatching.change('ref', hatch(72, '2026-12-07'), 'h', then);
      data = await store.hatching.change('ref', death(2, '2026-12-08'), 'd', then);
      f.failRunWith((sql) => { if (sql.trim().startsWith(failing)) throw new Error(`Panne simulée : ${failing}`); });
      await assert.rejects(store.hatching.change('ref', close(data, 28), 'c', then), /Panne simulée/);
      f.failRunWith(() => {});
      const stock = await store.stock.read();
      assert.deepEqual([stock.lots.length, stock.movements.length, stock.links.length], [0, 0, 0], failing);
      assert.equal((await store.hatching.load('ref')).cycle.closures.length, 0, `${failing} : la clôture est annulée avec le stock`);
      // Reprise : une seule entrée.
      await store.hatching.change('ref', close(await store.hatching.load('ref'), 28), 'c', then);
      assert.deepEqual((await rows(store)).byType, ['production:70']);
    });
  }
  // Une panne pendant une restauration n’en laisse rien : stock d’origine intact.
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([], true, ACTIVATION);
    await reference(store);
    const original = await store.stock.read();
    const backup = deserializeBackup(serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3'));
    await store.stock.recordExit(sale(original.lots[0].id, 3), NOW);
    const current = await store.stock.read();
    const before = await readSnapshot(store);
    f.failRunWith((sql) => { if (sql.trim().startsWith('INSERT INTO stock_movements')) throw new Error('Panne simulée'); });
    await assert.rejects(restoreConfirmedData(store, prepareRestore(backup, before), before, async () => {}), /Panne simulée/);
    f.failRunWith(() => {});
    assert.deepEqual(await store.stock.read(), current);
  });
});

test('M5 : restauration par-dessus un stock contenant des corrections et des inventaires', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await writeHistory(store, [waveOn('autre', '2026-11-01')]);
    const empty = deserializeBackup(serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3'));
    await store.stock.initialize([], true, ACTIVATION);
    await reference(store);
    const lot = await lotOf(store, 'ref');
    await store.stock.recordExit(sale(lot.id, 20), NOW);
    await store.stock.correct({ movementId: (await store.stock.read()).movements.at(-1).id, reason: 'Erreur', replacement: { quantity: 19, effectiveDate: '2026-12-12' } }, NOW);
    await store.stock.recordInventory({ speciesId: 'poule', lotId: lot.id, countedOn: '2026-12-13', observed: 50, note: 'Recompte', allocations: [] }, NOW);
    const before = await readSnapshot(store);
    await restoreConfirmedData(store, prepareRestore(empty, before), before, async () => {});
    const stock = await store.stock.read();
    assert.deepEqual([stock.meta, stock.lots.length, stock.movements.length, (await readHistory(store)).map((w) => w.id)], [null, 0, 0, ['autre']]);
  });
});

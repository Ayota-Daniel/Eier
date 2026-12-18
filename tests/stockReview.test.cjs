// M5R : constats de la revue indépendante de M5, reproduits sur de vrais fichiers SQLite
// (schéma 9, modèle de sauvegarde 8). Chaque écriture est suivie d’un aller-retour complet :
// lecture, sérialisation, désérialisation, restauration réelle, réexport et comparaison.
const assert = require('node:assert/strict');
const { after, test } = require('node:test');
const F = require('./stockFixture.cjs');
const {
  fixture, ACTIVATION, NOW, then, later, reference, lotOf, sale, exported, roundTrip, reopen, close, hatch, death, writeHistory, waveOn,
  readSnapshot, toBackupData, serializeBackup, deserializeBackup, prepareRestore, restoreConfirmedData, stable, balances, KEYS,
} = F;
const { readRecoveryPoint } = require('../src/lib/persistenceCore');
const { inventoryRemaining, validateStock, adoptLegacyStock, balanceAt } = require('../src/lib/stock');
const { MIGRATIONS } = require('../src/lib/sqlite/schema');
after(F.restoreLoaders);

const lotInput = (quantity, label = 'A', speciesId = 'poule') => ({ speciesId, quantity, hatchDate: null, label, note: null, waveId: null });
const movements = async (store) => (await store.stock.read()).movements.map((m) => `${m.type}:${m.direction * m.quantity}@${m.effectiveDate}`);
const last = async (store) => (await store.stock.read()).movements.at(-1);
const fix = (store, movementId, quantity, reason = 'Recompte', effectiveDate) => store.stock.correct({
  movementId, reason, replacement: quantity === null ? null : { quantity, effectiveDate },
}, NOW);
/** Refus d’un fichier : modification du JSON exporté, puis lecture stricte. */
function tampered(file, edit) {
  const value = JSON.parse(file);
  edit(value.data.stock, value.data);
  return () => deserializeBackup(JSON.stringify(value));
}
const col = (stock, table, name) => stock.columns[table].indexOf(name);

test('M5R-B : correction de l’inventaire initial (positive, négative, annulation, successives), exportable et sans seconde ouverture', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([lotInput(10)], false, ACTIVATION);
    let open = (await store.stock.read()).movements[0];
    // Scénario de la revue : 10 → 12, puis export.
    await fix(store, open.id, 12, 'Recompte', open.effectiveDate);
    assert.deepEqual(await balances(store), { A: 12 });
    await roundTrip(t, store);
    // L’ouverture d’origine reste dans l’historique, annulée par une correction motivée.
    assert.deepEqual(await movements(store), ['opening:10@2026-12-01', 'correction:-10@2026-12-01', 'opening:12@2026-12-01']);
    await assert.rejects(fix(store, open.id, 11, 'Encore', open.effectiveDate), /déjà été corrigé/);
    // Correction successive (négative) de la valeur de remplacement, puis annulation sans remplacement.
    open = await last(store);
    await assert.rejects(fix(store, open.id, 11, 'Date', '2026-12-05'), /jour d’activation/);
    await fix(store, open.id, 7, 'Trois comptés deux fois', open.effectiveDate);
    assert.deepEqual(await balances(store), { A: 7 });
    await roundTrip(t, store);
    const lotId = (await store.stock.read()).lots[0].id;
    await store.stock.recordExit(sale(lotId, 5), NOW);
    // Refus d’une correction qui rendrait le stock négatif (5 déjà vendus).
    open = (await store.stock.read()).movements.find((m) => m.type === 'opening' && m.quantity === 7);
    await assert.rejects(fix(store, open.id, 4, 'Recompte', open.effectiveDate), /négatif le 12\/12\/2026 \(-1\)/);
    await assert.rejects(fix(store, open.id, null, 'Aucun poussin'), /négatif/);
    await store.stock.correct({ movementId: (await last(store)).id, reason: 'Vente annulée', replacement: null }, NOW);
    await fix(store, open.id, null, 'Aucun poussin en réalité');
    assert.deepEqual(await balances(store), { A: 0 });
    const file = serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3');
    await roundTrip(t, store);
    // Un fichier ne peut pas contenir une seconde ouverture indépendante, ni un remplacement non précédé de sa correction.
    const stock = JSON.parse(file).data.stock;
    const type = col(stock, 'movements', 'type');
    const corrects = col(stock, 'movements', 'correctsId');
    assert.throws(tampered(file, (s) => {
      const copy = [...s.movements[0]];
      copy[0] = 'second'; copy[1] = 99;
      s.movements.push(copy);
      s.lots[0][col(s, 'lots', 'balance')] += copy[col(s, 'movements', 'quantity')];
    }), /entrée remplacée sans correction|entrée supplémentaire/);
    assert.throws(tampered(file, (s) => {
      const seq = col(s, 'movements', 'seq');
      const [correction] = s.movements.filter((m) => m[type] === 'correction' && m[corrects] === s.movements[0][0]);
      const [replacement] = s.movements.filter((m) => m[type] === 'opening').slice(1);
      [correction[seq], replacement[seq]] = [replacement[seq], correction[seq]];
    }), /entrée remplacée sans correction préalable/);
  });
});

test('M5R-C1 : remplacement d’un ajustement d’inventaire, écart restant signalé, dépassement refusé', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([lotInput(10)], false, ACTIVATION);
    const lot = (await store.stock.read()).lots[0];
    const { id } = await store.stock.recordInventory({ speciesId: 'poule', lotId: lot.id, countedOn: '2026-12-13', observed: 8, note: 'Deux manquants', allocations: [] }, NOW);
    const adjustment = await last(store);
    await assert.rejects(fix(store, adjustment.id, 3, 'Recompte', adjustment.effectiveDate), /atteindraient -3, au-delà de l’écart constaté \(-2\)/);
    await assert.rejects(fix(store, adjustment.id, 1, 'Recompte', '2026-12-12'), /jour de l’inventaire/);
    // Scénario de la revue : −2 remplacé par −1, stock 9, export accepté.
    await fix(store, adjustment.id, 1, 'Un poussin retrouvé', adjustment.effectiveDate);
    assert.deepEqual(await balances(store), { A: 9 });
    await roundTrip(t, store);
    // Seul l’ajustement actif compte : il reste −1 à traiter, l’inventaire n’est pas présenté comme régularisé.
    const stock = await store.stock.read();
    assert.equal(inventoryRemaining(stock.inventories[0], stock.movements), -1);
    assert.deepEqual((await store.stock.alerts()).map((a) => [a.kind, a.inventoryId, a.lotId, a.remaining]), [['inventory', id, lot.id, -1]]);
    const view = await store.stock.inventory(id);
    assert.deepEqual([view.remaining, view.adjustments.map((m) => [m.quantity, m.corrected])], [-1, [[2, true], [1, false]]]);
    // Régularisation du reste : alerte levée.
    await store.stock.resolveInventory(id, [{ lotId: lot.id, quantity: -1 }], NOW);
    assert.deepEqual(await store.stock.alerts(), []);
    await assert.rejects(store.stock.resolveInventory(id, [{ lotId: lot.id, quantity: -1 }], NOW), /plus d’écart/);
    await roundTrip(t, store);
    // Un fichier dont les ajustements actifs dépassent l’écart reste refusé.
    const file = serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3');
    assert.throws(tampered(file, (s) => {
      const quantity = col(s, 'movements', 'quantity');
      s.movements.at(-1)[quantity] = 2;
      s.lots[0][col(s, 'lots', 'balance')] -= 1;
    }), /ajustements supérieurs à l’écart constaté/);
  });
});

test('M5R-C2 : annulation d’ajustements, inventaires par lot et par espèce, annulation historisée du constat', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([lotInput(10, 'A'), lotInput(6, 'B')], false, ACTIVATION);
    const [a, b] = (await store.stock.read()).lots;
    // Inventaire par lot : ajustement −2 annulé sans remplacement → l’écart redevient à traiter.
    const byLot = await store.stock.recordInventory({ speciesId: 'poule', lotId: a.id, countedOn: '2026-12-13', observed: 8, note: 'Comptage', allocations: [] }, NOW);
    await fix(store, (await last(store)).id, null, 'Ajustement saisi par erreur');
    assert.deepEqual(await balances(store), { A: 10, B: 6 });
    let stock = await store.stock.read();
    assert.equal(inventoryRemaining(stock.inventories[0], stock.movements), -2);
    assert.deepEqual((await store.stock.alerts()).map((alert) => [alert.inventoryId, alert.remaining]), [[byLot.id, -2]]);
    await roundTrip(t, store);
    // Inventaire d’espèce réparti sur deux lots ; l’une des parts annulée : seul son montant reste à répartir.
    const species = await store.stock.recordInventory({ speciesId: 'poule', lotId: null, countedOn: '2026-12-13', observed: 12, note: 'Recompte général',
      allocations: [{ lotId: a.id, quantity: -3 }, { lotId: b.id, quantity: -1 }] }, NOW);
    assert.equal(species.theoretical, 16);
    const partB = (await store.stock.read()).movements.find((m) => m.inventoryId === species.id && m.lotId === b.id);
    await fix(store, partB.id, null, 'Le poussin de B était sous la mangeoire');
    assert.deepEqual((await store.stock.alerts()).map((alert) => [alert.inventoryId, alert.lotId, alert.remaining]), [[byLot.id, a.id, -2], [species.id, null, -1]]);
    await store.stock.resolveInventory(species.id, [{ lotId: a.id, quantity: -1 }], NOW);
    await roundTrip(t, store);
    // Le constat par lot était faux : annulation motivée, le constat reste intact et marqué annulé.
    await assert.rejects(store.stock.voidInventory(byLot.id, '  ', NOW), /motif/);
    await store.stock.voidInventory(byLot.id, 'Un parquet oublié lors du comptage', NOW);
    await assert.rejects(store.stock.voidInventory(byLot.id, 'Encore', NOW), /déjà annulé/);
    await assert.rejects(store.stock.resolveInventory(byLot.id, [{ lotId: a.id, quantity: -2 }], NOW), /annulé/);
    stock = await store.stock.read();
    const voided = stock.inventories.find((i) => i.id === byLot.id);
    assert.deepEqual([voided.theoretical, voided.observed, voided.note, voided.voidReason], [10, 8, 'Comptage', 'Un parquet oublié lors du comptage']);
    assert.equal(inventoryRemaining(voided, stock.movements), 0);
    assert.deepEqual(await store.stock.alerts(), []);
    // L’inventaire d’espèce annulé à son tour : ses ajustements actifs sont compensés, rien n’est supprimé.
    const before = stock.movements.length;
    await store.stock.voidInventory(species.id, 'Comptage fait pendant le nourrissage', NOW);
    stock = await store.stock.read();
    assert.deepEqual(stock.movements.slice(before).map((m) => [m.type, m.direction * m.quantity, m.note]), [
      ['correction', 3, 'Inventaire annulé : Comptage fait pendant le nourrissage'], ['correction', 1, 'Inventaire annulé : Comptage fait pendant le nourrissage']]);
    assert.deepEqual(await balances(store), { A: 10, B: 6 });
    const file = (await roundTrip(t, store)) && serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3');
    await assert.rejects(f.connect().runAsync('DELETE FROM stock_inventory_voids'), /ne peut pas être supprimée/);
    await assert.rejects(f.connect().runAsync("UPDATE stock_inventory_voids SET reason = 'x'"), /ne peut pas être modifiée/);
    // Fichier incohérent : constat annulé dont un ajustement reste actif.
    assert.throws(tampered(file, (s) => {
      const correctsId = col(s, 'movements', 'correctsId');
      const index = s.movements.findIndex((m) => m[correctsId] && m[col(s, 'movements', 'note')]?.startsWith('Inventaire annulé'));
      const [removed] = s.movements.splice(index, 1);
      const lot = s.lots.find((row) => row[0] === removed[col(s, 'movements', 'lotId')]);
      lot[col(s, 'lots', 'balance')] -= removed[col(s, 'movements', 'direction')] * removed[col(s, 'movements', 'quantity')];
    }), /inventaire annulé dont les ajustements restent actifs/);
    // L’annulation d’un ajustement positif qui rendrait le lot négatif est refusée avec une explication.
    const plus = await store.stock.recordInventory({ speciesId: 'poule', lotId: b.id, countedOn: '2026-12-13', observed: 9, note: 'Trois en plus', allocations: [] }, NOW);
    await store.stock.recordExit(sale(b.id, 9, '2026-12-13'), NOW);
    await assert.rejects(store.stock.voidInventory(plus.id, 'Comptés deux fois', NOW), /négatif/);
  });
});

test('M5R-D : correction simultanée de la fin réelle et du résultat, dans les deux sens, sans ajustement antérieur au lot', async (t) => {
  const scenario = async (t, { end, extra, deaths = 0, actualEnd }) => {
    const f = fixture(t);
    let result;
    await f.runtime()(async (store) => {
      await store.stock.initialize([], true, ACTIVATION);
      await reference(store);
      await reopen(store, 'ref');
      await store.hatching.change('ref', { kind: 'correctEnd', actualEnd: end, reason: 'Fin réelle corrigée' }, 'e', later);
      if (extra) await store.hatching.change('ref', hatch(extra, '2026-12-08'), 'h2', later);
      if (deaths) await store.hatching.change('ref', death(deaths, '2026-12-08'), 'd2', later);
      const unknown = 28 - extra;
      await store.hatching.change('ref', close(await store.hatching.load('ref'), unknown, { actualEnd: actualEnd ?? end }), 'c2', later);
      const stock = await store.stock.read();
      result = { movements: await movements(store), notes: stock.movements.map((m) => m.note), lot: stock.lots[0], link: stock.links[0] };
      await roundTrip(t, store);
    });
    return result;
  };
  // Scénario de la revue : fin 10/12 → 09/12 et deux éclosions oubliées le 08/12 : 70 → 72.
  let r = await scenario(t, { end: '2026-12-09', extra: 2 });
  assert.deepEqual(r.movements, ['production:70@2026-12-10', 'production_adjust:2@2026-12-10']);
  assert.equal(r.lot.originDate, '2026-12-10', 'le lot et le mouvement d’origine gardent leur date');
  assert.equal(r.notes[1], 'Bilan corrigé : 70 → 72 poussins vivants (fin réelle du 09/12/2026, régularisé au 10/12/2026, entrée du lot)');
  assert.deepEqual([r.link.quantity, r.link.closureId], [72, 'c2']);
  // Négative et nulle avec une fin avancée.
  r = await scenario(t, { end: '2026-12-09', extra: 0, deaths: 2 });
  assert.deepEqual(r.movements, ['production:70@2026-12-10', 'production_adjust:-2@2026-12-10']);
  r = await scenario(t, { end: '2026-12-09', extra: 0 });
  assert.deepEqual([r.movements, r.link.closureId, r.link.quantity], [['production:70@2026-12-10'], 'c2', 70]);
  // Fin repoussée (10/12 → 11/12) : l’ajustement est daté de la fin réelle corrigée.
  r = await scenario(t, { end: '2026-12-11', extra: 1 });
  assert.deepEqual(r.movements, ['production:70@2026-12-10', 'production_adjust:1@2026-12-11']);
  assert.match(r.notes[1], /^Bilan corrigé : 70 → 71 poussins vivants$/);
  r = await scenario(t, { end: '2026-12-11', extra: 0, deaths: 3 });
  assert.deepEqual(r.movements, ['production:70@2026-12-10', 'production_adjust:-3@2026-12-11']);
});

test('M5R-E : la restauration vérifie la concordance avec les bilans de clôture, pas seulement la cohérence interne', async (t) => {
  const f = fixture(t);
  let file;
  await f.runtime()(async (store) => {
    await store.stock.initialize([], true, ACTIVATION);
    await writeHistory(store, [waveOn('ref'), waveOn('unknown'), waveOn('again')]);
    await reference(store);
    await store.hatching.change('unknown', close(await store.hatching.load('unknown'), null, { allowIncomplete: true }), 'u-c', then);
    // Cas légitimes : réouverture en cours (liaison sur la clôture rouverte) et nouvelle clôture corrigée.
    await reference(store, 'again');
    await reopen(store, 'again');
    await store.hatching.change('again', death(1, '2026-12-09'), 'again-d2', later);
    await store.hatching.change('again', close(await store.hatching.load('again'), 28), 'again-c2', later);
    await reopen(store, 'again');
    file = (await roundTrip(t, store)) && serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3');
  });
  const s0 = JSON.parse(file).data.stock;
  const m = (name) => col(s0, 'movements', name);
  const l = (name) => col(s0, 'links', name);
  const refLot = s0.lots.find((row) => row[col(s0, 'lots', 'waveId')] === 'ref')[0];
  // Exemple de la revue : bilan 72 vivants… ici 70, mouvements, liaison et solde portés à 92, cohérents entre eux.
  assert.throws(tampered(file, (s) => {
    s.movements.find((row) => row[m('lotId')] === refLot)[m('quantity')] = 92;
    s.links.find((row) => row[0] === 'ref')[l('quantity')] = 92;
    s.lots.find((row) => row[0] === refLot)[col(s, 'lots', 'balance')] = 92;
  }), /production différente du bilan de clôture/);
  // Liaison rattachée à une clôture plus ancienne que le dernier bilan.
  assert.throws(tampered(file, (s) => { s.links.find((row) => row[0] === 'again')[l('closureId')] = 'again-c'; }), /dernier bilan|clôture/);
  // Bilan inconnu présenté comme intégré, ou bilan connu laissé en attente.
  assert.throws(tampered(file, (s) => { s.links.find((row) => row[0] === 'unknown')[l('state')] = 'integrated'; }), /dernier bilan/);
  assert.throws(tampered(file, (s) => { s.links.find((row) => row[0] === 'ref')[l('state')] = 'pending'; }), /dernier bilan/);
  // Clôture sans aucun rapprochement avec le stock.
  assert.throws(tampered(file, (s) => { s.links = s.links.filter((row) => row[0] !== 'unknown'); }), /clôture sans rapprochement/);
  // Décision demandée pour une clôture postérieure à l’activation.
  assert.throws(tampered(file, (s) => {
    const row = s.links.find((entry) => entry[0] === 'unknown');
    row[l('state')] = 'decision'; row[l('quantity')] = null;
  }), /décision en attente sur une clôture récente/);
  // Correction manuelle d’un mouvement de production.
  assert.throws(tampered(file, (s) => {
    const production = s.movements.find((row) => row[m('lotId')] === refLot);
    const seq = Math.max(...s.movements.map((row) => row[m('seq')])) + 1;
    s.movements.push(['fake', seq, refLot, 'correction', -1, production[m('quantity')], production[m('effectiveDate')], production[m('recordedAt')], 'Faux', 'ref', null, production[0], null]);
    s.lots.find((row) => row[0] === refLot)[col(s, 'lots', 'balance')] = 0;
  }), /correction/);
  // Ajustement de production qui ne correspond à aucun bilan successif.
  assert.throws(tampered(file, (s) => {
    const adjust = s.movements.find((row) => row[m('type')] === 'production_adjust');
    adjust[m('closureId')] = 'again-c';
  }), /production différente du bilan de clôture/);
  // Contrôle direct : une liaison en attente n’adopte jamais une quantité reconstruite.
  const target = fixture(t);
  await target.runtime()(async (store) => {
    const before = await readSnapshot(store);
    await restoreConfirmedData(store, prepareRestore(deserializeBackup(file), before), before, async () => {});
    const pending = (await store.stock.read()).links.find((link) => link.waveId === 'unknown');
    assert.deepEqual([pending.state, pending.quantity, pending.lotId], ['pending', 0, null]);
  });
});

test('M5R-F : un lot archivé de nouveau rempli est réactivé et l’écriture le signale', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([lotInput(10, 'A'), lotInput(4, 'B')], false, ACTIVATION);
    const [a, b] = (await store.stock.read()).lots;
    const archive = (lot) => store.stock.updateLot({ lotId: lot.id, label: lot.label, note: null, hatchDate: null, archived: true }, NOW);
    // Scénario de la revue : vente de 10, archivage, annulation de la vente.
    await store.stock.recordExit(sale(a.id, 10), NOW);
    await archive(a);
    const result = await fix(store, (await last(store)).id, null, 'Vente annulée par le client');
    assert.deepEqual(result, { reactivated: ['A'] });
    let lots = (await store.stock.read()).lots;
    assert.deepEqual(lots.map((lot) => [lot.label, lot.archivedAt]), [['A', null], ['B', null]]);
    await roundTrip(t, store);
    // Correction rétroactive qui laisse le lot vide aujourd’hui : il reste archivé.
    await store.stock.recordExit(sale(a.id, 6, '2026-12-05'), NOW);
    await store.stock.recordExit(sale(a.id, 4, '2026-12-12'), NOW);
    await archive(a);
    const late = (await store.stock.read()).movements.at(-1);
    const early = (await store.stock.read()).movements.at(-2);
    assert.deepEqual(await fix(store, early.id, 6, 'Date de la vente', '2026-12-08'), { reactivated: [] });
    assert.notEqual((await store.stock.read()).lots[0].archivedAt, null);
    // Inventaire : un poussin retrouvé dans un lot archivé le réactive.
    await store.stock.recordExit(sale(b.id, 4), NOW);
    await archive(b);
    const found = await store.stock.recordInventory({ speciesId: 'poule', lotId: null, countedOn: '2026-12-13', observed: 1, note: 'Un poussin retrouvé',
      allocations: [{ lotId: b.id, quantity: 1 }] }, NOW);
    assert.deepEqual(found.reactivated, ['B']);
    // Remplacement d’une sortie par une quantité moindre : réactivation aussi.
    assert.deepEqual(await fix(store, late.id, 3, 'Un poussin rendu', '2026-12-12'), { reactivated: ['A'] });
    lots = (await store.stock.read()).lots;
    assert.deepEqual(lots.map((lot) => lot.archivedAt), [null, null]);
    const file = (await roundTrip(t, store)) && serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3');
    assert.throws(tampered(file, (s) => { s.lots[0][col(s, 'lots', 'archivedAt')] = NOW.toISOString(); }), /lot archivé contenant encore des poussins/);
  });
});

test('M5R-G : la fin réelle ne peut dépasser aucun mouvement après clôture, quel que soit le chemin', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([], true, ACTIVATION);
    await reference(store);
    const lot = await lotOf(store, 'ref');
    await store.stock.recordExit(sale(lot.id, 3, '2026-12-11', 'mortality'), NOW);
    await reopen(store, 'ref');
    // Scénario de la revue : réouverture puis nouvelle clôture au 12/12, après la mortalité du 11/12.
    await assert.rejects(store.hatching.change('ref', close(await store.hatching.load('ref'), 28, { actualEnd: '2026-12-12' }), 'c2', later),
      /datés à partir du 11\/12\/2026, avant la fin réelle indiquée \(12\/12\/2026\).*au plus tard le 11\/12\/2026/);
    await assert.rejects(store.hatching.change('ref', { kind: 'correctEnd', actualEnd: '2026-12-12', reason: 'Plus tard' }, 'e', later), /postérieure/);
    assert.deepEqual(await movements(store), ['production:70@2026-12-10', 'mortality:-3@2026-12-11'], 'le décès n’est jamais déplacé');
    // Même jour admis.
    await store.hatching.change('ref', close(await store.hatching.load('ref'), 28, { actualEnd: '2026-12-11' }), 'c2', later);
    await roundTrip(t, store);
    // Après une fin repoussée au 11/12, un mouvement daté avant elle est refusé, quel que soit le formulaire.
    await assert.rejects(store.stock.recordExit(sale(lot.id, 1, '2026-12-10', 'mortality'), NOW), /fin réelle de l’incubation \(11\/12\/2026\)/);
    await assert.rejects(store.stock.recordInventory({ speciesId: 'poule', lotId: lot.id, countedOn: '2026-12-10', observed: 60, note: 'x', allocations: [] }, NOW), /fin réelle/);
    await assert.rejects(store.stock.recordInventory({ speciesId: 'poule', lotId: null, countedOn: '2026-12-10', observed: 60, note: 'x',
      allocations: [{ lotId: lot.id, quantity: -10 }] }, NOW), /fin réelle/);
    const mortality = (await store.stock.read()).movements.find((m) => m.type === 'mortality');
    await assert.rejects(fix(store, mortality.id, 3, 'Date', '2026-12-10'), /fin réelle/);
    await store.stock.recordExit(sale(lot.id, 1, '2026-12-11', 'mortality'), NOW);
    // Une mortalité d’incubation reste possible avant le premier décès du stock, jamais à sa date.
    await reopen(store, 'ref');
    await assert.rejects(store.hatching.change('ref', death(1, '2026-12-11'), 'dup', later), /compté deux fois/);
    await store.hatching.change('ref', death(1, '2026-12-10'), 'pre', later);
    await store.hatching.change('ref', close(await store.hatching.load('ref'), 28, { actualEnd: '2026-12-11' }), 'c3', later);
    assert.deepEqual(await movements(store), ['production:70@2026-12-10', 'mortality:-3@2026-12-11', 'mortality:-1@2026-12-11', 'production_adjust:-1@2026-12-11']);
    await roundTrip(t, store);
  });
});

test('M5R-H : toute écriture validée reste exportable ; une incohérence détectée annule la transaction entière', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([lotInput(20, 'A')], false, ACTIVATION);
    await reference(store);
    const a = (await store.stock.read()).lots.find((lot) => lot.label === 'A');
    const ref = await lotOf(store, 'ref');
    // Chaque type d’écriture et de correction, suivi d’un aller-retour complet.
    const steps = [
      () => store.stock.recordEntry({ type: 'purchase', speciesId: 'poule', quantity: 10, effectiveDate: '2026-12-12', hatchDate: null, label: 'Achat', note: null }, NOW),
      () => store.stock.recordExit(sale(ref.id, 5, '2026-12-11', 'mortality'), NOW),
      () => store.stock.recordExit(sale(a.id, 4), NOW),
      async () => fix(store, (await last(store)).id, 3, 'Erreur de quantité', '2026-12-12'),
      async () => fix(store, (await store.stock.read()).movements.find((m) => m.type === 'purchase').id, 12, 'Facture relue', '2026-12-12'),
      () => store.stock.recordInventory({ speciesId: 'poule', lotId: null, countedOn: '2026-12-13', observed: 90, note: 'Recompte', allocations: [] }, NOW),
      async () => store.stock.resolveInventory((await store.stock.alerts())[0].inventoryId, [{ lotId: ref.id, quantity: -2 }, { lotId: a.id, quantity: -2 }], NOW),
      async () => fix(store, (await last(store)).id, null, 'Ajustement erroné'),
      async () => store.stock.voidInventory((await store.stock.read()).inventories[0].id, 'Comptage faux', NOW),
      () => reopen(store, 'ref'),
      async () => store.hatching.change('ref', close(await store.hatching.load('ref'), 28), 'ref-c2', later),
    ];
    for (const step of steps) {
      await step();
      await roundTrip(t, store);
    }
    // Une incohérence préexistante (introduite hors de l’application) bloque l’écriture suivante sur ce lot, sans rien écrire.
    const sql = f.connect();
    await sql.runAsync(`INSERT INTO stock_movements(id,seq,lot_id,type,direction,quantity,effective_date,recorded_at,closure_id,wave_id)
      VALUES ('forged', 999, ?, 'production_adjust', 1, 5, '2026-12-12', ?, 'ref-c2', 'ref')`, ref.id, then);
    const before = JSON.stringify(await store.stock.read());
    await assert.rejects(store.stock.recordExit(sale(ref.id, 1, '2026-12-13'), NOW), /Stock incohérent : production différente du bilan de clôture/);
    assert.equal(JSON.stringify(await store.stock.read()), before, 'transaction annulée en entier');
    // Une écriture sur un autre lot n’est pas bloquée par ce lot (contrôle ciblé), mais l’export reste refusé.
    await store.stock.recordExit(sale(a.id, 1, '2026-12-13'), NOW);
    await assert.rejects(exported(store), /production différente du bilan de clôture/);
  });
});

/** Base M5 (schéma 7) contenant chacune des écritures que M5 acceptait et que M5R refuse ou signale. */
async function legacyDatabase(f) {
  const ids = {};
  await f.runtime()(async (store) => {
    await store.stock.initialize([lotInput(10, 'Ouvert'), lotInput(10, 'Archivé'), lotInput(10, 'Inventorié')], false, ACTIVATION);
    const [opened, archived, counted] = (await store.stock.read()).lots;
    // B : ouverture 10 → 12 (M5 refusait ensuite l’export ; M5R accepte cette forme).
    await fix(store, (await store.stock.read()).movements[0].id, 12, 'Recompte', '2026-12-01');
    // C : ajustement −2 remplacé par −1 (accepté par M5R) puis un autre inventaire dont l’ajustement dépasse l’écart.
    const inv = await store.stock.recordInventory({ speciesId: 'poule', lotId: counted.id, countedOn: '2026-12-13', observed: 8, note: 'Deux manquants', allocations: [] }, NOW);
    await fix(store, (await last(store)).id, 1, 'Un retrouvé', '2026-12-13');
    ids.inventory = inv.id;
    ids.counted = counted.id;
    // F : lot vendu, archivé, puis vente annulée (M5 ne réactivait pas).
    await store.stock.recordExit(sale(archived.id, 10), NOW);
    await store.stock.updateLot({ lotId: archived.id, label: 'Archivé', note: null, hatchDate: null, archived: true }, NOW);
    ids.archived = archived.id;
    ids.sale = (await last(store)).id;
    // D : production corrigée avec une fin avancée (M5R date l’ajustement au 10/12 ; M5 le datait du 09/12).
    await reference(store);
    await reopen(store, 'ref');
    await store.hatching.change('ref', { kind: 'correctEnd', actualEnd: '2026-12-09', reason: 'Fin le 9' }, 'e', later);
    await store.hatching.change('ref', hatch(2, '2026-12-08'), 'h2', later);
    await store.hatching.change('ref', close(await store.hatching.load('ref'), 26, { actualEnd: '2026-12-09' }), 'c2', later);
    ids.production = (await lotOf(store, 'ref')).id;
    ids.adjust = (await last(store)).id;
    // G : vague « late » clôturée au 12/12 alors qu’une mortalité de stock est datée du 11/12.
    await reference(store, 'late');
    ids.late = (await lotOf(store, 'late')).id;
    ids.opened = opened.id;
  });
  const sql = f.connect();
  const frozen = (await sql.getFirstAsync("SELECT sql FROM sqlite_master WHERE name = 'stock_movement_frozen'")).sql;
  const closureFrozen = (await sql.getFirstAsync("SELECT sql FROM sqlite_master WHERE name = 'wave_closure_frozen'")).sql;
  await sql.execAsync('DROP TRIGGER stock_movement_frozen');
  await sql.execAsync('DROP TRIGGER wave_closure_frozen');
  await sql.runAsync("UPDATE stock_movements SET effective_date = '2026-12-09' WHERE id = ?", ids.adjust);
  await sql.runAsync("UPDATE wave_closures SET actual_end = '2026-12-12' WHERE id = 'late-c'");
  await sql.execAsync(frozen);
  await sql.execAsync(closureFrozen);
  await sql.runAsync(`INSERT INTO stock_movements(id,seq,lot_id,type,direction,quantity,effective_date,recorded_at,wave_id) VALUES ('legacy-death', 900, ?, 'mortality', -1, 3, '2026-12-11', ?, 'late')`, ids.late, then);
  await sql.runAsync(`INSERT INTO stock_movements(id,seq,lot_id,type,direction,quantity,effective_date,recorded_at,note,corrects_id) VALUES ('legacy-undo', 901, ?, 'correction', 1, 10, '2026-12-12', ?, 'Vente annulée', ?)`, ids.archived, then, ids.sale);
  // C : ajustement supplémentaire au-delà de l’écart constaté (M5 additionnait sans contrôle).
  await sql.runAsync(`INSERT INTO stock_movements(id,seq,lot_id,type,direction,quantity,effective_date,recorded_at,note,inventory_id) VALUES ('legacy-excess', 902, ?, 'adjust_out', -1, 5, '2026-12-13', ?, 'Recompte', ?)`, ids.counted, then, ids.inventory);
  // Retour au schéma 7 de M5 (sans les tables M5R).
  for (const name of ['stock_notices', 'stock_inventory_voids']) await sql.execAsync(`DROP TABLE ${name}`);
  await sql.execAsync('PRAGMA user_version = 7');
  return ids;
}

test('M5R-I : reprise d’une base M5 existante, signalements sans réécriture, export puis règles strictes', async (t) => {
  const f = fixture(t);
  const ids = await legacyDatabase(f);
  const sql = f.connect();
  const original = stable(await sql.getAllAsync('SELECT * FROM stock_movements ORDER BY seq'));
  await f.runtime()(async (store) => {
    assert.equal((await sql.getFirstAsync('PRAGMA user_version')).user_version, 9);
    // Mouvements, identifiants, dates et motifs d’origine intacts ; aucune correction supprimée.
    assert.deepEqual(stable(await sql.getAllAsync('SELECT * FROM stock_movements ORDER BY seq')), original);
    const stock = await store.stock.read();
    assert.deepEqual(stock.notices.map((n) => [n.kind, n.movementId ?? n.inventoryId ?? n.lotId, n.detail === null ? null : 'détail']).sort(), [
      ['archived_with_stock', ids.archived, 'détail'],
      ['inventory_excess', ids.inventory, null],
      ['movement_before_end', 'legacy-death', 'détail'],
      ['production_before_origin', ids.adjust, null],
    ].sort());
    assert.equal(stock.lots.find((lot) => lot.id === ids.archived).archivedAt, null, 'lot archivé non vide réactivé');
    assert.deepEqual((await store.stock.alerts()).filter((a) => a.kind === 'notice').length, 4);
    // L’historique hérité s’exporte et se restaure à l’identique.
    await roundTrip(t, store);
    // Décision explicite du propriétaire : le signalement reste, marqué comme vérifié.
    const notice = stock.notices.find((n) => n.kind === 'production_before_origin');
    await store.stock.acknowledgeNotice(notice.id, NOW);
    await assert.rejects(store.stock.acknowledgeNotice(notice.id, NOW), /déjà vérifié/);
    await assert.rejects(f.connect().runAsync('DELETE FROM stock_notices'), /ne peut pas être supprimé/);
    await assert.rejects(f.connect().runAsync("UPDATE stock_notices SET detail = 'x' WHERE kind = 'archived_with_stock'"), /marqué comme vérifié/);
    assert.equal((await store.stock.alerts()).filter((a) => a.kind === 'notice').length, 3);
    // Les nouvelles écritures restent strictes : la vague « late » ne peut pas être reclôturée au 12/12.
    await reopen(store, 'late');
    await assert.rejects(store.hatching.change('late', close(await store.hatching.load('late'), 28, { actualEnd: '2026-12-12' }), 'late-c2', later), /au plus tard le 11\/12\/2026/);
    // Régularisation explicite : le décès est corrigé dans le stock, la clôture redevient possible.
    await fix(store, 'legacy-death', null, 'Décès survenu pendant l’incubation');
    await store.hatching.change('late', close(await store.hatching.load('late'), 28, { actualEnd: '2026-12-12' }), 'late-c2', later);
    await roundTrip(t, store);
  });
  // Reprise idempotente : une seconde ouverture ne crée aucun signalement de plus.
  await f.runtime()(async (store) => {
    assert.equal((await store.stock.read()).notices.length, 4);
  });
});

test('M5R-I : sauvegarde M5 (modèle 6) et point de récupération M5 (version 5) repris comme une base M5', async (t) => {
  const f = fixture(t);
  const ids = await legacyDatabase(f);
  await f.runtime()(async (store) => {
    const current = await store.stock.read();
    // Fichier M5 reconstitué : colonnes du modèle 6, sans signalement, lot encore archivé.
    const file = JSON.parse(serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3'));
    const s = file.data.stock;
    const archivedAt = current.notices.find((n) => n.kind === 'archived_with_stock').detail;
    file.dataModelVersion = 6;
    delete s.notices;
    delete s.columns.notices;
    s.columns.inventories = s.columns.inventories.slice(0, 8);
    s.inventories = s.inventories.map((row) => row.slice(0, 8));
    s.lots.find((row) => row[0] === ids.archived)[col(s, 'lots', 'archivedAt')] = archivedAt;
    const decoded = deserializeBackup(JSON.stringify(file));
    assert.equal(decoded.dataModelVersion, 8);
    const before = await readSnapshot(store);
    assert.equal(prepareRestore(decoded, before).identical, true, 'même reprise que la migration SQLite');
    // Un fichier M5 au solde falsifié reste refusé.
    s.lots[0][col(s, 'lots', 'balance')] += 1;
    assert.throws(() => deserializeBackup(JSON.stringify(file)), /solde enregistré/);
    // Point de récupération M5 : stock sans signalements, repris à la lecture, puis restaurable.
    const legacy = { ...before.stock, notices: undefined, inventories: before.stock.inventories.map(({ voidedAt: _v, voidReason: _r, ...entry }) => entry),
      lots: before.stock.lots.map((lot) => lot.id === ids.archived ? { ...lot, archivedAt } : lot) };
    await f.connect().runAsync('INSERT OR REPLACE INTO recovery_checkpoint VALUES (1, ?)', JSON.stringify({
      version: 5, state: 'committed', createdAt: then, before: { ...before, stock: legacy },
    }));
    const point = await readRecoveryPoint(store);
    const byId = (list) => stable(list).sort((x, y) => x.id < y.id ? -1 : 1);
    assert.deepEqual(byId(point.before.stock.notices), byId(current.notices));
    const recovery = deserializeBackup(serializeBackup(toBackupData(point.before, false, true), '1.4.3', point.createdAt));
    assert.equal(prepareRestore(recovery, await readSnapshot(store)).identical, true);
    assert.equal(point.before[KEYS.history] !== null, true);
  });
});

test('M5R : validateur partagé — contrôle ciblé et complet identiques, reprise idempotente et sans effet sur un stock conforme', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([lotInput(5)], false, ACTIVATION);
    await reference(store);
    const data = await store.stock.read();
    const waves = (await readSnapshot(store)).hatching.map((cycle) => ({ id: cycle.waveId, speciesId: 'poule', closures: cycle.closures }));
    validateStock(data, waves, '2026-12-13');
    assert.deepEqual(adoptLegacyStock(data, waves), data, 'un stock conforme ne reçoit aucun signalement');
    assert.throws(() => validateStock(data, [], '2026-12-13'), /vague absente/);
  });
});

// ---- M5R-J : ajustement d’inventaire daté autrement que son inventaire ---------------------

/**
 * Base contenant un ajustement redaté comme le permettait M5 : inventaire du 10/12 (−2),
 * ajustement corrigé puis remplacé à l’identique, mais daté du 12/12. `schema` 7 : base M5 ;
 * 8 : base déjà reprise par le versionCode 22, qui ne signalait pas ce cas.
 * `extra(sql, ids)` ajoute des écritures héritées brutes.
 */
async function misdatedDatabase(f, schema, { observed = 8, redatedTo = '2026-12-12', extra = async () => {} } = {}) {
  const ids = {};
  await f.runtime()(async (store) => {
    await store.stock.initialize([lotInput(10)], false, ACTIVATION);
    ids.lot = (await store.stock.read()).lots[0].id;
    ids.inventory = (await store.stock.recordInventory({ speciesId: 'poule', lotId: ids.lot, countedOn: '2026-12-10', observed, note: 'Recompte', allocations: [] }, NOW)).id;
    ids.original = (await last(store)).id;
  });
  const sql = f.connect();
  const direction = observed > 10 ? 1 : -1;
  const quantity = Math.abs(observed - 10);
  await sql.runAsync(`INSERT INTO stock_movements(id,seq,lot_id,type,direction,quantity,effective_date,recorded_at,note,corrects_id)
    VALUES ('m5-undo', 900, ?, 'correction', ?, ?, '2026-12-10', ?, 'Date corrigée', ?)`, ids.lot, -direction, quantity, then, ids.original);
  await sql.runAsync(`INSERT INTO stock_movements(id,seq,lot_id,type,direction,quantity,effective_date,recorded_at,note,inventory_id)
    VALUES ('m5-redated', 901, ?, ?, ?, ?, ?, ?, 'Recompte', ?)`, ids.lot, direction > 0 ? 'adjust_in' : 'adjust_out', direction, quantity, redatedTo, then, ids.inventory);
  await extra(sql, ids);
  for (const name of ['stock_notice_frozen', 'stock_notice_kept']) await sql.execAsync(`DROP TRIGGER ${name}`);
  await sql.execAsync('DROP TABLE stock_notices');
  if (schema === 7) {
    await sql.execAsync('DROP TABLE stock_inventory_voids');
  } else {
    // Table des signalements telle que créée par la migration 8 (versionCode 22).
    const m8 = MIGRATIONS[7];
    await sql.execAsync(m8.slice(m8.indexOf('CREATE TABLE stock_notices'), m8.indexOf('CREATE TRIGGER stock_inventory_void_frozen')));
    await sql.execAsync(m8.slice(m8.indexOf('CREATE TRIGGER stock_notice_frozen')));
  }
  await sql.execAsync(`PRAGMA user_version = ${schema}`);
  return ids;
}
const lotBalanceAt = async (store, lotId, day) => balanceAt((await store.stock.read()).movements.filter((m) => m.lotId === lotId), day);

test('M5R-J : ajustement redaté par M5 — signalé à la migration (schémas 7 et 8), mouvements intacts, régularisation historisée et réexport', async (t) => {
  for (const schema of [7, 8]) {
    const f = fixture(t);
    const ids = await misdatedDatabase(f, schema);
    const sql = f.connect();
    const original = stable(await sql.getAllAsync('SELECT * FROM stock_movements ORDER BY seq'));
    await f.runtime()(async (store) => {
      assert.equal((await sql.getFirstAsync('PRAGMA user_version')).user_version, 9);
      // Mouvements, identifiants, dates et motifs d’origine intacts.
      assert.deepEqual(stable(await sql.getAllAsync('SELECT * FROM stock_movements ORDER BY seq')), original);
      // Constat reproduit : solde du jour compté inchangé alors que l’écart paraît traité…
      assert.equal(await lotBalanceAt(store, ids.lot, '2026-12-10'), 10);
      const view = await store.stock.inventory(ids.inventory);
      assert.equal(view.remaining, 0);
      assert.deepEqual(view.adjustments.map((m) => [m.id, m.corrected, m.misdated]), [[ids.original, true, false], ['m5-redated', false, true]]);
      // … désormais signalé explicitement, avec l’ajustement, son lot et son inventaire.
      const stock = await store.stock.read();
      assert.deepEqual(stable(stock.notices), [{
        id: 'adjustment_date:m5-redated', kind: 'adjustment_date', lotId: ids.lot, movementId: 'm5-redated', inventoryId: ids.inventory, detail: '2026-12-10', acknowledgedAt: null,
      }]);
      assert.deepEqual((await store.stock.alerts()).map((a) => [a.kind, a.notice, a.inventoryId, a.effectiveDate]), [['notice', 'adjustment_date', ids.inventory, '2026-12-12']]);
      // L’historique hérité reste exportable (modèle 8) et restaurable à l’identique.
      assert.equal((await roundTrip(t, store)).dataModelVersion, 8);
      // Il ne se valide pas tel quel, et un remplacement daté autrement reste refusé.
      await assert.rejects(store.stock.acknowledgeNotice('adjustment_date:m5-redated', NOW), /contredit la date de son inventaire/);
      await assert.rejects(fix(store, 'm5-redated', 2, 'Recompte', '2026-12-12'), /daté du jour de l’inventaire \(10\/12\/2026\)/);
      assert.deepEqual(stable(await sql.getAllAsync('SELECT * FROM stock_movements ORDER BY seq')), original, 'refus sans écriture');
      // Régularisation historisée : correction de l’ajustement hérité, remplacement au jour compté.
      await fix(store, 'm5-redated', 2, 'Ajustement redaté au jour de l’inventaire', '2026-12-10');
      assert.deepEqual((await movements(store)).slice(-3), ['adjust_out:-2@2026-12-12', 'correction:2@2026-12-12', 'adjust_out:-2@2026-12-10']);
      assert.equal(await lotBalanceAt(store, ids.lot, '2026-12-10'), 8);
      const after = await store.stock.read();
      assert.equal(after.notices[0].acknowledgedAt, NOW.toISOString(), 'signalement conservé, vérifié à la régularisation');
      assert.equal(inventoryRemaining(after.inventories[0], after.movements), 0);
      assert.equal((await store.stock.inventory(ids.inventory)).adjustments.some((m) => m.misdated), false);
      assert.deepEqual(await store.stock.alerts(), []);
      await roundTrip(t, store);
    });
    // Reprise idempotente.
    await f.runtime()(async (store) => assert.equal((await store.stock.read()).notices.length, 1));
  }
});

test('M5R-J : autre régularisation — constat annulé, et refus explicite quand la date juste rendrait le lot négatif', async (t) => {
  {
    const f = fixture(t);
    const ids = await misdatedDatabase(f, 8);
    await f.runtime()(async (store) => {
      await store.stock.voidInventory(ids.inventory, 'Comptage fait le 12/12, pas le 10/12', NOW);
      const stock = await store.stock.read();
      assert.equal(stock.notices[0].acknowledgedAt, NOW.toISOString());
      assert.equal(await lotBalanceAt(store, ids.lot, '2026-12-12'), 10);
      assert.deepEqual(await store.stock.alerts(), []);
      // Nouvel inventaire au bon jour : ajustement daté de ce jour.
      await store.stock.recordInventory({ speciesId: 'poule', lotId: ids.lot, countedOn: '2026-12-12', observed: 8, note: 'Recompte', allocations: [] }, NOW);
      assert.equal((await last(store)).effectiveDate, '2026-12-12');
      await roundTrip(t, store);
    });
  }
  // +2 constaté le 10/12, daté du 08/12 par M5, puis vente de 11 le 09/12 que seul ce +2 rendait possible.
  const f = fixture(t);
  const ids = await misdatedDatabase(f, 7, {
    observed: 12, redatedTo: '2026-12-08',
    extra: (sql, { lot }) => sql.runAsync(`INSERT INTO stock_movements(id,seq,lot_id,type,direction,quantity,effective_date,recorded_at)
      VALUES ('m5-sale', 902, ?, 'sale', -1, 11, '2026-12-09', ?)`, lot, then),
  });
  await f.runtime()(async (store) => {
    assert.deepEqual((await store.stock.read()).notices.map((n) => n.id), ['adjustment_date:m5-redated']);
    await roundTrip(t, store);
    const before = JSON.stringify(await store.stock.read());
    await assert.rejects(fix(store, 'm5-redated', 2, 'Redaté', '2026-12-10'), /négatif le 09\/12\/2026/);
    await assert.rejects(store.stock.voidInventory(ids.inventory, 'Faux', NOW), /négatif le 09\/12\/2026/);
    assert.equal(JSON.stringify(await store.stock.read()), before, 'refus sans écriture, signalement toujours ouvert');
    // Le propriétaire corrige d’abord la vente (9 poussins), puis redate l’ajustement.
    await fix(store, 'm5-sale', 9, 'Vente de 9', '2026-12-09');
    await fix(store, 'm5-redated', 2, 'Redaté', '2026-12-10');
    assert.equal(await lotBalanceAt(store, ids.lot, '2026-12-10'), 3);
    assert.deepEqual(await store.stock.alerts(), []);
    await roundTrip(t, store);
  });
});

test('M5R-J : nouvelles contradictions refusées (écriture, fichier modèle 8, validateur) ; sauvegarde modèle 7 et point de récupération version 6 repris', async (t) => {
  const f = fixture(t);
  await f.runtime()(async (store) => {
    await store.stock.initialize([lotInput(10), lotInput(5, 'B')], false, ACTIVATION);
    const [a, b] = (await store.stock.read()).lots;
    await store.stock.recordInventory({ speciesId: 'poule', lotId: a.id, countedOn: '2026-12-10', observed: 8, note: 'Recompte', allocations: [] }, NOW);
    const adjustment = await last(store);
    // Écriture : un ajustement ne peut pas être redaté, dans un sens ou dans l’autre.
    for (const day of ['2026-12-12', '2026-12-05']) await assert.rejects(fix(store, adjustment.id, 2, 'Recompte', day), /daté du jour de l’inventaire/);
    await fix(store, adjustment.id, 1, 'Un retrouvé', '2026-12-10');
    // Inventaire par espèce : chaque ajustement réparti est daté du jour compté.
    await store.stock.recordInventory({ speciesId: 'poule', lotId: null, countedOn: '2026-12-11', observed: 16, note: 'Deux en plus', allocations: [{ lotId: b.id, quantity: 2 }] }, NOW);
    assert.equal((await last(store)).effectiveDate, '2026-12-11');
    const replaced = (await store.stock.read()).movements.find((m) => m.type === 'adjust_out' && m.quantity === 1);
    const file = serializeBackup(toBackupData(await readSnapshot(store)), '1.4.3');
    // Fichier modèle 8 : la contradiction non signalée est refusée.
    assert.throws(tampered(file, (stock) => {
      stock.movements.find((row) => row[0] === replaced.id)[col(stock, 'movements', 'effectiveDate')] = '2026-12-12';
    }), /ajustement daté autrement que son inventaire/);
    // Fichier modèle 7 (versionCode 22) : lu, la contradiction est signalée comme pour une base.
    const value = JSON.parse(file);
    value.dataModelVersion = 7;
    value.data.stock.movements.find((row) => row[0] === replaced.id)[col(value.data.stock, 'movements', 'effectiveDate')] = '2026-12-12';
    const decoded = deserializeBackup(JSON.stringify(value));
    assert.equal(decoded.dataModelVersion, 8);
    const notices = decoded.data.stock.notices;
    assert.deepEqual(notices.map((row) => [row[0], row[5]]), [[`adjustment_date:${replaced.id}`, '2026-12-10']]);
    // Un modèle 7 conforme est relu à l’identique.
    const clean = JSON.parse(file);
    clean.dataModelVersion = 7;
    assert.equal(prepareRestore(deserializeBackup(JSON.stringify(clean)), await readSnapshot(store)).identical, true);
    // Restauration réelle du fichier modèle 7 signalé, puis réexport identique.
    const target = fixture(t);
    await target.runtime()(async (other) => {
      const before = await readSnapshot(other);
      await restoreConfirmedData(other, prepareRestore(decoded, before), before, async () => {});
      // Écart restant de −1 (C1) et ajustement daté autrement : deux alertes distinctes.
      assert.deepEqual((await other.stock.alerts()).map((alert) => alert.notice ?? alert.kind), ['inventory', 'adjustment_date']);
      const again = await exported(other);
      assert.equal(F.portableRevision(again.data), F.portableRevision(decoded.data));
      // Point de récupération version 6 (versionCode 22) du même stock, sans signalement : repris à la lecture.
      const snapshot = await readSnapshot(other);
      await target.connect().runAsync('INSERT OR REPLACE INTO recovery_checkpoint VALUES (1, ?)', JSON.stringify({
        version: 6, state: 'committed', createdAt: then, before: { ...snapshot, stock: { ...snapshot.stock, notices: [] } },
      }));
      const point = await readRecoveryPoint(other);
      assert.deepEqual(stable(point.before.stock.notices), stable(snapshot.stock.notices));
      const recovery = deserializeBackup(serializeBackup(toBackupData(point.before, false, true), '1.4.3', point.createdAt));
      assert.equal(prepareRestore(recovery, snapshot).identical, true);
      // Un point version 7 n’est pas repris : la même contradiction non signalée est refusée à l’export.
      await target.connect().runAsync('INSERT OR REPLACE INTO recovery_checkpoint VALUES (1, ?)', JSON.stringify({
        version: 7, state: 'committed', createdAt: then, before: { ...snapshot, stock: { ...snapshot.stock, notices: [] } },
      }));
      const strict = await readRecoveryPoint(other);
      assert.throws(() => serializeBackup(toBackupData(strict.before, false, true), '1.4.3', strict.createdAt), /ajustement daté autrement que son inventaire/);
    });
    // Validateur partagé : signalement exigé, et il doit désigner l’ajustement et son inventaire.
    const data = await store.stock.read();
    const waves = [];
    const misdated = { ...data, movements: data.movements.map((m) => m.id === replaced.id ? { ...m, effectiveDate: '2026-12-12' } : m) };
    assert.throws(() => validateStock(misdated, waves, '2026-12-13'), /ajustement daté autrement que son inventaire/);
    const adopted = adoptLegacyStock(misdated, waves);
    validateStock(adopted, waves, '2026-12-13');
    const notice = adopted.notices[0];
    const otherInventory = data.inventories.find((entry) => entry.id !== notice.inventoryId).id;
    assert.throws(() => validateStock({ ...adopted, notices: [{ ...notice, inventoryId: otherInventory }] }, waves, '2026-12-13'), /signalement hérité/);
    assert.throws(() => validateStock({ ...adopted, notices: [{ ...notice, inventoryId: null }] }, waves, '2026-12-13'), /signalement hérité/);
    assert.deepEqual(adoptLegacyStock(adopted, waves), adopted, 'reprise idempotente');
  });
});

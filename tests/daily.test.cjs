const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const { after, test } = require('node:test');
const ts = require('typescript');

// Moteur des actions quotidiennes et filtres de « Mes vagues » (M4UX) : modules purs.
const previous = require.extensions['.ts'];
const load = Module._load;
require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true }, fileName: filename,
  });
  module._compile(outputText, filename);
};
Module._load = function (request, parent, ...args) {
  if (request === '@react-native-async-storage/async-storage' || request === 'expo-sqlite' || request === 'react-native') return {};
  return load.call(this, request, parent, ...args);
};
const { dailyDashboard, waveOperations } = require('../src/lib/dailyActions');
const { DEFAULT_FILTER, filterWaves, isDefaultFilter, normalize, periodBounds, speciesInHistory, yearIndex } = require('../src/lib/waveFilters');
const { sortWaves } = require('../src/lib/storage');
after(() => {
  require.extensions['.ts'] = previous;
  Module._load = load;
});

const at = '2026-12-01T08:00:00.000Z';
function wave(id, key, speciesId = 'poule', extra = {}) {
  const [year, month, day] = key.split('-').map(Number);
  const days = { poule: { mirage1: 7, mirage2: 14, eclosoir: 18, eclosion: 21 }, 'caille-japonaise': { mirage1: 5, mirage2: 11, eclosoir: 14, eclosion: 17 } }[speciesId];
  const until = speciesId === 'caille-japonaise' ? { mirage1: 7, eclosoir: 15, eclosion: 18 } : undefined;
  return { id, key, j0: { year, month, day }, speciesId, days, until, addedAt: at, destination: 'local', events: [], sync: 'local', initialEggCount: 20, ...extra };
}
const assessment = (stage, occurredAt, qualifyingCount = 18) => ({ id: `${stage}-${occurredAt}`, stage, occurredAt, qualifyingCount, note: null, createdAt: at, updatedAt: at });
const hatch = (occurredAt, alive, id = `h-${occurredAt}`) => ({ id, occurredAt, minute: null, alive, dead: 0, afterTransfer: false, note: null, createdAt: at, updatedAt: at });
const transfer = (occurredAt, count = null) => ({ occurredAt, mode: count === null ? 'same_equipment' : 'physical', count, note: null, createdAt: at, updatedAt: at });
const closure = (id, actualEnd, extra = {}) => ({
  id, actualEnd, zeroConfirmed: false, nonHatched: null, note: null, closedAt: at, reopenedAt: null, reopenNote: null,
  completeness: 'incomplete', snapshot: null, endCorrection: null, ...extra,
});
const tracking = (initialEggCount = 20, assessments = []) => ({ initialEggCount, assessments, discards: [], observations: [] });
const cycle = (extra = {}) => ({ transfer: null, events: [], mortalities: [], closures: [], ...extra });
function data(waves, records = {}, cycles = {}) {
  return {
    waves: sortWaves(waves),
    tracking: Object.entries(records).map(([waveId, assessments]) => ({ waveId, assessments, discards: [], observations: [] })),
    hatching: Object.entries(cycles).map(([waveId, value]) => ({ waveId, ...cycle(value) })),
  };
}
const kinds = (actions) => actions.map((action) => `${action.waveId}:${action.kind}:${action.tone}`);
const status = (ops) => Object.fromEntries(ops.steps.map((step) => [step.key, step.status]));

test('M4UX : tâches du jour, prochaines étapes et deux vagues identiques jamais fusionnées', () => {
  // Deux lots de poule mis en incubation le même jour : deux tâches distinctes.
  const board = dailyDashboard(data([wave('a', '2026-12-09'), wave('b', '2026-12-09'), wave('c', '2026-12-12')]), '2026-12-16');
  assert.deepEqual(kinds(board.todayActions), ['a:mirage1:normal', 'b:mirage1:normal']);
  assert.deepEqual(board.todayActions.map((action) => action.id), ['a:mirage1', 'b:mirage1']);
  assert.deepEqual(board.todayActions[0].target, { section: 'incubation', focus: 'mirage1' });
  assert.equal(board.todayActions[0].status, 'today');
  assert.deepEqual(board.attention, []);
  assert.equal(board.open, 3);
  // Prochains jours (7 jours) : Mirage 1 de « c » dans 3 jours, Mirage 2 de « a » et « b » dans 7 jours.
  assert.deepEqual(board.upcoming.map((step) => `${step.waveId}:${step.key}:${step.inDays}`), ['c:mirage1:3', 'a:mirage2:7', 'b:mirage2:7']);
  assert.equal(board.byWave.get('c').next.key, 'mirage1');
  assert.equal(board.byWave.get('a').day, 7);
});

test('M4UX : fenêtres d’incubation, premier jour, fenêtre en cours, retard puis étape suivante engagée', () => {
  // Caille du Japon : Mirage 1 J5–7, Mirage 2 J11.
  const lot = wave('q', '2026-12-10', 'caille-japonaise');
  const ops = (today) => waveOperations(lot, tracking(), cycle(), today);
  assert.equal(status(ops('2026-12-14')).mirage1, 'upcoming');
  assert.equal(status(ops('2026-12-15')).mirage1, 'today');
  assert.equal(status(ops('2026-12-16')).mirage1, 'window');
  assert.equal(status(ops('2026-12-17')).mirage1, 'window');
  assert.deepEqual(ops('2026-12-17').actions.map((a) => [a.kind, a.section]), [['mirage1', 'today']]);
  // Date prévue dépassée sans résultat : opération toujours possible, signalée en retard (pas comme faite).
  const late = ops('2026-12-18');
  assert.equal(status(late).mirage1, 'overdue');
  assert.deepEqual(late.actions.map((a) => [a.kind, a.section, a.tone]), [['mirage1', 'attention', 'urgent']]);
  // Le jour du Mirage 2, le Mirage 1 ne peut plus être réalisé : information historique à vérifier.
  const second = ops('2026-12-21');
  assert.deepEqual(status(second), { mirage1: 'missed', mirage2: 'today', eclosoir: 'upcoming', eclosion: 'upcoming' });
  assert.deepEqual(second.actions.map((a) => [a.kind, a.section, a.tone, a.reason]),
    [['missing_mirage1', 'attention', 'info', 'window'], ['mirage2', 'today', 'normal', null]]);
});

test('M4UX : étapes déjà enregistrées, aucune tâche restante pour elles', () => {
  const lot = wave('r', '2026-12-01');
  const done = waveOperations(lot, tracking(20, [assessment('mirage1', '2026-12-08'), assessment('mirage2', '2026-12-15', 16)]), cycle(), '2026-12-16');
  assert.deepEqual(status(done), { mirage1: 'recorded', mirage2: 'recorded', eclosoir: 'upcoming', eclosion: 'upcoming' });
  assert.deepEqual(done.actions, []);
  assert.equal(done.next.key, 'eclosoir');
  // Mise en éclosoir enregistrée (sans transfert physique) le jour prévu : plus de tâche de transfert.
  const moved = waveOperations(lot, tracking(20, [assessment('mirage1', '2026-12-08')]), cycle({ transfer: transfer('2026-12-19') }), '2026-12-19');
  assert.equal(status(moved).eclosoir, 'recorded');
  assert.ok(!moved.actions.some((a) => a.kind === 'transfer'));
  // Mirage 2 manquant après la mise en éclosoir : historique, pas un mirage à faire physiquement.
  assert.deepEqual(moved.actions.map((a) => [a.kind, a.reason]), [['missing_mirage2', 'transferred']]);
});

test('M4UX : mirage non renseigné après le début des éclosions signalé à vérifier, jamais à effectuer', () => {
  const lot = wave('h', '2026-11-25');
  const ops = waveOperations(lot, tracking(), cycle({ events: [hatch('2026-12-15', 3)] }), '2026-12-16');
  assert.deepEqual(status(ops), { mirage1: 'missed', mirage2: 'missed', eclosoir: 'missed', eclosion: 'in_progress' });
  const todo = ops.actions.filter((a) => a.section === 'today').map((a) => a.kind);
  assert.deepEqual(todo, ['hatch']);
  const checks = ops.actions.filter((a) => a.section === 'attention');
  assert.deepEqual(checks.map((a) => [a.kind, a.tone, a.reason]).sort(),
    [['missing_mirage1', 'info', 'hatched'], ['missing_mirage2', 'info', 'hatched'], ['missing_transfer', 'info', 'hatched']]);
  assert.ok(!ops.actions.some((a) => a.kind === 'mirage1' || a.kind === 'mirage2'));
  // Même avant la fenêtre théorique : une éclosion précoce rend le mirage impossible.
  const early = waveOperations(wave('e', '2026-12-10'), tracking(), cycle({ events: [hatch('2026-12-15', 1)] }), '2026-12-16');
  assert.equal(status(early).mirage1, 'missed');
});

test('M4UX : éclosions en cours, premier relevé non terminal, bilan à clôturer et fenêtre dépassée', () => {
  const lot = wave('x', '2026-11-25');
  // Premier relevé : l’éclosion n’est pas terminée, la surveillance continue.
  const first = waveOperations(lot, tracking(20, [assessment('mirage1', '2026-12-02')]), cycle({ transfer: transfer('2026-12-13'), events: [hatch('2026-12-16', 4)] }), '2026-12-16');
  assert.equal(first.state, 'hatching');
  assert.equal(status(first).eclosion, 'in_progress');
  assert.deepEqual(first.actions.filter((a) => a.section === 'today').map((a) => [a.kind, a.target.focus]), [['hatch', 'hatch']]);
  // Tous les œufs comptés (20 éclos sur 20) : bilan de clôture à renseigner, plus de surveillance.
  const all = waveOperations(lot, tracking(20, [assessment('mirage1', '2026-12-02')]), cycle({ transfer: transfer('2026-12-13'), events: [hatch('2026-12-16', 20)] }), '2026-12-16');
  assert.equal(all.state, 'to_close');
  assert.deepEqual(all.actions.filter((a) => a.section === 'today').map((a) => [a.kind, a.target.focus]), [['close', 'close']]);
  // Fenêtre d’éclosion dépassée sans aucun relevé : rien n’est supposé éclos, ni zéro confirmé.
  const silent = waveOperations(lot, tracking(), cycle({ transfer: transfer('2026-12-13') }), '2026-12-18');
  assert.equal(status(silent).eclosion, 'overdue');
  const close = silent.actions.find((a) => a.kind === 'close');
  assert.deepEqual([close.section, close.tone, close.target.focus], ['attention', 'urgent', 'hatch']);
  // Longtemps après la fenêtre, une clôture jamais faite devient une vérification historique.
  const stale = waveOperations(lot, tracking(), cycle({ transfer: transfer('2026-12-13'), events: [hatch('2026-12-16', 5)] }), '2027-01-30');
  assert.deepEqual(stale.actions.filter((a) => a.kind === 'close').map((a) => [a.section, a.tone]), [['attention', 'info']]);
  const graced = waveOperations(lot, tracking(), cycle({ transfer: transfer('2026-12-13'), events: [hatch('2026-12-16', 5)] }), '2026-12-23');
  assert.deepEqual(graced.actions.filter((a) => a.kind === 'close').map((a) => a.tone), ['urgent']);
  // Avec des éclosions mais encore des œufs à classer après la fenêtre : clôture en attente.
  const pending = waveOperations(lot, tracking(), cycle({ transfer: transfer('2026-12-13'), events: [hatch('2026-12-16', 5)] }), '2026-12-18');
  assert.deepEqual(pending.actions.filter((a) => a.kind === 'close').map((a) => [a.section, a.target.focus]), [['attention', 'close']]);
});

test('M4UX : vague clôturée sans tâche, réouverture réévaluée sans opération biologiquement dépassée', () => {
  const lot = wave('z', '2026-11-20');
  const closedCycle = { transfer: transfer('2026-12-08'), events: [hatch('2026-12-11', 15)], closures: [closure('c1', '2026-12-12')] };
  const board = dailyDashboard(data([{ ...lot, closed: true }], {}, { z: closedCycle }), '2026-12-16');
  assert.deepEqual([board.attention, board.todayActions, board.upcoming, board.open], [[], [], [], 0]);
  const ops = board.byWave.get('z');
  assert.deepEqual([ops.state, ops.next, ops.progress], ['closed', null, 1]);
  assert.deepEqual(status(ops), { mirage1: 'closed', mirage2: 'closed', eclosoir: 'recorded', eclosion: 'recorded' });
  // Réouverture : la clôture redevient à faire ; les mirages restent des informations historiques.
  const reopened = { ...closedCycle, closures: [closure('c1', '2026-12-12', { reopenedAt: at, reopenNote: 'Corriger les vivants' })] };
  const again = dailyDashboard(data([lot], {}, { z: reopened }), '2026-12-16');
  const zOps = again.byWave.get('z');
  assert.equal(zOps.reopened, true);
  assert.equal(again.open, 1);
  assert.deepEqual(again.todayActions, []);
  assert.deepEqual(kinds(again.attention), ['z:close:urgent', 'z:missing_mirage1:info', 'z:missing_mirage2:info']);
});

test('M4UX : changement de date locale, même données, tâches réévaluées sans résultat supposé', () => {
  const set = data([wave('d', '2026-12-09')]);
  assert.deepEqual(kinds(dailyDashboard(set, '2026-12-15').todayActions), []);
  assert.deepEqual(dailyDashboard(set, '2026-12-15').upcoming.map((s) => `${s.key}:${s.inDays}`), ['mirage1:1', 'mirage2:8'].slice(0, 1));
  assert.deepEqual(kinds(dailyDashboard(set, '2026-12-16').todayActions), ['d:mirage1:normal']);
  // Lendemain sans saisie : la tâche n’a pas disparu, elle passe en retard.
  assert.deepEqual(kinds(dailyDashboard(set, '2026-12-17').attention), ['d:mirage1:urgent']);
  // Changement d’année : les fenêtres se calculent en jours civils.
  const newYear = data([wave('y', '2026-12-25')]);
  assert.deepEqual(dailyDashboard(newYear, '2027-01-01').todayActions.map((a) => [a.kind, a.from]), [['mirage1', '2027-01-01']]);
});

test('M4UX : historique de 1 000 vagues calculé en une passe, tâches bornées et identifiants stables', () => {
  const waves = Array.from({ length: 1000 }, (_, i) => {
    const day = new Date(Date.UTC(2024, 0, 3 + i));
    return wave(`p-${i}`, day.toISOString().slice(0, 10), i % 3 ? 'poule' : 'caille-japonaise', i < 900 ? { closed: true } : {});
  });
  const cycles = Object.fromEntries(waves.filter((w) => w.closed).map((w) => [w.id, { closures: [closure(`${w.id}-c`, w.key)], events: [] }]));
  const started = Date.now();
  const board = dailyDashboard(data(waves, {}, cycles), '2026-12-16');
  const elapsed = Date.now() - started;
  assert.equal(board.byWave.size, 1000);
  assert.equal(board.open, 100);
  const ids = [...board.attention, ...board.todayActions].map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(board.attention.every((a) => !waves.find((w) => w.id === a.waveId).closed));
  assert.ok(elapsed < 2000, `calcul trop long : ${elapsed} ms`);
});

test('M4UX : filtres combinés, recherche d’une vague ancienne et saut direct vers 2024', () => {
  const waves = sortWaves(Array.from({ length: 1000 }, (_, i) => {
    const day = new Date(Date.UTC(2024, 0, 3 + i));
    return wave(`f-${i}`, day.toISOString().slice(0, 10), i % 4 ? 'poule' : 'caille-japonaise', i % 2 ? { closed: true } : {});
  }));
  // Par défaut : vagues en cours, de la plus récente à la plus ancienne.
  const open = filterWaves(waves, DEFAULT_FILTER);
  assert.equal(open.length, 500);
  assert.ok(open.every((w) => !w.closed));
  assert.ok(open[0].key > open[1].key);
  assert.ok(isDefaultFilter(DEFAULT_FILTER));
  // Clôturées + espèce + mois de mars 2024, tri croissant.
  const march = filterWaves(waves, { ...DEFAULT_FILTER, status: 'closed', speciesId: 'poule', period: { kind: 'month', year: 2024, month: 3 }, sort: 'asc' });
  assert.ok(march.length > 0);
  assert.ok(march.every((w) => w.closed && w.speciesId === 'poule' && w.key.startsWith('2024-03')));
  assert.ok(march[0].key < march.at(-1).key);
  assert.equal(isDefaultFilter({ ...DEFAULT_FILTER, speciesId: 'poule' }), false);
  // Date J0 précise et période personnalisée inversée.
  assert.deepEqual(filterWaves(waves, { ...DEFAULT_FILTER, status: 'all', period: { kind: 'day', date: '2024-01-03' } }).map((w) => w.id), ['f-0']);
  assert.deepEqual(periodBounds({ kind: 'range', from: '2024-02-10', to: '2024-02-01' }), { from: '2024-02-01', to: '2024-02-10' });
  // Recherche tolérante (accents, casse) sur les informations de la vague : la plus ancienne vague est retrouvée.
  const texts = new Map();
  const found = filterWaves(waves, { ...DEFAULT_FILTER, status: 'all', query: '03/01/2024 POULE' }, undefined, texts);
  assert.deepEqual(found.map((w) => w.id), []);
  assert.deepEqual(filterWaves(waves, { ...DEFAULT_FILTER, status: 'all', query: '03/01/2024 caille' }, undefined, texts).map((w) => w.id), ['f-0']);
  assert.deepEqual(filterWaves(waves, { ...DEFAULT_FILTER, status: 'all', query: 'mercredi 3 janvier 2024' }, undefined, texts).map((w) => w.id), ['f-0']);
  assert.deepEqual(filterWaves(waves, { ...DEFAULT_FILTER, status: 'all', query: '31 janv 2024' }, undefined, texts).map((w) => w.id), ['f-28']);
  assert.equal(filterWaves(waves, { ...DEFAULT_FILTER, status: 'all', query: '2024' }, undefined, texts).length, 364);
  assert.equal(normalize('Clôturée Éclosion'), 'cloturee eclosion');
  assert.equal(filterWaves(waves, { ...DEFAULT_FILTER, status: 'closed', query: 'en cours' }, undefined, texts).length, 0);
  // Interventions seulement.
  assert.deepEqual(filterWaves(waves, { ...DEFAULT_FILTER, status: 'all', attention: true }, new Set(['f-2'])).map((w) => w.id), ['f-2']);
  // Navigation temporelle : 2024 atteint sans parcourir 2026 et 2025.
  const years = yearIndex(filterWaves(waves, { ...DEFAULT_FILTER, status: 'all' }));
  assert.deepEqual(years.map((y) => y.year), [2026, 2025, 2024]);
  const y2024 = years.find((y) => y.year === 2024);
  assert.equal(y2024.count, 364);
  assert.equal(y2024.index, 1000 - 364);
  assert.deepEqual(speciesInHistory(waves), ['poule', 'caille-japonaise']);
});

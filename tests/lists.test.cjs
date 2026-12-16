const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');

// Modules purs (sans React Native) de la liste virtualisée et des brouillons de cartes (M4R).
const previous = require.extensions['.ts'];
require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true }, fileName: filename,
  });
  module._compile(outputText, filename);
};
const { createLayoutCache, estimateHeight, itemLayouts, waveIndex, FALLBACK_ITEM_HEIGHT } = require('../src/lib/waveList');
const { clearDrafts, draftKeys, hasDraft, readDraft, writeDraft } = require('../src/lib/drafts');
require.extensions['.ts'] = previous;

const waves = Array.from({ length: 1000 }, (_, i) => ({ id: `w-${i}` }));

test('M4R : une vague non montée est retrouvée par son identifiant stable, même en fin d’historique', () => {
  assert.equal(waveIndex(waves, 'w-0'), 0);
  assert.equal(waveIndex(waves, 'w-999'), 999);
  assert.equal(waveIndex(waves, 'supprimée'), -1);
  // L’ordre affiché est celui de l’historique : l’index suit une suppression.
  assert.equal(waveIndex(waves.filter((wave) => wave.id !== 'w-10'), 'w-999'), 998);
});

test('M4R : positions de 1 000 cartes à hauteurs variables, cartes jamais affichées estimées', () => {
  // Rien de mesuré : hauteur par défaut, jamais NaN ni négative.
  assert.equal(estimateHeight([]), FALLBACK_ITEM_HEIGHT);
  assert.equal(estimateHeight([0, Number.NaN, -3]), FALLBACK_ITEM_HEIGHT);
  // Médiane : quelques cartes dépliées ne faussent pas l’estimation.
  assert.equal(estimateHeight([150, 150, 152, 900, 1400]), 152);
  const ids = waves.map((wave) => wave.id);
  const heights = new Map([['w-0', 150], ['w-1', 900], ['w-2', 150]]);
  const { lengths, offsets, estimate } = itemLayouts(ids, heights, 1000);
  assert.equal(estimate, 150);
  assert.deepEqual(offsets.slice(0, 4), [1000, 1150, 2050, 2200]);
  assert.equal(lengths[1], 900);
  // La dernière vague a une position atteignable (en-tête + hauteurs connues + estimations).
  assert.equal(offsets[999], 1000 + 150 + 900 + 150 + 996 * 150);
  for (let i = 1; i < offsets.length; i++) assert.ok(offsets[i] > offsets[i - 1]);
});

test('M4R : cache des hauteurs, mesure, dépliage, suppression et nouvel historique', () => {
  const cache = createLayoutCache();
  const list = waves.slice(0, 5);
  cache.measureHeader(800);
  for (const wave of list) cache.measure(wave.id, 150);
  assert.deepEqual(cache.layout(list, 4), { length: 150, offset: 800 + 4 * 150, index: 4 });
  // Une carte dépliée plus haute décale les suivantes.
  cache.measure('w-1', 600);
  assert.equal(cache.layout(list, 4).offset, 800 + 3 * 150 + 600);
  // Un nouveau tableau (vague supprimée) recalcule les positions ; la hauteur oubliée n’est plus utilisée.
  cache.forget('w-1');
  const after = list.filter((wave) => wave.id !== 'w-1');
  assert.deepEqual(cache.layout(after, 3), { length: 150, offset: 800 + 3 * 150, index: 3 });
});

test('M4R : brouillon d’une carte démontée retrouvé au remontage, abandonné à la validation ou à la suppression', () => {
  clearDrafts();
  // Saisie en cours dans la carte w-1, qui sort de la fenêtre de rendu.
  writeDraft('w-1/hatching/editor', { kind: 'hatch' });
  writeDraft('w-1/hatching/form/amount', '12');
  writeDraft('w-1/hatching/form/note', 'Deux poussins faibles');
  writeDraft('w-11/hatching/form/amount', '3');
  writeDraft('w-1/tracking/history', true);
  // Remontage : les valeurs sont relues telles quelles.
  assert.equal(readDraft('w-1/hatching/form/amount'), '12');
  assert.deepEqual(readDraft('w-1/hatching/editor'), { kind: 'hatch' });
  // Fermer ou valider l’éditeur efface ses champs, pas ceux d’une autre vague au préfixe voisin.
  clearDrafts('w-1/hatching/form/');
  assert.equal(hasDraft('w-1/hatching/form/amount'), false);
  assert.equal(readDraft('w-11/hatching/form/amount'), '3');
  assert.equal(hasDraft('w-1/hatching/editor'), true);
  // Suppression de la vague : tous ses brouillons ; restauration : tous les brouillons.
  clearDrafts('w-1/');
  assert.deepEqual(draftKeys('w-1/'), []);
  assert.deepEqual(draftKeys(), ['w-11/hatching/form/amount']);
  clearDrafts();
  assert.deepEqual(draftKeys(), []);
});

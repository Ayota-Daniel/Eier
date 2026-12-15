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
const { MAX_SCROLL_ATTEMPTS, scrollRetry, waveIndex } = require('../src/lib/waveList');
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

test('M4R : échec de scrollToIndex, position estimée puis nouveaux essais en nombre limité', () => {
  let attempt = 0;
  const offsets = [];
  for (;;) {
    const next = scrollRetry({ index: 999, averageItemLength: 286.5, highestMeasuredFrameIndex: 6 }, attempt++);
    offsets.push(next.offset);
    if (!next.retry) break;
  }
  assert.equal(offsets.length, MAX_SCROLL_ATTEMPTS);
  assert.equal(offsets[0], 286.5 * 999);
  // Hauteurs encore inconnues : hauteur par défaut, jamais NaN ni négatif.
  for (const average of [0, Number.NaN, -5, Infinity]) {
    const { offset } = scrollRetry({ index: 3, averageItemLength: average }, 0);
    assert.ok(Number.isFinite(offset) && offset > 0);
  }
  assert.equal(scrollRetry({ index: 0, averageItemLength: 300 }, 0).offset, 0);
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

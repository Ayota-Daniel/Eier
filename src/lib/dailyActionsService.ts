import { readProductionData } from './analytics';
import { dailyDashboard } from './dailyActions';
import { withStorage } from './persistence';
import type { KeyValueStore } from './persistenceCore';
import { recetteDelay, recetteFault } from './recetteFaults';
import { trackingToday } from './tracking';

export type StockAttention = { pending: number; decisions: number; inventories: number; notices: number };

/**
 * Lit vagues, suivi et éclosions dans une seule opération de stockage (sans écriture), puis
 * calcule les actions du jour. Les vagues lues servent aussi d’historique partagé : une seule
 * lecture SQLite actualise à la fois les cartes, la recherche, les en-têtes et les tâches.
 * Lecture et calcul sont mesurés séparément.
 */
export async function readDailyActions(store: KeyValueStore, today: string) {
  const started = Date.now();
  const data = await readProductionData(store);
  const read = Date.now();
  const board = dailyDashboard(data, today);
  // M5 : interventions de stock (rapprochements), dans la même opération de stockage et
  // séparées des tâches d’incubation. Aucun rappel de stock n’est créé.
  const alerts = (await store.stock?.alerts()) ?? [];
  const stock = {
    pending: alerts.filter((alert) => alert.kind === 'pending').length,
    decisions: alerts.filter((alert) => alert.kind === 'decision').length,
    inventories: alerts.filter((alert) => alert.kind === 'inventory').length,
    notices: alerts.filter((alert) => alert.kind === 'notice').length,
  };
  return { board, stock, history: data.waves, readMs: read - started, computeMs: Date.now() - read, waves: data.waves.length };
}

export async function loadDailyActions(today: string = trackingToday()) {
  await recetteDelay();
  recetteFault('actions');
  const result = await withStorage((store) => readDailyActions(store, today));
  // Mesure de recette (logcat, balise ReactNativeJS) : lecture SQLite et calcul des tâches.
  console.log(`[EierPerf] actions waves=${result.waves} read=${result.readMs}ms compute=${result.computeMs}ms`);
  return result;
}

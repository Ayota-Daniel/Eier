import { readProductionData } from './analytics';
import { dailyDashboard } from './dailyActions';
import { withStorage } from './persistence';
import { trackingToday } from './tracking';

/**
 * Lit vagues, suivi et éclosions en une seule opération de stockage (sans écriture),
 * puis calcule les actions du jour. Lecture et calcul sont mesurés séparément.
 */
export async function loadDailyActions(now = new Date()) {
  const started = Date.now();
  const data = await withStorage(readProductionData);
  const read = Date.now();
  const board = dailyDashboard(data, trackingToday(now));
  const computed = Date.now();
  const timings = { readMs: read - started, computeMs: computed - read, waves: data.waves.length };
  // Mesure de recette (logcat, balise ReactNativeJS) : lecture SQLite et calcul des tâches.
  console.log(`[EierPerf] actions waves=${timings.waves} read=${timings.readMs}ms compute=${timings.computeMs}ms`);
  return { board, ...timings };
}

import { productionResults, readProductionData } from './analytics';
import { withStorage } from './persistence';
import { recetteFault } from './recetteFaults';
import { trackingToday } from './tracking';

/** Lit les vagues, le suivi et les éclosions dans une seule opération de stockage, sans écriture. */
export async function loadProductionResults(now = new Date()) {
  const started = Date.now();
  recetteFault('stats');
  const data = await withStorage(readProductionData);
  const today = trackingToday(now);
  const results = productionResults(data, today);
  return { results, today, elapsedMs: Date.now() - started };
}

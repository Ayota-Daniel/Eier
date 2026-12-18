/**
 * Accès au stock de poussins (M5) depuis l’interface : chaque opération passe par la file
 * SQLite commune et le service métier du dépôt. Après une écriture, l’appelant signale le
 * changement (`dataChanged`) pour que l’accueil, les vagues et les statistiques se relisent.
 */
import { withStorage } from './persistence';
import { recetteFault } from './recetteFaults';
import type { CorrectionInput, EntryInput, ExitInput, InventoryInput, LotInfoInput, OpeningLotInput, StockRepository } from './sqlite/stock';

function repository(store: { stock?: StockRepository }): StockRepository {
  if (!store.stock) throw new Error('Le stock est indisponible.');
  return store.stock;
}

export function loadStockOverview() {
  return withStorage(async (store) => {
    recetteFault('stock');
    const started = Date.now();
    const result = await repository(store).overview();
    console.log(`[EierPerf] stock ${result.lots.length} lots ${Date.now() - started} ms`);
    return result;
  });
}

export const loadMovement = (id: string) => withStorage((store) => repository(store).movement(id));
export const loadInventory = (id: string) => withStorage((store) => repository(store).inventory(id));
export const loadLot = (id: string) => withStorage((store) => repository(store).lot(id));
export const loadWaveStock = (waveId: string) => withStorage((store) => repository(store).waveStock(waveId));
export const loadJournal = (options: Parameters<StockRepository['journal']>[0]) => withStorage((store) => repository(store).journal(options));
export const loadStockFlows = (range: { from: string | null; to: string | null }) => withStorage(async (store) => {
  recetteFault('stats');
  return repository(store).flows(range);
});
export const loadInventoryContext = (speciesId: string, lotId: string | null, day: string) =>
  withStorage((store) => repository(store).theoretical(speciesId, lotId, day));
export const loadSetupContext = () => withStorage((store) => repository(store).setupContext());

export const initializeStock = (lots: OpeningLotInput[], confirmZero: boolean) => withStorage((store) => repository(store).initialize(lots, confirmZero));
export const recordEntry = (input: EntryInput) => withStorage((store) => repository(store).recordEntry(input));
export const recordExit = (input: ExitInput) => withStorage((store) => repository(store).recordExit(input));
export const correctMovement = (input: CorrectionInput) => withStorage((store) => repository(store).correct(input));
export const recordInventory = (input: InventoryInput) => withStorage((store) => repository(store).recordInventory(input));
export const resolveInventory = (id: string, allocations: { lotId: string; quantity: number }[]) =>
  withStorage((store) => repository(store).resolveInventory(id, allocations));
export const resolveDecision = (waveId: string, choice: 'integrate' | 'historical') => withStorage((store) => repository(store).resolveDecision(waveId, choice));
export const updateLotInfo = (input: LotInfoInput) => withStorage((store) => repository(store).updateLot(input));

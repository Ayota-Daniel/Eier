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

/** Écriture mesurée (logcat, balise ReactNativeJS) : transaction, contrôles et taille de sauvegarde compris. */
function write<T>(label: string, work: (stock: StockRepository) => Promise<T>): Promise<T> {
  return withStorage(async (store) => {
    const started = Date.now();
    const result = await work(repository(store));
    console.log(`[EierPerf] stock ${label} ${Date.now() - started} ms`);
    return result;
  });
}

export const initializeStock = (lots: OpeningLotInput[], confirmZero: boolean) => write('initialisation', (stock) => stock.initialize(lots, confirmZero));
export const recordEntry = (input: EntryInput) => write('entrée', (stock) => stock.recordEntry(input));
export const recordExit = (input: ExitInput) => write('sortie', (stock) => stock.recordExit(input));
export const correctMovement = (input: CorrectionInput) => write('correction', (stock) => stock.correct(input));
export const recordInventory = (input: InventoryInput) => write('inventaire', (stock) => stock.recordInventory(input));
export const resolveInventory = (id: string, allocations: { lotId: string; quantity: number }[]) => write('répartition', (stock) => stock.resolveInventory(id, allocations));
export const resolveDecision = (waveId: string, choice: 'integrate' | 'historical') => write('décision', (stock) => stock.resolveDecision(waveId, choice));
export const updateLotInfo = (input: LotInfoInput) => write('lot', (stock) => stock.updateLot(input));
export const voidInventory = (id: string, reason: string) => write('annulation d’inventaire', (stock) => stock.voidInventory(id, reason));
export const acknowledgeNotice = (id: string) => write('signalement vérifié', (stock) => stock.acknowledgeNotice(id));

/**
 * Aides de la liste virtualisée des vagues (M4R). Les cartes ont des hauteurs
 * variables : une vague non montée est atteinte par une position estimée, puis
 * par de nouveaux essais de scrollToIndex, en nombre limité.
 */
export const MAX_SCROLL_ATTEMPTS = 6;
const FALLBACK_ITEM_HEIGHT = 320;

export function waveIndex(waves: readonly { id: string }[], id: string): number {
  return waves.findIndex((wave) => wave.id === id);
}

export function scrollRetry(info: { index: number; averageItemLength: number }, attempt: number): { offset: number; retry: boolean } {
  const height = Number.isFinite(info.averageItemLength) && info.averageItemLength > 0 ? info.averageItemLength : FALLBACK_ITEM_HEIGHT;
  return { offset: Math.max(0, height * info.index), retry: attempt + 1 < MAX_SCROLL_ATTEMPTS };
}

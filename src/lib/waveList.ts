/**
 * Positions de la liste virtualisée des vagues (M4R). Sans getItemLayout, une
 * FlatList ne peut pas défiler au-delà des cartes déjà mesurées : une vague
 * lointaine (bas d’un historique de 1 000 vagues) serait inaccessible. Les
 * hauteurs mesurées sont donc conservées par identifiant de vague ; les cartes
 * jamais affichées reçoivent la hauteur médiane mesurée. VirtualizedList utilise
 * toujours la mesure réelle d’une carte quand elle existe : l’estimation ne sert
 * qu’à atteindre la zone, un second passage corrige la position exacte.
 */
export const FALLBACK_ITEM_HEIGHT = 160;

export function waveIndex(waves: readonly { id: string }[], id: string): number {
  return waves.findIndex((wave) => wave.id === id);
}

/** Hauteur médiane des cartes mesurées (robuste aux quelques cartes dépliées). */
export function estimateHeight(heights: Iterable<number>, fallback = FALLBACK_ITEM_HEIGHT): number {
  const sorted = [...heights].filter((h) => Number.isFinite(h) && h > 0).sort((a, b) => a - b);
  if (!sorted.length) return fallback;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Positions absolues dans le contenu (en-tête compris) de chaque carte. */
export function itemLayouts(ids: readonly string[], heights: ReadonlyMap<string, number>, header: number) {
  const estimate = estimateHeight(heights.values());
  const lengths = new Array<number>(ids.length);
  const offsets = new Array<number>(ids.length);
  let offset = Math.max(0, header);
  for (let index = 0; index < ids.length; index++) {
    const length = heights.get(ids[index]) ?? estimate;
    lengths[index] = length;
    offsets[index] = offset;
    offset += length;
  }
  return { lengths, offsets, estimate };
}

/** Cache des hauteurs mesurées, invalidé seulement quand une mesure change. */
export function createLayoutCache() {
  const heights = new Map<string, number>();
  let header = 0;
  let cached: { source: readonly { id: string }[]; lengths: number[]; offsets: number[] } | null = null;
  return {
    measure(id: string, height: number) {
      if (Math.abs((heights.get(id) ?? -1) - height) > 0.5) {
        heights.set(id, height);
        cached = null;
      }
    },
    measureHeader(height: number) {
      if (Math.abs(header - height) > 0.5) {
        header = height;
        cached = null;
      }
    },
    forget(id: string) {
      if (heights.delete(id)) cached = null;
    },
    /** `waves` est le tableau affiché : un nouveau tableau (ajout, suppression, tri) recalcule les positions. */
    layout(waves: readonly { id: string }[], index: number) {
      if (!cached || cached.source !== waves) {
        cached = { source: waves, ...itemLayouts(waves.map((wave) => wave.id), heights, header) };
      }
      return { length: cached.lengths[index], offset: cached.offsets[index], index };
    },
  };
}

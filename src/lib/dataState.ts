/**
 * État des données calculées affichées (M4UXR) : un résultat n’est « actuel » que s’il a été
 * calculé pour la révision des données et le jour en cours. Après une modification, une
 * restauration ou un changement de date, l’ancien résultat n’est plus présenté comme actuel
 * tant que le nouveau calcul n’a pas abouti ; une erreur n’est montrée que pour le calcul en cours.
 */
export type Stamp = { revision: number; day: string };
export type DataStatus = 'loading' | 'ready' | 'error';

const same = (a: Stamp | null, b: Stamp) => !!a && a.revision === b.revision && a.day === b.day;

export function dataStatus(loaded: Stamp | null, failed: Stamp | null, now: Stamp): DataStatus {
  if (same(loaded, now)) return 'ready';
  return same(failed, now) ? 'error' : 'loading';
}

import type { Indicator, IndicatorPopulation, IndicatorReason } from './hatching';

/** Raisons métier d’un indicateur non définitif, formulées pour l’affichage. */
export const REASON_TEXT: Record<IndicatorReason, string> = {
  missing_initial: 'quantité initiale non renseignée',
  missing_assessment: 'mirage non renseigné',
  population_unknown: 'population de référence inconnue',
  fertility_unknown: 'fécondation indéterminée pour une partie des œufs',
  production_open: 'incubation non clôturée',
  production_incomplete: 'bilan de clôture incomplet',
  no_physical_transfer: 'pas de transfert physique',
  not_observed: 'éclosions non renseignées',
  empty_population: 'population vide',
  inconsistent: 'données incohérentes',
  unclassified: 'œufs restant à classer',
  historical_timing: 'date historique contradictoire',
};

/** Population de référence (dénominateur) d’un indicateur. */
export const POPULATION_TEXT: Record<IndicatorPopulation, string> = {
  initial: 'œufs mis en incubation',
  mirage1_available: 'œufs disponibles au Mirage 1',
  mirage2_available: 'œufs disponibles au Mirage 2',
  fertile_known: 'œufs fécondés (fécondation entièrement connue)',
  transferred: 'œufs transférés en éclosoir',
  hatched: 'poussins éclos',
};

export const percentText = (value: number) => value.toLocaleString('fr-FR', { style: 'percent', maximumFractionDigits: 1 });

/**
 * Libellé d’un taux de mirage dans le suivi d’une vague. Le caractère définitif
 * vient uniquement de l’indicateur métier (hatchIndicators), y compris les
 * incertitudes chronologiques héritées.
 */
export function mirageRateText(rate: Indicator, stage: 'mirage1' | 'mirage2', undetermined: number | null) {
  if (rate.value === null) return null;
  const definitive = rate.nature === 'definitive';
  const name = stage === 'mirage1' ? 'Taux de fécondation' : 'Proportion bien développée';
  const label = `${name}${definitive ? '' : stage === 'mirage1' ? ' observé' : ' observée'} · ${percentText(rate.value)} des disponibles`;
  let hint: string | null = null;
  if (!definitive) {
    hint = rate.reason === 'historical_timing'
      ? 'Une date historique contredit les éclosions : taux non définitif tant qu’elle n’est pas corrigée.'
      : stage === 'mirage2' ? 'Des œufs restent à classer : taux minimal, non définitif.'
        : undetermined ? `Fécondation indéterminée pour ${undetermined.toLocaleString('fr-FR')} œuf(s) : taux minimal, non définitif.`
          : 'Fécondation indéterminée pour une partie des œufs : taux minimal, non définitif.';
  }
  return { label, hint, definitive };
}

import { router } from 'expo-router';
import type { ActionFocus, WaveSection } from '../lib/dailyActions';

/**
 * Ouvre la page détaillée d’une vague par son identifiant stable, depuis l’accueil,
 * la liste, les statistiques ou la confirmation de création. `focus` ouvre directement
 * l’éditeur concerné (Mirage 1, mise en éclosoir, éclosions, bilan…).
 */
export function openWave(id: string, target?: { section: WaveSection; focus?: ActionFocus }, replace = false) {
  const params: Record<string, string> = { id };
  if (target?.section) params.section = target.section;
  if (target?.focus) params.focus = target.focus;
  const href = { pathname: '/wave/[id]' as const, params };
  if (replace) router.replace(href);
  else router.push(href);
}

/**
 * Erreurs simulées pour la recette Android (M4UXR) : inertes dans l’APK livré. Elles ne
 * s’activent que dans un build de diagnostic construit avec, par exemple,
 * EXPO_PUBLIC_EIER_FAULTS=actions:2,stats:1,wave:1 (la 2e lecture des actions, la 1re des
 * statistiques et la 1re du résumé d’une vague échouent, puis « Réessayer » réussit).
 */
const plan = new Map((process.env.EXPO_PUBLIC_EIER_FAULTS ?? '').split(',').filter(Boolean).map((entry: string) => {
  const [name, call] = entry.split(':');
  return [name, Number(call) || 1] as const;
}));
const calls = new Map<string, number>();

export function recetteFault(name: 'actions' | 'stats' | 'wave'): void {
  const target = plan.get(name);
  if (target === undefined) return;
  const call = (calls.get(name) ?? 0) + 1;
  calls.set(name, call);
  if (call === target) throw new Error(`Erreur simulée pour la recette (${name}).`);
}

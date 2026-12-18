/**
 * Erreurs simulées pour la recette Android (M4UXR) : inertes dans l’APK livré. Elles ne
 * s’activent que dans un build de diagnostic construit avec, par exemple,
 * EXPO_PUBLIC_EIER_FAULTS=actions:2,stats:1,wave:1 (la 2e lecture des actions, la 1re des
 * statistiques et la 1re du résumé d’une vague échouent, puis « Réessayer » réussit).
 * `slow:3000` ralentit chaque lecture des actions de 3 s pour observer l’état « Mise à jour ».
 */
const plan = new Map<string, number>((process.env.EXPO_PUBLIC_EIER_FAULTS ?? '').split(',').filter(Boolean).map((entry: string) => {
  const [name, call] = entry.split(':');
  return [name, Number(call) || 1];
}));
const calls = new Map<string, number>();

/** Délai de recette avant la lecture des actions (0 dans l’APK livré). */
export function recetteDelay(): Promise<void> {
  const ms = plan.get('slow');
  return ms ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

export function recetteFault(name: 'actions' | 'stats' | 'wave' | 'stock'): void {
  const target = plan.get(name);
  if (target === undefined) return;
  const call = (calls.get(name) ?? 0) + 1;
  calls.set(name, call);
  if (call === target) throw new Error(`Erreur simulée pour la recette (${name}).`);
}

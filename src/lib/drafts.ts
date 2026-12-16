/**
 * Brouillons en mémoire des formulaires des cartes de vagues (M4R). La liste étant
 * virtualisée, une carte peut être démontée pendant une saisie : ses champs sont
 * gardés ici, par clé « vague/panneau/… », et retrouvés au remontage. Ils ne sont
 * pas persistés : un arrêt de l’appli les abandonne, comme avant.
 */
const drafts = new Map<string, unknown>();

export function hasDraft(key: string): boolean {
  return drafts.has(key);
}

export function readDraft<T>(key: string): T | undefined {
  return drafts.get(key) as T | undefined;
}

export function writeDraft<T>(key: string, value: T): void {
  drafts.set(key, value);
}

/** Abandonne les brouillons dont la clé commence par `prefix` (tous si vide). */
export function clearDrafts(prefix = ''): void {
  for (const key of [...drafts.keys()]) if (key.startsWith(prefix)) drafts.delete(key);
}

export function draftKeys(prefix = ''): string[] {
  return [...drafts.keys()].filter((key) => key.startsWith(prefix));
}

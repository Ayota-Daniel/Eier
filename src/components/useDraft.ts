import { useCallback, useState } from 'react';
import { hasDraft, readDraft, writeDraft } from '../lib/drafts';

/**
 * Comme useState, mais la valeur survit au démontage de la carte (liste virtualisée).
 * Sans clé, c’est un état local ordinaire.
 */
export function useDraft<T>(key: string | null, initial: T | (() => T)) {
  const [value, setValue] = useState<T>(() => {
    if (key !== null && hasDraft(key)) return readDraft<T>(key) as T;
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });
  const set = useCallback((next: T | ((previous: T) => T)) => {
    setValue((previous) => {
      const resolved = typeof next === 'function' ? (next as (p: T) => T)(previous) : next;
      if (key !== null) writeDraft(key, resolved);
      return resolved;
    });
  }, [key]);
  return [value, set] as const;
}

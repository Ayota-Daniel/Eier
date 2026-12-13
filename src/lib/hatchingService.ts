import type { HatchChange } from './hatching';
import { withStorage } from './persistence';
import { newWaveId, readHistory } from './storage';
import { rearmRemindersIn } from './sync';

export function loadHatching(waveId: string) {
  return withStorage(async (store) => {
    if (!store.hatching) throw new Error('Le suivi des éclosions est indisponible.');
    return store.hatching.load(waveId);
  });
}

export function saveHatching(waveId: string, change: HatchChange) {
  return withStorage(async (store) => {
    if (!store.hatching) throw new Error('Le suivi des éclosions est indisponible.');
    const updated = await store.hatching.change(waveId, change, newWaveId(), new Date().toISOString());
    // Le bilan et la réouverture sont déjà validés. Une erreur native ne les annule pas.
    const reminders = change.kind === 'close' || change.kind === 'reopen'
      ? await rearmRemindersIn(store, await readHistory(store), false) : null;
    return { updated, reminders };
  });
}

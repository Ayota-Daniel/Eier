import { withStorage } from './persistence';
import { newWaveId } from './storage';
import type { TrackingChange } from './tracking';

export function loadTracking(waveId: string) {
  return withStorage(async (store) => {
    if (!store.tracking) throw new Error('Le suivi des vagues est indisponible.');
    return store.tracking.load(waveId);
  });
}

export function saveTrackingChange(waveId: string, change: TrackingChange) {
  return withStorage(async (store) => {
    if (!store.tracking) throw new Error('Le suivi des vagues est indisponible.');
    return store.tracking.change(waveId, change, newWaveId(), new Date().toISOString());
  });
}

import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

export type EventSyncStatus = {
  id: string;
  exists: boolean;
  synced: boolean;
  dirty: boolean;
  accountType: string | null;
};

export type LastExit = { reason: number; timestamp: number; forceStop: boolean };

type NativeEierSync = {
  getEventsSyncStatus(ids: string[]): Promise<EventSyncStatus[]>;
  requestCalendarSync(calendarId: string): Promise<string | null>;
  setKeepAlive(enabled: boolean, text: string | null): void;
  isKeepAliveEnabled(): boolean;
  isIgnoringBatteryOptimizations(): boolean;
  requestIgnoreBatteryOptimizations(): boolean;
  hasAutostartSettings(): boolean;
  openAutostartSettings(): boolean;
  getLastExit(): LastExit | null;
};

const Native =
  Platform.OS === 'android' ? requireOptionalNativeModule<NativeEierSync>('EierSync') : null;

export async function getEventsSyncStatus(ids: string[]): Promise<EventSyncStatus[] | null> {
  if (!Native || ids.length === 0) return null;
  return Native.getEventsSyncStatus(ids);
}

export async function requestCalendarSync(calendarId: string): Promise<string | null> {
  if (!Native) return null;
  return Native.requestCalendarSync(calendarId);
}

// ---- Fiabilité des rappels (voir KeepAliveService.kt) --------------------------

/** Active / désactive la veille (notification discrète qui garde Eier actif). */
export function setKeepAlive(enabled: boolean, text?: string): void {
  try {
    Native?.setKeepAlive(enabled, text ?? null);
  } catch {
    // module absent (Expo Go) : rien à faire
  }
}

export function isKeepAliveEnabled(): boolean {
  try {
    return Native?.isKeepAliveEnabled() ?? false;
  } catch {
    return false;
  }
}

/** true si Android n'applique pas d'économie de batterie à Eier (ou si on ne sait pas le dire). */
export function isIgnoringBatteryOptimizations(): boolean {
  try {
    return Native?.isIgnoringBatteryOptimizations() ?? true;
  } catch {
    return true;
  }
}

export function requestIgnoreBatteryOptimizations(): boolean {
  try {
    return Native?.requestIgnoreBatteryOptimizations() ?? false;
  } catch {
    return false;
  }
}

export function hasAutostartSettings(): boolean {
  try {
    return Native?.hasAutostartSettings() ?? false;
  } catch {
    return false;
  }
}

export function openAutostartSettings(): boolean {
  try {
    return Native?.openAutostartSettings() ?? false;
  } catch {
    return false;
  }
}

/** Dernière fin du processus (Android 11+), pour détecter un arrêt forcé. */
export function getLastExit(): LastExit | null {
  try {
    return Native?.getLastExit() ?? null;
  } catch {
    return null;
  }
}

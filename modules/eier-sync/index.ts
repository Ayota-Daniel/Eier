import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

export type EventSyncStatus = {
  id: string;
  exists: boolean;
  synced: boolean;
  dirty: boolean;
  accountType: string | null;
};

type NativeEierSync = {
  getEventsSyncStatus(ids: string[]): Promise<EventSyncStatus[]>;
  requestCalendarSync(calendarId: string): Promise<string | null>;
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

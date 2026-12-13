import { requestCalendarSync } from '../../modules/eier-sync';
import { addWaveToCalendar, findMarkedEvent, hasPermission, listWritableCalendars, verifyCalendarEvent } from './calendar';
import { previewCalendarTransfer, transferRestoredWaves, type CalendarTransferPort, type TransferPreview } from './calendarTransfer';
import { withStorage } from './persistence';
import { speciesForWave } from './species';
import { dayFromDate } from './stages';
import { waveReminderMinutes } from './storage';

const port: CalendarTransferPort = {
  allowed: hasPermission,
  calendars: listWritableCalendars,
  find: findMarkedEvent,
  verify: verifyCalendarEvent,
  async create(calendarId, wave, stageKey, marker) {
    const [event] = await addWaveToCalendar(calendarId, wave.j0, speciesForWave(wave), waveReminderMinutes(wave), { stageKey, marker });
    if (!event) throw new Error('Étape introuvable.');
    return event.eventId;
  },
  requestSync: requestCalendarSync,
};

export function getCalendarTransferPreview() {
  return withStorage((store) => previewCalendarTransfer(store, port, dayFromDate(new Date())));
}

export function syncRestoredWaves(preview: TransferPreview, confirmedRetries?: ReadonlySet<string>) {
  return withStorage((store) => transferRestoredWaves(store, port, preview, dayFromDate(new Date()), confirmedRetries, () => dayFromDate(new Date())));
}

/**
 * Écriture directe dans le calendrier du téléphone (Android CalendarContract
 * via expo-calendar). Aucun compte, aucune clé API : le calendrier choisi
 * (par ex. votre agenda Google) est ensuite synchronisé par Android lui-même.
 */
import { Platform } from 'react-native';
import {
  ExpoCalendar,
  ExpoCalendarEvent,
  getCalendars,
  requestCalendarPermissions,
  getCalendarPermissions,
} from 'expo-calendar';
import {
  Day,
  eventDescription,
  planWave,
} from './stages';
import type { Species } from './species';

export type CalendarOption = {
  id: string;
  title: string;
  account: string;
  accountType: string;
  color?: string;
  isPrimary: boolean;
};

export const isGoogleType = (t?: string) => t === 'com.google';

export async function hasPermission(): Promise<boolean> {
  const res = await getCalendarPermissions();
  return res.granted;
}

/** Retourne `granted` et `canAskAgain` (false si l'utilisateur a coché « Ne plus demander »). */
export async function askPermission(): Promise<{ granted: boolean; canAskAgain: boolean }> {
  const res = await requestCalendarPermissions();
  return { granted: res.granted, canAskAgain: res.canAskAgain };
}

/** Liste des calendriers dans lesquels on a le droit d'écrire. */
export async function listWritableCalendars(): Promise<CalendarOption[]> {
  const cals = await getCalendars();
  return cals
    .filter((c) => c.allowsModifications)
    .map((c) => ({
      id: c.id,
      title: c.title || c.name || 'Calendrier',
      account: c.source?.name || c.ownerAccount || '',
      accountType: c.source?.type || '',
      color: c.color,
      isPrimary: !!c.isPrimary,
    }))
    .sort((a, b) => {
      // Comptes Google d'abord, puis agendas principaux (souvent l'adresse Gmail).
      const ga = isGoogleType(a.accountType), gb = isGoogleType(b.accountType);
      if (ga !== gb) return ga ? -1 : 1;
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      return (a.account + a.title).localeCompare(b.account + b.title);
    });
}

/**
 * Bornes d'un événement « journée entière ».
 * Android impose pour les événements journée entière : début et fin à minuit UTC,
 * fuseau "UTC". Sur iOS, on utilise minuit en heure locale.
 */
function allDayBounds(d: Day): { startDate: Date; endDate: Date; timeZone?: string } {
  if (Platform.OS === 'android') {
    return {
      startDate: new Date(Date.UTC(d.year, d.month - 1, d.day)),
      endDate: new Date(Date.UTC(d.year, d.month - 1, d.day + 1)),
      timeZone: 'UTC',
    };
  }
  return {
    startDate: new Date(d.year, d.month - 1, d.day, 0, 0, 0),
    endDate: new Date(d.year, d.month - 1, d.day, 23, 59, 59),
  };
}

export type CreatedEvent = { stageKey: string; eventId: string };

/**
 * Crée les 4 événements de la vague. En cas d'échec en cours de route,
 * les événements déjà créés sont supprimés (pas de vague à moitié ajoutée).
 */
export async function addWaveToCalendar(
  calendarId: string,
  j0: Day,
  species: Species,
  reminderMinutes: number,
): Promise<CreatedEvent[]> {
  const calendar = await ExpoCalendar.get(calendarId);
  const created: CreatedEvent[] = [];
  const createdObjs: ExpoCalendarEvent[] = [];

  try {
    for (const ev of planWave(j0, species)) {
      const bounds = allDayBounds(ev.day);
      const obj = await calendar.createEvent({
        title: ev.title,
        notes: eventDescription(ev.stage, j0, species),
        allDay: true,
        ...bounds,
        // Pour un événement journée entière, le décalage est compté depuis
        // minuit le jour même : +360 min = rappel à 6h00 le jour de l'étape.
        alarms: [{ relativeOffset: reminderMinutes }],
      });
      createdObjs.push(obj);
      created.push({ stageKey: ev.stage.key, eventId: obj.id });
    }
  } catch (e) {
    for (const obj of createdObjs) {
      try {
        await obj.delete();
      } catch {
        // on ignore : best effort
      }
    }
    throw e;
  }
  return created;
}

/**
 * Met le rappel des événements existants à une nouvelle heure (minutes après minuit).
 * Les événements supprimés à la main sont ignorés.
 */
export async function setEventsReminder(eventIds: string[], reminderMinutes: number): Promise<void> {
  for (const id of eventIds) {
    try {
      const ev = await ExpoCalendarEvent.get(id);
      await ev.update({ alarms: [{ relativeOffset: reminderMinutes }] });
    } catch {
      // Événement supprimé de l'agenda : rien à faire.
    }
  }
}

/** Supprime les événements d'une vague (ceux qui existent encore). Retourne le nombre supprimé. */
export async function deleteEvents(eventIds: string[]): Promise<number> {
  let n = 0;
  for (const id of eventIds) {
    try {
      const ev = await ExpoCalendarEvent.get(id);
      await ev.delete();
      n++;
    } catch {
      // Déjà supprimé à la main dans l'agenda : rien à faire.
    }
  }
  return n;
}

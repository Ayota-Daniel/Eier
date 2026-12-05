/**
 * Plan B : génération d'un fichier .ics (iCalendar, RFC 5545) avec alarmes,
 * puis partage via la feuille de partage Android (Google Agenda, Drive, e-mail…).
 */
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import {
  Day,
  addDays,
  dayKey,
  eventDescription,
  icsDate,
  planWave,
} from './stages';
import type { Species } from './species';
import { getReminderMinutes } from './settings';

/** Un lot à exporter : date J0 + espèce. */
export type IcsLot = { j0: Day; species: Species };

/** Échappement des textes iCalendar. */
function esc(s: string): string {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** Pliage des lignes à 75 octets max (RFC 5545 §3.1), en respectant l'UTF-8. */
function fold(line: string): string {
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const cp = ch.codePointAt(0) ?? 0;
    const b = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    const limit = out.length === 0 ? 75 : 74; // 1 octet pris par l'espace de continuation
    if (bytes + b > limit) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

function stampUtc(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** Un ou plusieurs lots dans un seul fichier. */
export function buildIcs(lots: IcsLot[], reminderMinutes: number): string {
  const now = stampUtc(new Date());
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Eier//Incubation//FR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  const unique = [...new Map(lots.map((l) => [`${dayKey(l.j0)}-${l.species.id}`, l])).values()];
  for (const { j0, species } of unique) for (const ev of planWave(j0, species)) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:eier-${dayKey(j0)}-${species.id}-${ev.stage.key}@eier.app`,
      `DTSTAMP:${now}`,
      `DTSTART;VALUE=DATE:${icsDate(ev.day)}`,
      `DTEND;VALUE=DATE:${icsDate(addDays(ev.day, 1))}`,
      `SUMMARY:${esc(ev.title)}`,
      `DESCRIPTION:${esc(eventDescription(ev.stage, j0, species))}`,
      'TRANSP:TRANSPARENT',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${esc(ev.title)}`,
      // Début d'un événement journée entière = minuit ; +6h = 6h00 le jour même.
      `TRIGGER;RELATED=START:PT${Math.floor(reminderMinutes / 60)}H${reminderMinutes % 60 ? `${reminderMinutes % 60}M` : ''}`,
      'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** Écrit le fichier .ics dans le cache de l'appli et ouvre la feuille de partage. */
export async function shareIcs(lots: IcsLot[]): Promise<void> {
  if (lots.length === 0) throw new Error('Aucune vague à exporter.');
  const name = lots.length === 1 ? `eier-lot-${dayKey(lots[0].j0)}-${lots[0].species.id}.ics` : `eier-${lots.length}-lots.ics`;
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  file.write(buildIcs(lots, await getReminderMinutes()));

  if (!(await Sharing.isAvailableAsync())) {
    throw new Error("Le partage de fichiers n'est pas disponible sur cet appareil.");
  }
  await Sharing.shareAsync(file.uri, {
    mimeType: 'text/calendar',
    UTI: 'com.apple.ical.ics',
    dialogTitle: lots.length === 1 ? 'Importer la vague dans un agenda' : 'Importer les vagues dans un agenda',
  });
}

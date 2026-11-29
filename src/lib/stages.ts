/**
 * Étapes d'une vague d'incubation et calculs de dates.
 *
 * Toutes les dates sont manipulées comme des « jours civils » (année, mois, jour)
 * pour éviter tout décalage lié aux fuseaux horaires ou au passage heure d'été/hiver.
 */

export type Stage = {
  key: 'mirage1' | 'mirage2' | 'eclosoir' | 'eclosion';
  label: string;
  offsetDays: number;
  emoji: string;
};

export const STAGES: Stage[] = [
  { key: 'mirage1', label: 'Mirage 1', offsetDays: 7, emoji: '🔦' },
  { key: 'mirage2', label: 'Mirage 2', offsetDays: 14, emoji: '🔦' },
  { key: 'eclosoir', label: 'Mise en éclosoir', offsetDays: 18, emoji: '🧺' },
  { key: 'eclosion', label: 'Éclosion', offsetDays: 21, emoji: '🐣' },
];

/** Heure du rappel le matin même de chaque étape (heure locale du téléphone). */
export const REMINDER_HOUR = 8;

/** Jour civil, indépendant du fuseau horaire. `month` va de 1 à 12. */
export type Day = { year: number; month: number; day: number };

export function dayFromDate(d: Date): Day {
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
}

/** Date locale à midi (évite les effets de bord autour de minuit). */
export function dayToLocalDate(d: Day): Date {
  return new Date(d.year, d.month - 1, d.day, 12, 0, 0, 0);
}

export function addDays(d: Day, n: number): Day {
  // Date.UTC gère proprement les débordements de mois / d'année.
  const t = new Date(Date.UTC(d.year, d.month - 1, d.day + n));
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 29/11/2026 */
export function formatDay(d: Day): string {
  return `${pad(d.day)}/${pad(d.month)}/${d.year}`;
}

/** 2026-11-29 — clé stable pour l'historique. */
export function dayKey(d: Day): string {
  return `${d.year}-${pad(d.month)}-${pad(d.day)}`;
}

/** 20261129 — format date iCalendar. */
export function icsDate(d: Day): string {
  return `${d.year}${pad(d.month)}${pad(d.day)}`;
}

const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTHS = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];

/** « dimanche 29 novembre 2026 » */
export function formatDayLong(d: Day): string {
  const wd = WEEKDAYS[new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay()];
  return `${wd} ${d.day} ${MONTHS[d.month - 1]} ${d.year}`;
}

const MONTHS_SHORT = [
  'janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin',
  'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.',
];

/** « dim. 6 déc. » */
export function formatDayShort(d: Day): string {
  const wd = WEEKDAYS[new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay()].slice(0, 3);
  return `${wd}. ${d.day} ${MONTHS_SHORT[d.month - 1]}`;
}

export function lotLabel(j0: Day): string {
  return `Lot ${formatDay(j0)}`;
}

/** « Mirage 1 (Lot 29/11/2026) » */
export function eventTitle(stage: Stage, j0: Day): string {
  return `${stage.label} (${lotLabel(j0)})`;
}

export type PlannedEvent = { stage: Stage; day: Day; title: string };

export function planWave(j0: Day): PlannedEvent[] {
  return STAGES.map((stage) => ({
    stage,
    day: addDays(j0, stage.offsetDays),
    title: eventTitle(stage, j0),
  }));
}

export function eventDescription(stage: Stage, j0: Day): string {
  return (
    `${stage.label} — J${stage.offsetDays} de la vague mise en incubateur le ${formatDay(j0)}.\n` +
    `Ajouté par l'application Eier.`
  );
}

/** Date/heure locale du rappel pour un jour donné (ex. 8h00 le matin). */
export function reminderDate(d: Day): Date {
  return new Date(d.year, d.month - 1, d.day, REMINDER_HOUR, 0, 0, 0);
}

/** Compare deux jours : <0 si a avant b, 0 si égaux, >0 si a après b. */
export function compareDays(a: Day, b: Day): number {
  return dayKey(a).localeCompare(dayKey(b));
}

/** Prochaine étape à venir (aujourd'hui inclus), ou null si la vague est terminée. */
export function nextStage(j0: Day, today: Day): PlannedEvent | null {
  return planWave(j0).find((p) => compareDays(p.day, today) >= 0) ?? null;
}

/** Nombre de jours entre deux jours civils (b - a). */
export function daysBetween(a: Day, b: Day): number {
  const ta = Date.UTC(a.year, a.month - 1, a.day);
  const tb = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((tb - ta) / 86400000);
}

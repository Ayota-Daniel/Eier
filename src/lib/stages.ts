/**
 * Étapes d'une vague d'incubation et calculs de dates.
 *
 * Toutes les dates sont manipulées comme des « jours civils » (année, mois, jour)
 * pour éviter tout décalage lié aux fuseaux horaires ou au passage heure d'été/hiver.
 */
import { Species, StageKey, hatchLabel, shortName, stageSpan } from './species';

export type Stage = {
  key: StageKey;
  label: string;
  /** Jour de l'événement (premier jour de la fenêtre). */
  offsetDays: number;
  /** Fenêtre affichée : « J5–7 » ou « J7 ». */
  span: string;
  emoji: string;
};

const STAGE_DEFS: Omit<Stage, 'offsetDays' | 'span'>[] = [
  { key: 'mirage1', label: 'Mirage 1', emoji: '🔦' },
  { key: 'mirage2', label: 'Mirage 2', emoji: '🔦' },
  { key: 'eclosoir', label: 'Mise en éclosoir', emoji: '🧺' },
  { key: 'eclosion', label: 'Éclosion', emoji: '🐣' },
];

/** Les 4 étapes avec leurs délais propres à l'espèce (voir species.ts). */
export function stagesFor(species: Species): Stage[] {
  return STAGE_DEFS.map((d) => ({ ...d, offsetDays: species.days[d.key], span: stageSpan(species, d.key) }));
}

/** Heure du rappel le matin même de chaque étape (heure locale du téléphone). */
/** Heure du rappel par défaut, en minutes après minuit (6h00). Réglable dans les Réglages. */
export const DEFAULT_REMINDER_MINUTES = 6 * 60;

/** 360 → « 6h00 », 1110 → « 18h30 ». */
export function formatTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h${String(m).padStart(2, '0')}`;
}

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

/** « Mirage 1 · Poule (Lot 29/11/2026) » */
export function eventTitle(stage: Stage, j0: Day, species: Species): string {
  return `${stage.label} · ${shortName(species)} (${lotLabel(j0)})`;
}

export type PlannedEvent = { stage: Stage; day: Day; title: string };

export function planWave(j0: Day, species: Species): PlannedEvent[] {
  return stagesFor(species).map((stage) => ({
    stage,
    day: addDays(j0, stage.offsetDays),
    title: eventTitle(stage, j0, species),
  }));
}

export function eventDescription(stage: Stage, j0: Day, species: Species): string {
  return (
    `${stage.label} — ${stage.span} — ${species.name}.\n` +
    (stage.span !== `J${stage.offsetDays}` ? `Fenêtre de ${stage.span} : rappel posé au premier jour.\n` : '') +
    `Vague mise en incubateur le ${formatDay(j0)} (éclosion prévue à ${hatchLabel(species)}).\n` +
    `Ajouté par l'application Eier.`
  );
}

/** Date/heure locale du rappel pour un jour donné (ex. 6h00 le matin). */
export function reminderDate(d: Day, minutes: number): Date {
  return new Date(d.year, d.month - 1, d.day, Math.floor(minutes / 60), minutes % 60, 0, 0);
}

/** Compare deux jours : <0 si a avant b, 0 si égaux, >0 si a après b. */
export function compareDays(a: Day, b: Day): number {
  return dayKey(a).localeCompare(dayKey(b));
}

/** Prochaine étape à venir (aujourd'hui inclus), ou null si la vague est terminée. */
export function nextStage(j0: Day, species: Species, today: Day): PlannedEvent | null {
  return planWave(j0, species).find((p) => compareDays(p.day, today) >= 0) ?? null;
}

/** Nombre de jours entre deux jours civils (b - a). */
export function daysBetween(a: Day, b: Day): number {
  const ta = Date.UTC(a.year, a.month - 1, a.day);
  const tb = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((tb - ta) / 86400000);
}

/**
 * Filtres, recherche et tri de la page « Mes vagues » (M4UX). Fonctions pures : la liste
 * filtrée reste virtualisée (FlatList, M4R) et l’état des vagues vient du moteur des
 * actions quotidiennes, calculé une fois pour tout l’historique.
 */
import { getSpecies, shortName } from './species';
import { formatDay, formatDayLong } from './stages';
import type { Wave } from './storage';

export type StatusFilter = 'open' | 'closed' | 'all';
export type PeriodFilter =
  | { kind: 'all' }
  | { kind: 'year'; year: number }
  | { kind: 'month'; year: number; month: number }
  | { kind: 'range'; from: string; to: string }
  | { kind: 'day'; date: string };
export type WaveFilter = {
  status: StatusFilter;
  speciesId: string | null;
  period: PeriodFilter;
  query: string;
  sort: 'desc' | 'asc';
  /** Seulement les vagues demandant une intervention (tâche du jour ou à vérifier). */
  attention: boolean;
};

export const DEFAULT_FILTER: WaveFilter = { status: 'open', speciesId: null, period: { kind: 'all' }, query: '', sort: 'desc', attention: false };

export function isDefaultFilter(filter: WaveFilter): boolean {
  return filter.status === DEFAULT_FILTER.status && filter.speciesId === null && filter.period.kind === 'all' &&
    !filter.query.trim() && !filter.attention;
}

/** Minuscules sans accents, pour une recherche tolérante (« eclosion » trouve « Éclosion »). */
export function normalize(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/**
 * Texte cherchable : informations réellement présentes dans la vague. Chaque mot de la
 * recherche doit correspondre au début d’un mot, un nombre seul à un mot entier
 * (« 3 janvier » ne trouve pas le 31).
 */
export function searchText(wave: Wave): string {
  const species = getSpecies(wave.speciesId);
  const text = normalize([
    species.name, shortName(species), `lot ${formatDay(wave.j0)}`, wave.key, formatDayLong(wave.j0),
    wave.initialEggCount === undefined ? '' : `${wave.initialEggCount} oeufs`,
    wave.closed ? 'cloturee' : 'en cours',
    wave.calendarTitle ?? '', wave.calendarAccount ?? '',
  ].join(' '));
  // Les dates sont aussi cherchables par morceaux : « 01 2024 », « 2024 ».
  return ` ${text} ${text.replace(/[/().,-]/g, ' ')} `.replace(/\s+/g, ' ');
}

/**
 * Empreinte des champs utilisés par `searchText`. Le cache de recherche est indexé par
 * identifiant mais vérifie cette empreinte : une modification de quantité, une clôture ou
 * une réouverture, un changement d’agenda ou une restauration qui réutilise le même
 * identifiant avec d’autres données recalculent le texte.
 */
export function searchKey(wave: Wave): string {
  return JSON.stringify([wave.speciesId, wave.key, wave.initialEggCount ?? null, !!wave.closed, wave.calendarTitle ?? null, wave.calendarAccount ?? null]);
}

/** Cache des textes cherchables : identifiant de vague → empreinte et texte. */
export type SearchCache = Map<string, { key: string; text: string }>;

function cachedText(wave: Wave, texts?: SearchCache): string {
  if (!texts) return searchText(wave);
  const key = searchKey(wave);
  const hit = texts.get(wave.id);
  if (hit?.key === key) return hit.text;
  const text = searchText(wave);
  texts.set(wave.id, { key, text });
  return text;
}

/** Retire du cache les vagues qui ne sont plus dans l’historique (suppression, restauration). */
export function pruneSearchCache(texts: SearchCache, waves: readonly Wave[]): void {
  const ids = new Set(waves.map((wave) => wave.id));
  for (const id of [...texts.keys()]) if (!ids.has(id)) texts.delete(id);
}

const pad = (n: number) => String(n).padStart(2, '0');

export function periodBounds(period: PeriodFilter): { from: string | null; to: string | null } {
  switch (period.kind) {
    case 'all': return { from: null, to: null };
    case 'year': return { from: `${period.year}-01-01`, to: `${period.year}-12-31` };
    case 'month': {
      const last = new Date(Date.UTC(period.year, period.month, 0)).getUTCDate();
      return { from: `${period.year}-${pad(period.month)}-01`, to: `${period.year}-${pad(period.month)}-${pad(last)}` };
    }
    case 'range': return period.from <= period.to ? { from: period.from, to: period.to } : { from: period.to, to: period.from };
    case 'day': return { from: period.date, to: period.date };
  }
}

/**
 * Applique filtres, recherche et tri. `attention` reçoit les identifiants des vagues
 * qui ont une tâche ; `texts` met en cache le texte cherchable par vague (voir `searchKey`).
 */
export function filterWaves(waves: Wave[], filter: WaveFilter, attention?: ReadonlySet<string>, texts?: SearchCache): Wave[] {
  const { from, to } = periodBounds(filter.period);
  const tokens = normalize(filter.query).split(/\s+/).filter(Boolean);
  const result = waves.filter((wave) => {
    if (filter.status === 'open' && wave.closed) return false;
    if (filter.status === 'closed' && !wave.closed) return false;
    if (filter.speciesId && wave.speciesId !== filter.speciesId) return false;
    if (from && wave.key < from) return false;
    if (to && wave.key > to) return false;
    if (filter.attention && !attention?.has(wave.id)) return false;
    if (tokens.length) {
      const text = cachedText(wave, texts);
      if (!tokens.every((token) => text.includes(/^\d+$/.test(token) ? ` ${token} ` : ` ${token}`))) return false;
    }
    return true;
  });
  // L’historique est déjà trié du plus récent au plus ancien (J0 puis ajout).
  return filter.sort === 'asc' ? result.reverse() : result;
}

/** Premier index de chaque année dans la liste affichée : saut direct vers 2024. */
export function yearIndex(list: Wave[]): { year: number; index: number; count: number }[] {
  const years: { year: number; index: number; count: number }[] = [];
  list.forEach((wave, index) => {
    const year = wave.j0.year;
    const last = years.at(-1);
    if (last?.year === year) last.count++;
    else years.push({ year, index, count: 1 });
  });
  return years;
}

/** Espèces présentes dans l’historique, les plus fréquentes d’abord. */
export function speciesInHistory(waves: Wave[]): string[] {
  const counts = new Map<string, number>();
  for (const wave of waves) counts.set(wave.speciesId, (counts.get(wave.speciesId) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([id]) => id);
}

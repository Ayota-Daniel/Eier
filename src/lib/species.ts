/**
 * Catalogue des espèces couramment incubées et de leurs dates clés.
 *
 * Les 12 espèces les plus incubées (poule, caille du Japon, pintade, dinde, canard commun,
 * canard de Barbarie, oie, faisan commun, perdrix choukar, paon, colin de Virginie, pigeon)
 * suivent le calendrier fourni par l'éleveur (v1.2.1).
 *
 * Quand une étape s'étale sur plusieurs jours (ex. mirage 1 de la caille : J5–J7), l'événement
 * et le rappel sont posés le PREMIER jour de la fenêtre, et la fenêtre complète est affichée
 * (« J5–7 ») dans l'appli, la description de l'événement et la notification.
 *
 * Les autres espèces gardent les valeurs de la v1.2.0 : durée d'éclosion issue des tableaux de
 * référence (MSU Extension, MSD Vet Manual, Penn State…) et règle calquée sur la poule
 * (mirage 1 ≈ 1/3, mirage 2 ≈ 2/3, éclosoir = éclosion − 3).
 */

export type SpeciesGroup = 'Poules et cailles' | 'Gibier et volailles de parc' | 'Palmipèdes' | 'Ratites' | 'Pigeons et oiseaux de cage';

export type StageKey = 'mirage1' | 'mirage2' | 'eclosoir' | 'eclosion';
export type StageDays = Record<StageKey, number>;

export type Species = {
  id: string;
  name: string;
  emoji: string;
  group: SpeciesGroup;
  /** Jour (après J0) de chaque étape = premier jour de la fenêtre. C'est là qu'est posé l'événement. */
  days: StageDays;
  /** Dernier jour de la fenêtre, pour les étapes qui s'étalent (ex. éclosion J17–J18). */
  until?: Partial<StageDays>;
  /** Fourchette d'éclosion indicative (espèces sans fenêtre d'éclosion), ex. « 20–22 ». */
  range?: string;
  note?: string;
};

/** Construit les étapes à partir de la durée d'incubation (règle ci-dessus), avec surcharges possibles. */
function plan(hatch: number, over: Partial<StageDays> = {}): StageDays {
  return {
    mirage1: Math.round(hatch / 3),
    mirage2: Math.round((hatch * 2) / 3),
    eclosoir: hatch - 3,
    eclosion: hatch,
    ...over,
  };
}

/** Raccourci pour saisir le calendrier : d(m1, m2, éclosoir, éclosion). */
const d = (mirage1: number, mirage2: number, eclosoir: number, eclosion: number): StageDays => ({
  mirage1,
  mirage2,
  eclosoir,
  eclosion,
});

export const SPECIES: Species[] = [
  // ---- Poules et cailles ----
  { id: 'poule', name: 'Poule', emoji: '🐔', group: 'Poules et cailles', days: d(7, 14, 18, 21), note: 'Les poules naines éclosent souvent un jour plus tôt.' },
  { id: 'caille-japonaise', name: 'Caille du Japon (Coturnix)', emoji: '🐦', group: 'Poules et cailles', days: d(5, 11, 14, 17), until: { mirage1: 7, eclosoir: 15, eclosion: 18 }, note: 'Coquille tachetée : le mirage demande une lampe puissante.' },
  { id: 'caille-chine', name: 'Caille de Chine', emoji: '🐦', group: 'Poules et cailles', days: plan(16, { mirage1: 5 }), range: '16–17' },
  { id: 'colin-virginie', name: 'Colin de Virginie', emoji: '🐦', group: 'Poules et cailles', days: d(7, 14, 20, 23), until: { eclosion: 24 } },

  // ---- Gibier et volailles de parc ----
  { id: 'faisan-colchide', name: 'Faisan commun (de Colchide)', emoji: '🐦', group: 'Gibier et volailles de parc', days: d(8, 16, 21, 23), until: { eclosion: 25 } },
  { id: 'faisan-ornement', name: 'Faisan doré / Lady Amherst', emoji: '🐦', group: 'Gibier et volailles de parc', days: plan(23), range: '22–23' },
  { id: 'perdrix-choukar', name: 'Perdrix choukar', emoji: '🐦', group: 'Gibier et volailles de parc', days: d(7, 14, 20, 23), until: { eclosoir: 21, eclosion: 24 } },
  { id: 'perdrix-rouge', name: 'Perdrix rouge', emoji: '🐦', group: 'Gibier et volailles de parc', days: plan(23), range: '23–24' },
  { id: 'perdrix-grise', name: 'Perdrix grise', emoji: '🐦', group: 'Gibier et volailles de parc', days: plan(24), range: '23–25' },
  { id: 'pintade', name: 'Pintade', emoji: '🐦', group: 'Gibier et volailles de parc', days: d(8, 18, 24, 26), until: { eclosoir: 25, eclosion: 28 } },
  { id: 'dinde', name: 'Dinde', emoji: '🦃', group: 'Gibier et volailles de parc', days: d(7, 14, 25, 28) },
  { id: 'paon', name: 'Paon', emoji: '🦚', group: 'Gibier et volailles de parc', days: d(7, 14, 25, 28), until: { eclosion: 30 } },

  // ---- Palmipèdes ----
  { id: 'canard', name: 'Canard commun (Pékin, Rouen…)', emoji: '🦆', group: 'Palmipèdes', days: d(7, 14, 25, 28) },
  { id: 'canard-call', name: 'Canard Call (appelant)', emoji: '🦆', group: 'Palmipèdes', days: plan(27), range: '26–28' },
  { id: 'canard-mandarin', name: 'Canard mandarin / carolin', emoji: '🦆', group: 'Palmipèdes', days: plan(30), range: '28–31' },
  { id: 'canard-barbarie', name: 'Canard de Barbarie', emoji: '🦆', group: 'Palmipèdes', days: d(10, 21, 31, 35), until: { eclosoir: 32, eclosion: 37 } },
  { id: 'oie', name: 'Oie', emoji: '🦆', group: 'Palmipèdes', days: d(10, 20, 25, 28), until: { eclosoir: 30, eclosion: 34 }, note: 'Les grandes races (Toulouse, Emden) éclosent plutôt en fin de fenêtre.' },
  { id: 'cygne', name: 'Cygne', emoji: '🦢', group: 'Palmipèdes', days: plan(36), range: '35–38' },

  // ---- Ratites ----
  { id: 'autruche', name: 'Autruche', emoji: '🥚', group: 'Ratites', days: plan(42, { mirage1: 14, mirage2: 28 }), range: '41–43', note: 'Coquille épaisse : mirage avec une lampe très puissante.' },
  { id: 'nandou', name: 'Nandou', emoji: '🥚', group: 'Ratites', days: plan(37), range: '35–42' },
  { id: 'emeu', name: 'Émeu', emoji: '🥚', group: 'Ratites', days: plan(50), range: '48–56', note: 'Coquille sombre : le mirage est peu fiable, la pesée est préférable.' },

  // ---- Pigeons et oiseaux de cage ----
  { id: 'pigeon', name: 'Pigeon', emoji: '🕊️', group: 'Pigeons et oiseaux de cage', days: d(5, 10, 15, 17), until: { eclosion: 18 } },
  { id: 'perruche-ondulee', name: 'Perruche ondulée', emoji: '🦜', group: 'Pigeons et oiseaux de cage', days: plan(18, { mirage1: 5 }), range: '17–20' },
  { id: 'calopsitte', name: 'Calopsitte', emoji: '🦜', group: 'Pigeons et oiseaux de cage', days: plan(20, { mirage1: 5 }), range: '18–21' },
  { id: 'inseparable', name: 'Inséparable', emoji: '🦜', group: 'Pigeons et oiseaux de cage', days: plan(23), range: '22–25' },
];

/**
 * Jours utilisés par la v1.2.0 pour les espèces modifiées en v1.2.1. Sert à afficher
 * correctement les vagues créées avec la v1.2.0 (leurs événements d'agenda et leurs rappels
 * ont été posés à ces dates-là).
 */
export const LEGACY_DAYS_V120: Record<string, StageDays> = {
  'caille-japonaise': d(6, 11, 14, 17),
  'colin-virginie': d(8, 15, 20, 23),
  'faisan-colchide': d(8, 16, 21, 24),
  'perdrix-rouge': d(8, 15, 20, 23),
  pintade: d(9, 18, 24, 27),
  dinde: d(9, 19, 25, 28),
  paon: d(9, 19, 25, 28),
  canard: d(9, 19, 25, 28),
  'canard-barbarie': d(12, 23, 32, 35),
  oie: d(10, 20, 27, 30),
  pigeon: d(5, 12, 15, 18),
};

export const DEFAULT_SPECIES_ID = 'poule';

/** Les 12 espèces du calendrier de l'éleveur : affichées en premier dans le choix de l'espèce. */
export const POPULAR_IDS = [
  'poule',
  'caille-japonaise',
  'canard',
  'oie',
  'pintade',
  'dinde',
  'faisan-colchide',
  'canard-barbarie',
  'perdrix-choukar',
  'colin-virginie',
  'paon',
  'pigeon',
];

/** Libellés courts des familles (filtres). */
export const GROUP_SHORT: Record<SpeciesGroup, string> = {
  'Poules et cailles': 'Poules et cailles',
  'Gibier et volailles de parc': 'Gibier',
  Palmipèdes: 'Palmipèdes',
  Ratites: 'Ratites',
  'Pigeons et oiseaux de cage': 'Pigeons et cage',
};

export const GROUPS = Object.keys(GROUP_SHORT) as SpeciesGroup[];

const BY_ID = new Map(SPECIES.map((s) => [s.id, s]));

export function getSpecies(id: string | undefined | null): Species {
  return BY_ID.get(id ?? '') ?? BY_ID.get(DEFAULT_SPECIES_ID)!;
}

/** Espèces regroupées pour l'affichage. */
export function speciesByGroup(): { group: SpeciesGroup; items: Species[] }[] {
  const groups: { group: SpeciesGroup; items: Species[] }[] = [];
  for (const s of SPECIES) {
    let g = groups.find((x) => x.group === s.group);
    if (!g) groups.push((g = { group: s.group, items: [] }));
    g.items.push(s);
  }
  return groups;
}

/** « J5–7 » ou « J7 » pour une étape. */
export function stageSpan(species: Species, key: StageKey): string {
  const from = species.days[key];
  const to = species.until?.[key];
  return to && to > from ? `J${from}–${to}` : `J${from}`;
}

/** « Éclosion à J17–18 » ou « Éclosion à J21 (20–22 j) ». */
export function hatchLabel(species: Species): string {
  const span = stageSpan(species, 'eclosion');
  return species.range && !species.until?.eclosion ? `${span} (${species.range} j)` : span;
}

/**
 * Espèce telle qu'elle était quand la vague a été créée : la vague garde ses propres jours
 * (événements et rappels déjà posés), même si le catalogue change ensuite.
 */
export function speciesForWave(w: { speciesId: string; days?: StageDays; until?: Partial<StageDays> }): Species {
  const sp = getSpecies(w.speciesId);
  if (!w.days) return sp;
  return { ...sp, days: w.days, until: w.until };
}

/** Nom court pour les titres d'événements : « Poule », « Caille japonaise »… */
export function shortName(s: Species): string {
  return s.name.replace(/\s*\(.*\)\s*$/, '');
}

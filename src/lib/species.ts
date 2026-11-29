/**
 * Catalogue des espèces couramment incubées et de leurs dates clés.
 *
 * Durées d'incubation : valeurs typiques en incubateur, recoupées entre plusieurs tableaux
 * de référence (Mississippi State University Extension, MSD Veterinary Manual,
 * Penn State Extension, tableaux d'éleveurs francophones). Les sources varient d'un ou deux
 * jours selon la race, la température et l'humidité : la fourchette est indiquée dans `range`.
 *
 * Règle utilisée pour les autres étapes (calquée sur la poule : 7 / 14 / 18 / 21) :
 *  - Mirage 1  ≈ 1/3 de l'incubation (fertilité, embryon visible)
 *  - Mirage 2  ≈ 2/3 de l'incubation (élimination des œufs arrêtés)
 *  - Éclosoir  = 3 jours avant l'éclosion (arrêt du retournement, humidité augmentée)
 * Les valeurs peuvent être ajustées espèce par espèce ci-dessous.
 */

export type SpeciesGroup = 'Poules et cailles' | 'Gibier et volailles de parc' | 'Palmipèdes' | 'Ratites' | 'Pigeons et oiseaux de cage';

export type Species = {
  id: string;
  name: string;
  emoji: string;
  group: SpeciesGroup;
  /** Jours après J0 pour chaque étape */
  days: { mirage1: number; mirage2: number; eclosoir: number; eclosion: number };
  /** Fourchette d'éclosion observée, ex. « 20–22 » */
  range: string;
  note?: string;
};

/** Construit les étapes à partir de la durée d'incubation (règle ci-dessus), avec surcharges possibles. */
function plan(
  hatch: number,
  over: Partial<Species['days']> = {},
): Species['days'] {
  return {
    mirage1: Math.round(hatch / 3),
    mirage2: Math.round((hatch * 2) / 3),
    eclosoir: hatch - 3,
    eclosion: hatch,
    ...over,
  };
}

export const SPECIES: Species[] = [
  // ---- Poules et cailles ----
  { id: 'poule', name: 'Poule (toutes races)', emoji: '🐔', group: 'Poules et cailles', days: plan(21), range: '20–22', note: 'Les poules naines éclosent souvent un jour plus tôt.' },
  { id: 'caille-japonaise', name: 'Caille japonaise (Coturnix)', emoji: '🐦', group: 'Poules et cailles', days: plan(17, { mirage1: 6 }), range: '16–18', note: 'Coquille tachetée : le mirage demande une lampe puissante.' },
  { id: 'caille-chine', name: 'Caille de Chine', emoji: '🐦', group: 'Poules et cailles', days: plan(16, { mirage1: 5 }), range: '16–17' },
  { id: 'colin-virginie', name: 'Colin de Virginie', emoji: '🐦', group: 'Poules et cailles', days: plan(23), range: '23–24' },

  // ---- Gibier et volailles de parc ----
  { id: 'faisan-colchide', name: 'Faisan de Colchide', emoji: '🐦', group: 'Gibier et volailles de parc', days: plan(24), range: '23–25' },
  { id: 'faisan-ornement', name: 'Faisan doré / Lady Amherst', emoji: '🐦', group: 'Gibier et volailles de parc', days: plan(23), range: '22–23' },
  { id: 'perdrix-grise', name: 'Perdrix grise', emoji: '🐦', group: 'Gibier et volailles de parc', days: plan(24), range: '23–25' },
  { id: 'perdrix-rouge', name: 'Perdrix rouge / Choukar', emoji: '🐦', group: 'Gibier et volailles de parc', days: plan(23), range: '23–24' },
  { id: 'pintade', name: 'Pintade', emoji: '🐦', group: 'Gibier et volailles de parc', days: plan(27), range: '26–28' },
  { id: 'dinde', name: 'Dinde', emoji: '🦃', group: 'Gibier et volailles de parc', days: plan(28), range: '28' },
  { id: 'paon', name: 'Paon', emoji: '🦚', group: 'Gibier et volailles de parc', days: plan(28), range: '28–30' },

  // ---- Palmipèdes ----
  { id: 'canard', name: 'Canard (Pékin, Rouen, Coureur, Khaki…)', emoji: '🦆', group: 'Palmipèdes', days: plan(28), range: '27–29' },
  { id: 'canard-call', name: 'Canard Call (appelant)', emoji: '🦆', group: 'Palmipèdes', days: plan(27), range: '26–28' },
  { id: 'canard-mandarin', name: 'Canard mandarin / carolin', emoji: '🦆', group: 'Palmipèdes', days: plan(30), range: '28–31' },
  { id: 'canard-barbarie', name: 'Canard de Barbarie', emoji: '🦆', group: 'Palmipèdes', days: plan(35), range: '33–37' },
  { id: 'oie', name: 'Oie', emoji: '🦆', group: 'Palmipèdes', days: plan(30), range: '28–34', note: 'Les grandes races (Toulouse, Emden) peuvent aller jusqu’à 32–34 jours.' },
  { id: 'cygne', name: 'Cygne', emoji: '🦢', group: 'Palmipèdes', days: plan(36), range: '35–38' },

  // ---- Ratites ----
  { id: 'autruche', name: 'Autruche', emoji: '🥚', group: 'Ratites', days: plan(42, { mirage1: 14, mirage2: 28 }), range: '41–43', note: 'Coquille épaisse : mirage avec une lampe très puissante.' },
  { id: 'nandou', name: 'Nandou', emoji: '🥚', group: 'Ratites', days: plan(37), range: '35–42' },
  { id: 'emeu', name: 'Émeu', emoji: '🥚', group: 'Ratites', days: plan(50), range: '48–56', note: 'Coquille sombre : le mirage est peu fiable, la pesée est préférable.' },

  // ---- Pigeons et oiseaux de cage ----
  { id: 'pigeon', name: 'Pigeon', emoji: '🕊️', group: 'Pigeons et oiseaux de cage', days: plan(18, { mirage1: 5 }), range: '17–19' },
  { id: 'perruche-ondulee', name: 'Perruche ondulée', emoji: '🦜', group: 'Pigeons et oiseaux de cage', days: plan(18, { mirage1: 5 }), range: '17–20' },
  { id: 'calopsitte', name: 'Calopsitte', emoji: '🦜', group: 'Pigeons et oiseaux de cage', days: plan(20, { mirage1: 5 }), range: '18–21' },
  { id: 'inseparable', name: 'Inséparable', emoji: '🦜', group: 'Pigeons et oiseaux de cage', days: plan(23), range: '22–25' },
];

export const DEFAULT_SPECIES_ID = 'poule';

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

/** Nom court pour les titres d'événements : « Poule », « Caille japonaise »… */
export function shortName(s: Species): string {
  return s.name.replace(/\s*\(.*\)\s*$/, '');
}

/**
 * Stock de poussins (M5) : règles métier pures, sans accès au stockage.
 *
 * - Le journal des mouvements est la seule source de vérité quantitative : les soldes
 *   en sont toujours recalculés.
 * - Un mouvement validé n’est jamais modifié : une erreur se corrige par une écriture
 *   compensatoire motivée.
 * - La production d’une vague reste celle de son bilan de clôture figé (M3R, M4) : le
 *   stock la reprend sans la recalculer et ne la modifie jamais en retour.
 */
import { SPECIES } from './species';
import { isTrackingDate } from './tracking';
import { effectiveEnd, type HatchClosure } from './hatching';

export const LOT_ORIGINS = {
  incubation: 'Incubation', purchase: 'Achat', donation: 'Don reçu', opening: 'Inventaire initial', other: 'Autre provenance',
} as const;
export type LotOrigin = keyof typeof LOT_ORIGINS;

/**
 * Sens : 1 entrée, -1 sortie, 0 fixé par le mouvement lui-même (ajustement de production,
 * correction). `note` : motif obligatoire.
 */
export const MOVEMENT_TYPES = {
  opening: { label: 'Inventaire initial', direction: 1, note: false },
  production: { label: 'Production d’incubation', direction: 1, note: false },
  purchase: { label: 'Achat', direction: 1, note: false },
  donation_in: { label: 'Don reçu', direction: 1, note: false },
  other_in: { label: 'Autre entrée', direction: 1, note: true },
  adjust_in: { label: 'Ajustement d’inventaire', direction: 1, note: true },
  sale: { label: 'Vente', direction: -1, note: false },
  donation_out: { label: 'Don', direction: -1, note: false },
  mortality: { label: 'Mortalité', direction: -1, note: false },
  transfer_out: { label: 'Transfert vers l’extérieur', direction: -1, note: false },
  other_out: { label: 'Autre sortie', direction: -1, note: true },
  adjust_out: { label: 'Ajustement d’inventaire', direction: -1, note: true },
  production_adjust: { label: 'Ajustement de production', direction: 0, note: false },
  correction: { label: 'Correction', direction: 0, note: true },
} as const satisfies Record<string, { label: string; direction: -1 | 0 | 1; note: boolean }>;
export type MovementType = keyof typeof MOVEMENT_TYPES;
export const ENTRY_TYPES = ['purchase', 'donation_in', 'other_in'] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];
export const EXIT_TYPES = ['sale', 'donation_out', 'mortality', 'transfer_out', 'other_out'] as const;
export type ExitType = (typeof EXIT_TYPES)[number];
const ENTRY_ORIGIN: Record<EntryType, LotOrigin> = { purchase: 'purchase', donation_in: 'donation', other_in: 'other' };
export const PRODUCTION_TYPES: readonly MovementType[] = ['production', 'production_adjust'];

/** Plafond d’une quantité saisie : bien au-delà d’un élevage, bien en deçà des erreurs de calcul. */
export const MAX_STOCK_QUANTITY = 1_000_000;
export const STOCK_NOTE_LIMIT = 400;
export const STOCK_LABEL_LIMIT = 60;

export type StockLot = {
  id: string; speciesId: string; origin: LotOrigin; waveId: string | null;
  /** Date de la première entrée du lot. */
  originDate: string; hatchDate: string | null; label: string | null; note: string | null;
  createdAt: string; archivedAt: string | null;
};
export type StockMovement = {
  id: string;
  /** Ordre d’enregistrement global : départage les mouvements d’une même journée sans inventer d’heure. */
  seq: number;
  lotId: string; type: MovementType; direction: 1 | -1; quantity: number;
  effectiveDate: string; recordedAt: string; note: string | null;
  waveId: string | null; closureId: string | null; correctsId: string | null; inventoryId: string | null;
};
/**
 * - `integrated` : le dernier bilan connu est intégré (`quantity` = total intégré, éventuellement 0 sans lot).
 * - `pending` : le dernier bilan ne connaît pas le nombre de vivants ; `quantity` reste le total déjà intégré.
 * - `opening` : poussins déjà comptés dans l’inventaire initial ; aucune entrée automatique.
 * - `historical` : production antérieure à l’activation du stock, hors stock.
 * - `decision` : clôture dont la fin réelle précède l’activation ; le propriétaire choisit.
 */
export type LinkState = 'integrated' | 'pending' | 'opening' | 'historical' | 'decision';
export type ProductionLink = { waveId: string; lotId: string | null; state: LinkState; closureId: string | null; quantity: number | null; updatedAt: string };
/**
 * Constat d’inventaire, jamais modifié. Un constat erroné est annulé explicitement
 * (`voidedAt`, `voidReason`) : ses ajustements actifs sont alors compensés.
 */
export type StockInventory = {
  id: string; speciesId: string; lotId: string | null; countedOn: string; recordedAt: string;
  theoretical: number; observed: number; note: string | null;
  voidedAt: string | null; voidReason: string | null;
};
/**
 * Signalement d’une écriture héritée de M5 que les règles M5R n’auraient pas acceptée
 * (M5R, section I). Il est créé uniquement à la reprise d’un historique M5 : les
 * mouvements, identifiants, dates et motifs d’origine restent intacts.
 * - `production_before_origin` : ajustement de production daté avant l’entrée du lot.
 * - `movement_before_end` : mouvement de stock antérieur à la fin réelle de l’incubation.
 * - `archived_with_stock` : lot archivé contenant des poussins, réactivé (`detail` : date d’archivage).
 * - `inventory_excess` : ajustements d’inventaire supérieurs à l’écart constaté.
 * - `adjustment_date` : ajustement d’inventaire actif daté autrement que son inventaire
 *   (`detail` : jour de l’inventaire). M5 autorisait à redater un ajustement en le corrigeant ;
 *   le solde du jour compté ne reflétait alors plus le comptage. Signalé aussi pour une base
 *   ou une sauvegarde M5R (modèle 7) qui l’avait reprise sans le voir.
 */
export const NOTICE_KINDS = ['production_before_origin', 'movement_before_end', 'archived_with_stock', 'inventory_excess', 'adjustment_date'] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];
export type StockNotice = {
  id: string; kind: NoticeKind; lotId: string | null; movementId: string | null; inventoryId: string | null;
  detail: string | null; acknowledgedAt: string | null;
};
export type StockMeta = { activatedAt: string; activationDay: string };
export type StockData = {
  meta: StockMeta | null; lots: StockLot[]; movements: StockMovement[]; links: ProductionLink[]; inventories: StockInventory[]; notices: StockNotice[];
};
export const emptyStock = (): StockData => ({ meta: null, lots: [], movements: [], links: [], inventories: [], notices: [] });

export class StockError extends Error {}

const SPECIES_IDS = new Set(SPECIES.map(({ id }) => id));

export function signed(movement: Pick<StockMovement, 'direction' | 'quantity'>): number {
  return movement.direction * movement.quantity;
}

export function byJournalOrder<T extends Pick<StockMovement, 'effectiveDate' | 'seq'>>(a: T, b: T): number {
  return a.effectiveDate < b.effectiveDate ? -1 : a.effectiveDate > b.effectiveDate ? 1 : a.seq - b.seq;
}

export function checkQuantity(value: unknown, label = 'La quantité'): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_STOCK_QUANTITY) {
    throw new StockError(`${label} doit être un nombre entier entre 1 et ${MAX_STOCK_QUANTITY.toLocaleString('fr-FR')}.`);
  }
  return value;
}

export function checkNote(value: string | null, required: boolean, label = 'le motif'): string | null {
  const text = value?.trim() ?? '';
  if (required && !text) throw new StockError(`Indiquez ${label}.`);
  if (text.length > STOCK_NOTE_LIMIT) throw new StockError(`Le texte dépasse ${STOCK_NOTE_LIMIT} caractères.`);
  return text || null;
}

export function checkLabel(value: string | null): string | null {
  const text = value?.trim() ?? '';
  if (text.length > STOCK_LABEL_LIMIT) throw new StockError(`Le libellé dépasse ${STOCK_LABEL_LIMIT} caractères.`);
  return text || null;
}

export function checkDay(value: string, label: string, bounds: { from?: string; today: string }): string {
  if (!isTrackingDate(value)) throw new StockError(`${label} est invalide.`);
  if (value > bounds.today) throw new StockError(`${label} ne peut pas être dans le futur.`);
  if (bounds.from && value < bounds.from) throw new StockError(`${label} ne peut pas précéder le ${frenchDay(bounds.from)}.`);
  return value;
}

export function frenchDay(key: string): string {
  const [year, month, day] = key.split('-');
  return `${day}/${month}/${year}`;
}

export function lotBalance(movements: Pick<StockMovement, 'direction' | 'quantity'>[]): number {
  return movements.reduce((total, movement) => total + signed(movement), 0);
}

/** Solde du lot en fin de journée `day` (inclus). */
export function balanceAt(movements: Pick<StockMovement, 'direction' | 'quantity' | 'effectiveDate'>[], day: string): number {
  return movements.reduce((total, movement) => movement.effectiveDate <= day ? total + signed(movement) : total, 0);
}

/**
 * Premier jour où le solde du lot devient négatif. Les heures des mouvements étant
 * inconnues, seul le solde de fin de journée compte : une vente saisie avant l’achat du
 * même jour reste acceptée.
 */
export function negativeDay(movements: Pick<StockMovement, 'direction' | 'quantity' | 'effectiveDate'>[]): { day: string; balance: number } | null {
  const days = new Map<string, number>();
  for (const movement of movements) days.set(movement.effectiveDate, (days.get(movement.effectiveDate) ?? 0) + signed(movement));
  let balance = 0;
  for (const day of [...days.keys()].sort()) {
    balance += days.get(day)!;
    if (balance < 0) return { day, balance };
  }
  return null;
}

export function checkTimeline(movements: StockMovement[], lot: Pick<StockLot, 'label' | 'origin' | 'originDate'>): void {
  const failure = negativeDay(movements);
  if (failure) {
    throw new StockError(`Ce mouvement rendrait le stock du lot « ${lotName(lot)} » négatif le ${frenchDay(failure.day)} (${failure.balance}). ` +
      'Vérifiez la quantité et la date, ou régularisez d’abord les mouvements de ce lot.');
  }
}

export type LotTotals = { balance: number; entries: number; exits: number; mortality: number; sold: number; adjustments: number; corrections: number };

/** Totaux d’un lot. Les corrections sont comptées à part pour ne pas gonfler les entrées et sorties. */
export function lotTotals(movements: StockMovement[]): LotTotals {
  const totals: LotTotals = { balance: 0, entries: 0, exits: 0, mortality: 0, sold: 0, adjustments: 0, corrections: 0 };
  const corrected = new Map(movements.filter((m) => m.correctsId).map((m) => [m.correctsId!, m]));
  for (const movement of movements) {
    totals.balance += signed(movement);
    if (movement.type === 'correction') {
      totals.corrections += signed(movement);
      continue;
    }
    // Une écriture annulée par une correction ne compte plus dans les flux.
    if (corrected.has(movement.id)) continue;
    if (movement.type === 'adjust_in' || movement.type === 'adjust_out') totals.adjustments += signed(movement);
    if (movement.direction > 0) totals.entries += movement.quantity;
    else totals.exits += movement.quantity;
    if (movement.type === 'mortality') totals.mortality += movement.quantity;
    if (movement.type === 'sale') totals.sold += movement.quantity;
  }
  return totals;
}

export function lotName(lot: Pick<StockLot, 'label' | 'origin' | 'originDate'>): string {
  return lot.label ?? `${LOT_ORIGINS[lot.origin]} du ${frenchDay(lot.originDate)}`;
}

// ---- Rapprochement production → stock --------------------------------------------

export type ClosurePlanInput = {
  meta: StockMeta | null;
  link: ProductionLink | null;
  lot: StockLot | null;
  lotMovements: StockMovement[];
  wave: { id: string; speciesId: string };
  closure: HatchClosure;
  firstHatch: string | null;
  now: string;
  newId: () => string;
  nextSeq: number;
};
export type ClosurePlan = { lot: StockLot | null; movement: StockMovement | null; link: ProductionLink | null };

/** Quantité vivante figée par la clôture, `null` si elle est inconnue (aucun nombre inventé). */
export function closureAlive(closure: HatchClosure): number | null {
  return closure.snapshot?.alive ?? null;
}

/**
 * Effet d’une clôture sur le stock. Une nouvelle clôture ne recrée jamais une entrée
 * complète : seul l’écart avec la quantité déjà intégrée est enregistré.
 */
export function planClosure(input: ClosurePlanInput): ClosurePlan {
  const { meta, link, wave, closure, now } = input;
  const none: ClosurePlan = { lot: null, movement: null, link: null };
  if (!meta) return none;
  if (link && (link.state === 'opening' || link.state === 'historical')) return none;
  const end = effectiveEnd(closure);
  if (!link || link.state === 'decision') {
    // Fin réelle antérieure à l’activation : les poussins ont pu être comptés dans l’inventaire initial.
    if (end < meta.activationDay) return { ...none, link: { waveId: wave.id, lotId: null, state: 'decision', closureId: closure.id, quantity: null, updatedAt: now } };
  }
  return integrate(input, closureAlive(closure));
}

/** Intègre la quantité `alive` (ou passe en attente si elle est inconnue). */
export function integrate(input: ClosurePlanInput, alive: number | null): ClosurePlan {
  const { meta, link, wave, closure, now } = input;
  const integrated = link && (link.state === 'integrated' || link.state === 'pending') ? link.quantity ?? 0 : 0;
  const base = { waveId: wave.id, closureId: closure.id, updatedAt: now };
  if (alive === null) {
    return { lot: null, movement: null, link: { ...base, lotId: link?.lotId ?? null, state: 'pending', quantity: integrated } };
  }
  const delta = alive - integrated;
  if (delta === 0) return { lot: null, movement: null, link: { ...base, lotId: link?.lotId ?? null, state: 'integrated', quantity: alive } };
  if (Math.abs(delta) > MAX_STOCK_QUANTITY) throw new StockError('La production dépasse la quantité admise par le stock.');
  const end = effectiveEnd(closure);
  let lot = input.lot;
  // Date de régularisation (M5R, section D) : la fin réelle corrigée, sauf si elle précède
  // l’activation du suivi ou l’entrée du lot. Le mouvement d’origine garde sa date et la
  // clôture garde sa fin réelle biologique ; seul l’ajustement est daté de sa régularisation.
  const day = [end, meta?.activationDay ?? end, lot?.originDate ?? end].reduce((a, b) => a > b ? a : b);
  let created: StockLot | null = null;
  if (!lot) {
    if (delta < 0) throw new StockError('Aucun lot à corriger pour cette vague.');
    created = lot = {
      id: input.newId(), speciesId: wave.speciesId, origin: 'incubation', waveId: wave.id, originDate: day,
      hatchDate: input.firstHatch, label: null, note: null, createdAt: now, archivedAt: null,
    };
  }
  const first = !input.lotMovements.length;
  const movement: StockMovement = {
    id: input.newId(), seq: input.nextSeq, lotId: lot.id, type: first ? 'production' : 'production_adjust',
    direction: delta > 0 ? 1 : -1, quantity: Math.abs(delta), effectiveDate: day, recordedAt: now,
    note: first ? null : `Bilan corrigé : ${integrated} → ${alive} poussins vivants` +
      (day !== end ? ` (fin réelle du ${frenchDay(end)}, régularisé au ${frenchDay(day)}${lot.originDate === day ? ', entrée du lot' : ''})` : ''),
    waveId: wave.id, closureId: closure.id,
    correctsId: null, inventoryId: null,
  };
  const failure = negativeDay([...input.lotMovements, movement]);
  if (failure) {
    throw new StockError(`Le bilan corrigé (${alive} vivants au lieu de ${integrated}) rendrait le lot négatif le ${frenchDay(failure.day)} ` +
      `(${failure.balance}), car des sorties y sont déjà enregistrées. La clôture n’a pas été enregistrée. ` +
      'Corrigez d’abord les sorties erronées de ce lot dans le stock, puis clôturez à nouveau.');
  }
  // Une production positive réactive un lot archivé.
  const updated = created ?? (lot.archivedAt && delta > 0 ? { ...lot, archivedAt: null } : null);
  return { lot: updated, movement, link: { ...base, lotId: lot.id, state: 'integrated', quantity: alive } };
}

// ---- Contrôle d’un stock (restauration, export, chaque écriture) -----------------

/** Clôture telle que le stock la lit : son bilan figé et sa fin réelle. Les clôtures d’une vague sont dans leur ordre. */
export type StockClosure = Pick<HatchClosure, 'id' | 'actualEnd' | 'reopenedAt' | 'endCorrection'> & { snapshot: { alive: number | null } | null };
export type StockWave = { id: string; speciesId: string; closures: StockClosure[] };

function fail(message: string): never {
  throw new StockError(`Stock incohérent : ${message}.`);
}

function stamp(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) || !Number.isFinite(Date.parse(value))) fail(label);
  return value;
}

const ENTRY_LIKE: readonly MovementType[] = ['opening', ...ENTRY_TYPES];

/** Identifiants des mouvements annulés par une correction. */
export function correctedIds(movements: Pick<StockMovement, 'correctsId'>[]): Set<string> {
  return new Set(movements.flatMap((m) => m.correctsId ? [m.correctsId] : []));
}

/** Mouvements encore actifs : ni corrections, ni écritures annulées par une correction. */
export function activeMovements<T extends StockMovement>(movements: T[], corrected = correctedIds(movements)): T[] {
  return movements.filter((m) => m.type !== 'correction' && !corrected.has(m.id));
}

/** Somme des ajustements encore actifs de chaque inventaire, en un passage. */
function activeAdjustments(movements: StockMovement[], corrected: Set<string>): Map<string, number> {
  const totals = new Map<string, number>();
  for (const m of movements) if (m.inventoryId !== null && !corrected.has(m.id)) totals.set(m.inventoryId, (totals.get(m.inventoryId) ?? 0) + signed(m));
  return totals;
}

/** Fin réelle de référence d’une vague pour son lot de production : celle de sa dernière clôture. */
export function waveEnd(wave: Pick<StockWave, 'closures'> | null | undefined): string | null {
  const last = wave?.closures.at(-1);
  return last ? effectiveEnd(last as HatchClosure) : null;
}

/**
 * Vérifie les références, les quantités, les soldes et la concordance avec la production
 * source. `data` peut ne contenir qu’une partie du stock (contrôle ciblé d’une écriture) :
 * chaque lot présent doit alors l’être avec tous ses mouvements, et seuls les inventaires
 * de `inventoryScope` voient leurs ajustements additionnés (tous en contrôle complet).
 */
export function validateStock(data: StockData, waves: StockWave[], today: string, inventoryScope?: ReadonlySet<string>): void {
  const { meta } = data;
  if (!meta) {
    if (data.lots.length || data.movements.length || data.links.length || data.inventories.length || data.notices.length) fail('données sans activation');
    return;
  }
  stamp(meta.activatedAt, 'date d’activation');
  if (!isTrackingDate(meta.activationDay) || meta.activationDay > today) fail('jour d’activation');
  const waveById = new Map(waves.map((wave) => [wave.id, wave]));
  const lots = new Map<string, StockLot>();
  const productionLot = new Map<string, StockLot>();
  for (const lot of data.lots) {
    if (!lot.id || lots.has(lot.id)) fail('identifiant de lot');
    if (!SPECIES_IDS.has(lot.speciesId) || !Object.hasOwn(LOT_ORIGINS, lot.origin)) fail('espèce ou origine d’un lot');
    if (!isTrackingDate(lot.originDate) || lot.originDate < meta.activationDay || lot.originDate > today) fail('date d’origine d’un lot');
    if (lot.hatchDate !== null && (!isTrackingDate(lot.hatchDate) || lot.hatchDate > today)) fail('date d’éclosion d’un lot');
    stamp(lot.createdAt, 'date de création d’un lot');
    if (lot.archivedAt !== null) stamp(lot.archivedAt, 'date d’archivage d’un lot');
    checkLabel(lot.label);
    checkNote(lot.note, false);
    if (lot.waveId !== null) {
      const wave = waveById.get(lot.waveId);
      if (!wave) fail('lot lié à une vague absente');
      if (wave.speciesId !== lot.speciesId) fail('espèce d’un lot différente de sa vague');
      if (lot.origin !== 'incubation' && lot.origin !== 'opening') fail('lot externe lié à une vague');
    }
    if (lot.origin === 'incubation') {
      if (lot.waveId === null || productionLot.has(lot.waveId)) fail('lot de production sans vague ou en double');
      productionLot.set(lot.waveId, lot);
    }
    lots.set(lot.id, lot);
  }
  const inventories = new Map<string, StockInventory>();
  for (const entry of data.inventories) {
    if (!entry.id || inventories.has(entry.id) || !SPECIES_IDS.has(entry.speciesId)) fail('inventaire');
    if (entry.lotId !== null && lots.get(entry.lotId)?.speciesId !== entry.speciesId) fail('lot d’un inventaire');
    if (!isTrackingDate(entry.countedOn) || entry.countedOn < meta.activationDay || entry.countedOn > today) fail('date d’un inventaire');
    stamp(entry.recordedAt, 'enregistrement d’un inventaire');
    for (const value of [entry.theoretical, entry.observed]) {
      if (!Number.isSafeInteger(value) || value < 0 || value > MAX_STOCK_QUANTITY * 1000) fail('quantité d’un inventaire');
    }
    checkNote(entry.note, entry.observed !== entry.theoretical);
    if ((entry.voidedAt === null) !== (entry.voidReason === null)) fail('annulation d’un inventaire');
    if (entry.voidedAt !== null) {
      stamp(entry.voidedAt, 'annulation d’un inventaire');
      if (entry.voidedAt < entry.recordedAt) fail('annulation d’un inventaire');
      try {
        checkNote(entry.voidReason, true);
      } catch {
        fail('motif d’annulation d’un inventaire');
      }
    }
    inventories.set(entry.id, entry);
  }
  const notices = new Map<string, StockNotice>();
  const flagged = new Set<string>();
  for (const notice of data.notices) {
    if (!notice.id || notices.has(notice.id) || !(NOTICE_KINDS as readonly string[]).includes(notice.kind)) fail('signalement hérité');
    if (notice.acknowledgedAt !== null) stamp(notice.acknowledgedAt, 'vérification d’un signalement');
    if (notice.detail !== null && (typeof notice.detail !== 'string' || notice.detail.length > STOCK_NOTE_LIMIT)) fail('signalement hérité');
    const byInventory = notice.kind === 'inventory_excess';
    const byMovement = notice.kind === 'production_before_origin' || notice.kind === 'movement_before_end' || notice.kind === 'adjustment_date';
    // `adjustment_date` désigne à la fois l’ajustement (et son lot) et son inventaire.
    const withInventory = notice.kind === 'adjustment_date';
    if (byInventory ? !inventories.has(notice.inventoryId ?? '') || notice.lotId !== null || notice.movementId !== null
      : !lots.has(notice.lotId ?? '') || (withInventory ? !inventories.has(notice.inventoryId ?? '') : notice.inventoryId !== null) ||
        (byMovement ? notice.movementId === null : notice.movementId !== null)) {
      fail('signalement hérité');
    }
    notices.set(notice.id, notice);
    flagged.add(`${notice.kind}:${notice.movementId ?? notice.inventoryId ?? notice.lotId}`);
  }
  const movements = new Map<string, StockMovement>();
  const seqs = new Set<number>();
  const correction = new Map<string, StockMovement>();
  const byLot = new Map<string, StockMovement[]>();
  for (const movement of [...data.movements].sort((a, b) => a.seq - b.seq)) {
    const lot = lots.get(movement.lotId);
    const spec = MOVEMENT_TYPES[movement.type];
    if (!movement.id || movements.has(movement.id) || !lot || !spec) fail('mouvement orphelin ou en double');
    if (!Number.isSafeInteger(movement.seq) || movement.seq < 1 || seqs.has(movement.seq)) fail('ordre des mouvements');
    if ((movement.direction !== 1 && movement.direction !== -1) || (spec.direction !== 0 && spec.direction !== movement.direction)) fail('sens d’un mouvement');
    try {
      checkQuantity(movement.quantity);
      checkNote(movement.note, spec.note);
    } catch {
      fail('quantité ou motif d’un mouvement');
    }
    const early = movement.effectiveDate < lot.originDate &&
      !(movement.type === 'production_adjust' && flagged.has(`production_before_origin:${movement.id}`));
    if (!isTrackingDate(movement.effectiveDate) || early || movement.effectiveDate < meta.activationDay || movement.effectiveDate > today) fail('date d’un mouvement');
    stamp(movement.recordedAt, 'enregistrement d’un mouvement');
    const production = PRODUCTION_TYPES.includes(movement.type);
    if (production !== (movement.closureId !== null)) fail('bilan de clôture d’un mouvement');
    if (production) {
      if (lot.origin !== 'incubation' || movement.waveId !== lot.waveId) fail('production rattachée au mauvais lot');
      if (!waveById.get(lot.waveId!)!.closures.some((closure) => closure.id === movement.closureId)) fail('clôture absente');
    } else if (movement.waveId !== null && movement.waveId !== lot.waveId) fail('vague d’un mouvement');
    const first = !byLot.get(lot.id)?.length;
    if (movement.type === 'opening' && !(lot.origin === 'opening' && movement.effectiveDate === meta.activationDay)) fail('mouvement d’ouverture');
    if (first && (movement.direction < 0 || movement.effectiveDate !== lot.originDate)) fail('premier mouvement d’un lot');
    if (first && lot.origin === 'opening' && movement.type !== 'opening') fail('lot d’inventaire initial sans ouverture');
    if (first && lot.origin === 'incubation' && movement.type !== 'production') fail('lot de production sans entrée de production');
    if (first && lot.origin !== 'opening' && lot.origin !== 'incubation' && !(ENTRY_TYPES as readonly string[]).includes(movement.type)) fail('lot externe sans entrée');
    if (movement.correctsId !== null) {
      const target = movements.get(movement.correctsId);
      if (movement.type !== 'correction' || !target || correction.has(target.id) || target.type === 'correction' || PRODUCTION_TYPES.includes(target.type) ||
          target.lotId !== movement.lotId || target.direction !== -movement.direction || target.quantity !== movement.quantity ||
          target.effectiveDate !== movement.effectiveDate) fail('correction');
      correction.set(target.id, movement);
    } else if (movement.type === 'correction') fail('correction sans mouvement corrigé');
    if (movement.inventoryId !== null) {
      const inventory = inventories.get(movement.inventoryId);
      if (!inventory || (movement.type !== 'adjust_in' && movement.type !== 'adjust_out') || inventory.speciesId !== lot.speciesId ||
          (inventory.lotId !== null && inventory.lotId !== lot.id)) fail('ajustement d’inventaire');
    } else if (movement.type === 'adjust_in' || movement.type === 'adjust_out') fail('ajustement sans inventaire');
    seqs.add(movement.seq);
    movements.set(movement.id, movement);
    const list = byLot.get(lot.id) ?? [];
    list.push(movement);
    byLot.set(lot.id, list);
  }
  for (const notice of notices.values()) {
    if (notice.movementId === null) continue;
    const target = movements.get(notice.movementId);
    if (!target || target.lotId !== notice.lotId) fail('signalement hérité');
    if (notice.kind === 'production_before_origin' ? target.type !== 'production_adjust'
      : notice.kind === 'adjustment_date' ? target.inventoryId === null || target.inventoryId !== notice.inventoryId
        : PRODUCTION_TYPES.includes(target.type) || target.type === 'correction') fail('signalement hérité');
  }
  // Un ajustement actif est daté du jour de son inventaire : sinon le solde du jour compté
  // ne reflète pas le comptage alors que l’écart paraît traité. Seule exception : un
  // ajustement hérité, signalé au propriétaire (M5R, section I).
  for (const movement of activeMovements([...movements.values()], new Set(correction.keys()))) {
    if (movement.inventoryId === null || movement.effectiveDate === inventories.get(movement.inventoryId)!.countedOn) continue;
    if (!flagged.has(`adjustment_date:${movement.id}`)) fail('ajustement daté autrement que son inventaire');
  }
  for (const lot of lots.values()) {
    const list = byLot.get(lot.id) ?? [];
    if (!list.length) fail('lot sans mouvement');
    if (negativeDay(list)) fail(`solde négatif dans le lot ${lotName(lot)}`);
    if (lot.archivedAt !== null && lotBalance(list) !== 0) fail(`lot archivé contenant encore des poussins (${lotName(lot)})`);
    // Entrée fondatrice : une seule active. Une entrée suivante n’existe que comme remplacement,
    // enregistré juste après la correction qui annule la précédente (jamais une seconde ouverture).
    const entries = list.filter((m) => ENTRY_LIKE.includes(m.type));
    if (lot.origin === 'incubation' ? entries.length : entries.some((m) => m.type !== list[0].type)) fail('entrée supplémentaire dans un lot');
    for (let i = 0; i + 1 < entries.length; i++) {
      // Le remplacement est enregistré juste après la correction, dans la même opération.
      const undo = correction.get(entries[i].id);
      if (!undo || entries[i + 1].seq !== undo.seq + 1) fail('entrée remplacée sans correction préalable');
    }
    if (lot.origin !== 'incubation') continue;
    // Production : chaque mouvement reprend exactement le bilan figé de sa clôture.
    const wave = waveById.get(lot.waveId!)!;
    const position = new Map(wave.closures.map((closure, index) => [closure.id, index]));
    let total = 0;
    let last = -1;
    for (const movement of list.filter((m) => PRODUCTION_TYPES.includes(m.type))) {
      const index = position.get(movement.closureId!)!;
      const alive = wave.closures[index].snapshot?.alive ?? null;
      total += signed(movement);
      if (index <= last || alive === null || total !== alive) fail(`production différente du bilan de clôture (${lotName(lot)})`);
      last = index;
    }
    // Chronologie : un mouvement du stock suit la fin réelle de l’incubation (même jour admis).
    const end = waveEnd(wave);
    for (const movement of activeMovements(list.filter((m) => !PRODUCTION_TYPES.includes(m.type)), new Set(correction.keys()))) {
      if (end && movement.effectiveDate < end && !flagged.has(`movement_before_end:${movement.id}`)) fail(`mouvement antérieur à la fin réelle de l’incubation (${lotName(lot)})`);
    }
  }
  const adjusted = activeAdjustments(data.movements, new Set(correction.keys()));
  for (const inventory of inventories.values()) {
    if (inventoryScope && !inventoryScope.has(inventory.id)) continue;
    const total = adjusted.get(inventory.id) ?? 0;
    if (inventory.voidedAt !== null) {
      if (total !== 0) fail('inventaire annulé dont les ajustements restent actifs');
      continue;
    }
    const gap = inventory.observed - inventory.theoretical;
    if (total !== 0 && (Math.sign(total) !== Math.sign(gap) || Math.abs(total) > Math.abs(gap)) && !flagged.has(`inventory_excess:${inventory.id}`)) {
      fail('ajustements supérieurs à l’écart constaté');
    }
  }
  const links = new Set<string>();
  for (const link of data.links) {
    const wave = waveById.get(link.waveId);
    if (!wave || links.has(link.waveId)) fail('liaison de production');
    links.add(link.waveId);
    stamp(link.updatedAt, 'date d’une liaison');
    const lastClosure = wave.closures.at(-1) ?? null;
    if (link.closureId !== null && !wave.closures.some((closure) => closure.id === link.closureId)) fail('clôture d’une liaison');
    const lot = link.lotId === null ? null : lots.get(link.lotId);
    if (link.lotId !== null && !lot) fail('lot d’une liaison');
    if (link.state === 'integrated' || link.state === 'pending') {
      const production = productionLot.get(link.waveId) ?? null;
      if ((lot ?? null) !== production || link.closureId === null) fail('liaison sans lot de production cohérent');
      const total = (byLot.get(production?.id ?? '') ?? []).filter((m) => PRODUCTION_TYPES.includes(m.type)).reduce((sum, m) => sum + signed(m), 0);
      if (link.quantity !== total) fail('quantité intégrée différente des mouvements de production');
      // La liaison suit toujours le dernier bilan de la vague : intégré s’il est connu, en attente sinon.
      const alive = lastClosure?.snapshot?.alive ?? null;
      if (link.closureId !== lastClosure?.id || (link.state === 'integrated' ? alive !== link.quantity : alive !== null)) fail('liaison différente du dernier bilan de clôture');
    } else if (link.state === 'opening') {
      if (!lot || lot.origin !== 'opening' || lot.waveId !== link.waveId || link.quantity !== null || link.closureId !== null) fail('rattachement à l’inventaire initial');
    } else if (link.state === 'historical' || link.state === 'decision') {
      if (link.lotId !== null || link.quantity !== null) fail('liaison historique');
      if (link.state === 'historical' && link.closureId !== null) fail('liaison historique');
      if (link.state === 'decision' && (link.closureId === null || link.closureId !== lastClosure?.id ||
        (lastClosure.reopenedAt === null && effectiveEnd(lastClosure as HatchClosure) >= meta.activationDay))) fail('décision en attente sur une clôture récente');
      if (productionLot.has(link.waveId)) fail('lot de production d’une vague historique');
    } else fail('état d’une liaison');
  }
  for (const wave of waves) {
    if (wave.closures.length && !links.has(wave.id)) fail('clôture sans rapprochement avec le stock');
  }
  for (const lot of productionLot.values()) {
    if (!data.links.some((link) => link.lotId === lot.id && (link.state === 'integrated' || link.state === 'pending'))) fail('lot de production sans liaison');
  }
  for (const lot of lots.values()) {
    if (lot.origin === 'opening' && lot.waveId !== null && !data.links.some((link) => link.lotId === lot.id && link.state === 'opening')) {
      fail('lot d’inventaire initial rattaché sans liaison');
    }
  }
}

// ---- Reprise d’un historique M5 (M5R, section I) ----------------------------------

/**
 * Signale, sans rien réécrire, les écritures M5 que les règles M5R refuseraient.
 * Seule exception : un lot archivé qui contient des poussins est réactivé, comme le
 * ferait désormais l’écriture qui l’a rempli ; sa date d’archivage reste dans le signalement.
 * Idempotent : identifiants déterministes, signalements existants conservés.
 */
export function adoptLegacyStock(data: StockData, waves: StockWave[]): StockData {
  if (!data.meta) return data;
  const waveById = new Map(waves.map((wave) => [wave.id, wave]));
  const known = new Set(data.notices.map((notice) => notice.id));
  const notices = [...data.notices];
  const add = (notice: Omit<StockNotice, 'acknowledgedAt'>) => {
    if (known.has(notice.id)) return;
    known.add(notice.id);
    notices.push({ ...notice, acknowledgedAt: null });
  };
  const corrected = correctedIds(data.movements);
  const byLot = new Map<string, StockMovement[]>();
  for (const movement of [...data.movements].sort((a, b) => a.seq - b.seq)) byLot.set(movement.lotId, [...byLot.get(movement.lotId) ?? [], movement]);
  const lots = data.lots.map((lot) => {
    const list = byLot.get(lot.id) ?? [];
    for (const movement of list) {
      if (movement.type === 'production_adjust' && movement.effectiveDate < lot.originDate) {
        add({ id: `production_before_origin:${movement.id}`, kind: 'production_before_origin', lotId: lot.id, movementId: movement.id, inventoryId: null, detail: null });
      }
    }
    const end = lot.origin === 'incubation' ? waveEnd(waveById.get(lot.waveId ?? '')) : null;
    for (const movement of activeMovements(list.filter((m) => !PRODUCTION_TYPES.includes(m.type)), corrected)) {
      if (end && movement.effectiveDate < end) {
        add({ id: `movement_before_end:${movement.id}`, kind: 'movement_before_end', lotId: lot.id, movementId: movement.id, inventoryId: null, detail: end });
      }
    }
    if (lot.archivedAt !== null && lotBalance(list) > 0) {
      add({ id: `archived_with_stock:${lot.id}`, kind: 'archived_with_stock', lotId: lot.id, movementId: null, inventoryId: null, detail: lot.archivedAt });
      return { ...lot, archivedAt: null };
    }
    return lot;
  });
  const counted = new Map(data.inventories.map((inventory) => [inventory.id, inventory]));
  for (const movement of activeMovements(data.movements, corrected)) {
    const inventory = movement.inventoryId === null ? undefined : counted.get(movement.inventoryId);
    if (inventory && movement.effectiveDate !== inventory.countedOn) {
      add({ id: `adjustment_date:${movement.id}`, kind: 'adjustment_date', lotId: movement.lotId, movementId: movement.id, inventoryId: inventory.id, detail: inventory.countedOn });
    }
  }
  const adjusted = activeAdjustments(data.movements, corrected);
  for (const inventory of data.inventories) {
    if (inventory.voidedAt !== null) continue;
    const total = adjusted.get(inventory.id) ?? 0;
    const gap = inventory.observed - inventory.theoretical;
    if (total !== 0 && (Math.sign(total) !== Math.sign(gap) || Math.abs(total) > Math.abs(gap))) {
      add({ id: `inventory_excess:${inventory.id}`, kind: 'inventory_excess', lotId: null, movementId: null, inventoryId: inventory.id, detail: null });
    }
  }
  return { ...data, lots, notices };
}

// ---- Saisies --------------------------------------------------------------------

export function entryOrigin(type: EntryType): LotOrigin {
  return ENTRY_ORIGIN[type];
}

/**
 * Écart d’un inventaire qui reste à traiter : l’écart constaté moins ses ajustements
 * encore actifs (un ajustement annulé ne compte plus). 0 pour un constat annulé.
 * `movements` doit contenir les ajustements de l’inventaire et leurs corrections.
 */
export function inventoryRemaining(inventory: StockInventory, movements: StockMovement[]): number {
  if (inventory.voidedAt !== null) return 0;
  const corrected = correctedIds(movements);
  const gap = inventory.observed - inventory.theoretical;
  return gap - movements.filter((m) => m.inventoryId === inventory.id && !corrected.has(m.id)).reduce((sum, m) => sum + signed(m), 0);
}

// ---- Format portable (modèle de sauvegarde 8) -------------------------------------
// Les lots et les mouvements sont écrits en lignes compactes, précédées de la liste de
// leurs colonnes : 10 000 mouvements occupent environ 1 Mo au lieu de 2,5 Mo en objets.
// Le modèle 7 (M5R) ajoute l’annulation d’un inventaire et les signalements hérités ; le
// modèle 8 garde ses colonnes et admet le signalement `adjustment_date`.

export const PORTABLE_COLUMNS = {
  lots: ['id', 'speciesId', 'origin', 'waveId', 'originDate', 'hatchDate', 'label', 'note', 'createdAt', 'archivedAt', 'balance'],
  movements: ['id', 'seq', 'lotId', 'type', 'direction', 'quantity', 'effectiveDate', 'recordedAt', 'note', 'waveId', 'closureId', 'correctsId', 'inventoryId'],
  links: ['waveId', 'lotId', 'state', 'closureId', 'quantity', 'updatedAt'],
  inventories: ['id', 'speciesId', 'lotId', 'countedOn', 'recordedAt', 'theoretical', 'observed', 'note', 'voidedAt', 'voidReason'],
  notices: ['id', 'kind', 'lotId', 'movementId', 'inventoryId', 'detail', 'acknowledgedAt'],
} as const;
/** Colonnes du modèle 6 (M5), relues pour reprendre les sauvegardes M5. */
export const PORTABLE_COLUMNS_6 = {
  lots: PORTABLE_COLUMNS.lots, movements: PORTABLE_COLUMNS.movements, links: PORTABLE_COLUMNS.links,
  inventories: PORTABLE_COLUMNS.inventories.slice(0, 8),
} as const;
type Table = keyof typeof PORTABLE_COLUMNS;
export type PortableStock = {
  activatedAt: string; activationDay: string;
  columns: { [K in Table]: string[] };
} & { [K in Table]: unknown[][] };

/** `null` : stock non initialisé. Les soldes des lots sont joints pour être revérifiés à la lecture. */
export function stockToPortable(data: StockData | undefined | null): PortableStock | null {
  if (!data?.meta) return null;
  const balances = new Map<string, number>();
  for (const movement of data.movements) balances.set(movement.lotId, (balances.get(movement.lotId) ?? 0) + signed(movement));
  const rows = <T extends object>(table: Table, list: T[], extra: (item: T) => Record<string, unknown> = () => ({})) =>
    list.map((item) => {
      const full: Record<string, unknown> = { ...item, ...extra(item) };
      return PORTABLE_COLUMNS[table].map((column) => full[column] ?? null);
    });
  return {
    activatedAt: data.meta.activatedAt, activationDay: data.meta.activationDay,
    columns: {
      lots: [...PORTABLE_COLUMNS.lots], movements: [...PORTABLE_COLUMNS.movements], links: [...PORTABLE_COLUMNS.links],
      inventories: [...PORTABLE_COLUMNS.inventories], notices: [...PORTABLE_COLUMNS.notices],
    },
    lots: rows('lots', data.lots, (lot) => ({ balance: balances.get(lot.id) ?? 0 })),
    movements: rows('movements', [...data.movements].sort((a, b) => a.seq - b.seq)),
    links: rows('links', data.links),
    inventories: rows('inventories', data.inventories),
    // Point de récupération M5 : aucun signalement n’existait encore.
    notices: rows('notices', data.notices ?? []),
  };
}

const ID = /^[A-Za-z0-9._:+-]{1,128}$/;
type Kind = 'id' | 'id?' | 'text?' | 'int' | 'int?' | 'day' | 'day?' | 'stamp' | 'stamp?' | 'sign';
const KINDS: { [K in Table]: Kind[] } = {
  lots: ['id', 'text?', 'text?', 'id?', 'day', 'day?', 'text?', 'text?', 'stamp', 'stamp?', 'int'],
  movements: ['id', 'int', 'id', 'text?', 'sign', 'int', 'day', 'stamp', 'text?', 'id?', 'id?', 'id?', 'id?'],
  links: ['id', 'id?', 'text?', 'id?', 'int?', 'stamp'],
  inventories: ['id', 'text?', 'id?', 'day', 'stamp', 'int', 'int', 'text?', 'stamp?', 'text?'],
  notices: ['id', 'text?', 'id?', 'id?', 'id?', 'text?', 'stamp?'],
};

function cell(value: unknown, kind: Kind, label: string): unknown {
  const optional = kind.endsWith('?');
  if (value === null && optional) return null;
  const base = kind.replace('?', '');
  const ok =
    base === 'id' ? typeof value === 'string' && ID.test(value) :
    base === 'text' ? typeof value === 'string' && value.length <= 1000 :
    base === 'int' ? Number.isSafeInteger(value) :
    base === 'sign' ? value === 1 || value === -1 :
    base === 'day' ? typeof value === 'string' && isTrackingDate(value) :
    typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) && Number.isFinite(Date.parse(value));
  if (!ok) throw new StockError(`Stock incohérent : ${label}.`);
  return value;
}

/**
 * Conversion du stock portable en données, avec contrôle des colonnes et des types.
 * `model` 6 : sauvegarde M5, sans annulation d’inventaire ni signalement. Les modèles 7 et 8
 * ont les mêmes colonnes.
 */
export function readPortableStock(value: unknown, model: LegacyStockModel | 8 = 8): StockData & { balances: Map<string, number> } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new StockError('Stock incohérent : contenu.');
  const raw = value as Record<string, unknown>;
  const spec: Record<string, readonly string[]> = model === 6 ? PORTABLE_COLUMNS_6 : PORTABLE_COLUMNS;
  const tables = Object.keys(spec) as Table[];
  const keys = ['activatedAt', 'activationDay', 'columns', ...tables];
  if (Object.keys(raw).length !== keys.length || keys.some((key) => !Object.hasOwn(raw, key))) throw new StockError('Stock incohérent : contenu.');
  const columns = raw.columns as Record<string, unknown>;
  if (!columns || typeof columns !== 'object' || Object.keys(columns).length !== tables.length ||
      tables.some((table) => JSON.stringify(columns[table]) !== JSON.stringify(spec[table]))) {
    throw new StockError('Stock incohérent : colonnes inattendues.');
  }
  const table = <T>(name: Table): T[] => {
    const list = raw[name];
    if (!Array.isArray(list)) throw new StockError(`Stock incohérent : ${name}.`);
    return list.map((row) => {
      if (!Array.isArray(row) || row.length !== spec[name].length) throw new StockError(`Stock incohérent : ligne de ${name}.`);
      const entry = Object.fromEntries(spec[name].map((column, index) => [column, cell(row[index], KINDS[name][index], `${name}.${column}`)]));
      return (name === 'inventories' && model === 6 ? { ...entry, voidedAt: null, voidReason: null } : entry) as T;
    });
  };
  const text = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  const lots = table<StockLot & { balance: number }>('lots');
  return {
    meta: { activatedAt: cell(raw.activatedAt, 'stamp', 'date d’activation') as string, activationDay: cell(raw.activationDay, 'day', 'jour d’activation') as string },
    // Même ordre que la lecture SQLite, pour une vérification exacte après restauration.
    lots: lots.map(({ balance: _balance, ...lot }) => lot).sort((a, b) => text(a.createdAt, b.createdAt) || text(a.id, b.id)),
    movements: table<StockMovement>('movements').sort((a, b) => a.seq - b.seq),
    links: table<ProductionLink>('links').sort((a, b) => text(a.waveId, b.waveId)),
    inventories: table<StockInventory>('inventories').sort((a, b) => text(a.recordedAt, b.recordedAt) || text(a.id, b.id)),
    notices: model === 6 ? [] : table<StockNotice>('notices').sort((a, b) => text(a.id, b.id)),
    balances: new Map(lots.map((lot) => [lot.id, lot.balance])),
  };
}

function checkBalances(data: StockData, balances: Map<string, number>) {
  const computed = new Map<string, number>();
  for (const movement of data.movements) computed.set(movement.lotId, (computed.get(movement.lotId) ?? 0) + signed(movement));
  for (const lot of data.lots) {
    if ((computed.get(lot.id) ?? 0) !== balances.get(lot.id)) throw new StockError(`Stock incohérent : le solde enregistré du lot ${lotName(lot)} ne correspond pas à ses mouvements.`);
  }
}

/** Lecture stricte du stock portable : colonnes, types, références, production, soldes recalculés et soldes enregistrés. */
export function stockFromPortable(value: unknown, waves: StockWave[], today: string): StockData | null {
  if (value === null) return null;
  const { balances, ...data } = readPortableStock(value);
  validateStock(data, waves, today);
  checkBalances(data, balances);
  return data;
}

/** Modèles de stock portable antérieurs, repris à la lecture d’une sauvegarde. */
export type LegacyStockModel = 6 | 7;

/**
 * Sauvegarde M5 (modèle 6) ou M5R antérieure (modèle 7) : lecture stricte de ses colonnes
 * et de ses soldes, puis reprise de l’historique (signalements, réactivation) avant la
 * validation complète. La reprise est idempotente : un modèle 7 ne gagne que les
 * signalements `adjustment_date` qu’il n’avait pas.
 */
export function upgradeLegacyPortableStock(value: unknown, waves: StockWave[], model: LegacyStockModel): PortableStock | null {
  if (value === null) return null;
  const { balances, ...data } = readPortableStock(value, model);
  checkBalances(data, balances);
  return stockToPortable(adoptLegacyStock(data, waves));
}

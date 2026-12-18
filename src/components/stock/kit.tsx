/**
 * Éléments communs des écrans Stock (M5) : chargement à jour des données, états de
 * chargement et d’erreur (règles M4UXR), champs de saisie et lignes du journal. Mêmes
 * palette, police et formes que le reste d’Eier.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { dayKey } from '../../lib/stages';
import { getSpecies, shortName } from '../../lib/species';
import { LOT_ORIGINS, MOVEMENT_TYPES, frenchDay, lotName, type StockLot, type StockMovement } from '../../lib/stock';
import { themedStyles, useTheme } from '../../theme';
import { useApp } from '../AppProvider';
import { Text, TextInput } from '../ui';

export const num = (n: number) => n.toLocaleString('fr-FR');
export const signedNum = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${num(Math.abs(n))}`;
export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export { frenchDay, lotName };

/** Règle M5R : un lot archivé rempli de nouveau par une écriture est réactivé, et l’interface le dit. */
export function reactivatedText(names: string[]): string {
  if (!names.length) return '';
  return names.length === 1 ? `Le lot « ${names[0]} » contient de nouveau des poussins : il a été réactivé.`
    : `Ces lots contiennent de nouveau des poussins et ont été réactivés : ${names.map((name) => `« ${name} »`).join(', ')}.`;
}

export function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/stock');
}

export function speciesText(id: string) {
  const sp = getSpecies(id);
  return `${sp.emoji} ${shortName(sp)}`;
}

export function originText(lot: Pick<StockLot, 'origin'>) {
  return LOT_ORIGINS[lot.origin];
}

/** Âge affiché seulement lorsque la date d’éclosion est connue. */
export function ageText(hatchDate: string | null, today: string): string | null {
  if (!hatchDate) return null;
  const days = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${hatchDate}T12:00:00Z`)) / 86_400_000);
  if (days < 0) return null;
  if (days < 14) return `${days} j`;
  if (days < 70) return `${Math.floor(days / 7)} sem.`;
  return `${Math.floor(days / 30.44)} mois`;
}

export function movementLabel(movement: Pick<StockMovement, 'type' | 'direction'>) {
  const label = MOVEMENT_TYPES[movement.type].label;
  if (movement.type === 'production_adjust' || movement.type === 'correction') return `${label} (${movement.direction > 0 ? 'entrée' : 'sortie'})`;
  return label;
}

export type LoadState<T> = { data: T | null; stale: T | null; error: string | null; retry: () => void; status: 'loading' | 'ready' | 'error' };

/**
 * Lecture rattachée à la révision des données et au jour : seules des données lues pour
 * l’état actuel sont présentées comme à jour. Pendant une relecture, les précédentes
 * restent visibles mais marquées ; après une erreur, elles ne sont plus affichées.
 */
export function useStockLoad<T>(load: () => Promise<T>, params: string): LoadState<T> {
  const app = useApp();
  const key = `${app.revision}/${dayKey(app.today)}/${params}`;
  const [state, setState] = useState<{ key: string; data: T } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const loader = useRef(load);
  // Déclaré avant l’effet de focus : la lecture utilise toujours la dernière fonction.
  useEffect(() => { loader.current = load; });
  const loadedKey = state?.key;
  useFocusEffect(useCallback(() => {
    if (!app.initialized || loadedKey === key) return;
    let live = true;
    loader.current().then((data) => { if (live) setState({ key, data }); })
      .catch((error: unknown) => { if (live) setFailure({ key: `${key}#${attempt}`, message: error instanceof Error ? error.message : 'Lecture du stock impossible.' }); });
    return () => { live = false; };
  }, [app.initialized, key, attempt, loadedKey]));
  const data = state?.key === key ? state.data : null;
  const error = !data && failure?.key === `${key}#${attempt}` ? failure.message : null;
  return { data, stale: data || error ? null : state?.data ?? null, error, retry: () => setAttempt((value) => value + 1), status: data ? 'ready' : error ? 'error' : 'loading' };
}

export function LoadingCard({ label, updating }: { label: string; updating?: boolean }) {
  const s = useStockStyles();
  const { c } = useTheme();
  if (updating) {
    return <View style={s.updating} accessibilityLiveRegion="polite">
      <ActivityIndicator size="small" color={c.link} />
      <Text style={s.updatingText}>Mise à jour du stock…</Text>
    </View>;
  }
  return <View style={s.loading}><ActivityIndicator color={c.link} accessibilityLabel={label} /><Text style={s.muted}>{label}</Text></View>;
}

export function ErrorCard({ title, message, onRetry }: { title: string; message: string; onRetry: () => void }) {
  const s = useStockStyles();
  const { c } = useTheme();
  return <View style={[s.card, s.errorCard]} accessibilityLiveRegion="assertive">
    <Text style={s.cardTitle}>{title}</Text>
    <Text style={s.body}>Le stock n’a pas pu être lu. Rien n’a été modifié. {message}</Text>
    <Pressable onPress={onRetry} style={s.primary} accessibilityRole="button">
      <Icon name="refresh" size={20} color={c.onPrimary} />
      <Text style={s.primaryText}>Réessayer</Text>
    </Pressable>
  </View>;
}

export function Section({ children }: { children: ReactNode }) {
  const s = useStockStyles();
  return <Text style={s.section} accessibilityRole="header">{children}</Text>;
}

export function Tile({ label, value, tone }: { label: string; value: string; tone?: 'warn' }) {
  const s = useStockStyles();
  return <View style={[s.tile, tone === 'warn' && s.tileWarn]} accessible accessibilityLabel={`${label} : ${value}`}>
    <Text style={s.tileValue}>{value}</Text>
    <Text style={s.tileLabel}>{label}</Text>
  </View>;
}

export function Banner({ tone, icon, children }: { tone: 'warn' | 'info' | 'danger'; icon: keyof typeof Icon.glyphMap; children: ReactNode }) {
  const s = useStockStyles();
  const { c } = useTheme();
  const color = tone === 'danger' ? c.danger : tone === 'warn' ? c.warnText : c.link;
  return <View style={[s.banner, tone === 'danger' ? s.bannerDanger : tone === 'warn' ? s.bannerWarn : s.bannerInfo]}>
    <Icon name={icon} size={22} color={color} />
    <Text style={[s.bannerText, { color: tone === 'info' ? c.text : color }]}>{children}</Text>
  </View>;
}

export function PrimaryButton({ label, icon, onPress, disabled, busy }: { label: string; icon?: keyof typeof Icon.glyphMap; onPress: () => void; disabled?: boolean; busy?: boolean }) {
  const s = useStockStyles();
  const { c } = useTheme();
  return <Pressable onPress={onPress} disabled={disabled || busy} accessibilityRole="button" accessibilityState={{ disabled: disabled || busy, busy }}
    style={({ pressed }) => [s.primary, s.primaryWide, (disabled || busy) && s.disabled, pressed && s.pressed]}>
    {busy ? <ActivityIndicator color={c.onPrimary} /> : icon && <Icon name={icon} size={22} color={c.onPrimary} />}
    <Text style={s.primaryText}>{label}</Text>
  </Pressable>;
}

export function LinkRow({ icon, label, detail, onPress }: { icon: keyof typeof Icon.glyphMap; label: string; detail?: string; onPress: () => void }) {
  const s = useStockStyles();
  const { c } = useTheme();
  return <Pressable onPress={onPress} style={({ pressed }) => [s.linkRow, pressed && s.pressed]} accessibilityRole="button">
    <Icon name={icon} size={24} color={c.link} />
    <View style={{ flex: 1 }}>
      <Text style={s.linkLabel}>{label}</Text>
      {!!detail && <Text style={s.muted}>{detail}</Text>}
    </View>
    <Icon name="chevron-right" size={22} color={c.muted} />
  </Pressable>;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const s = useStockStyles();
  return <View style={s.field}>
    <Text style={s.fieldLabel}>{label}</Text>
    {children}
    {!!hint && <Text style={s.hint}>{hint}</Text>}
  </View>;
}

export function NumberInput({ value, onChange, label, placeholder }: { value: string; onChange: (value: string) => void; label: string; placeholder?: string }) {
  const s = useStockStyles();
  const { c } = useTheme();
  return <TextInput value={value} onChangeText={onChange} inputMode="numeric" accessibilityLabel={label} placeholder={placeholder}
    placeholderTextColor={c.muted} style={s.input} maxLength={9} />;
}

export function NoteInput({ value, onChange, label, placeholder }: { value: string; onChange: (value: string) => void; label: string; placeholder?: string }) {
  const s = useStockStyles();
  const { c } = useTheme();
  return <TextInput value={value} onChangeText={onChange} accessibilityLabel={label} placeholder={placeholder} placeholderTextColor={c.muted}
    style={[s.input, s.note]} multiline maxLength={400} />;
}

export function DateField({ value, onChange, label, max, min, optional }: {
  value: string | null; onChange: (value: string | null) => void; label: string; max: string; min?: string; optional?: boolean;
}) {
  const s = useStockStyles();
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const shown = value ?? max;
  return <View>
    <View style={s.dateRow}>
      <Pressable onPress={() => setOpen(true)} style={({ pressed }) => [s.input, s.dateButton, pressed && s.pressed]} accessibilityRole="button"
        accessibilityLabel={`${label} : ${value ? frenchDay(value) : 'non renseignée'}. Toucher pour changer.`}>
        <Icon name="calendar-outline" size={20} color={c.link} />
        <Text style={[s.dateText, !value && { color: c.muted }]}>{value ? `${frenchDay(value)}${value === max ? ' · aujourd’hui' : ''}` : 'Non renseignée'}</Text>
      </Pressable>
      {optional && value && <Pressable onPress={() => onChange(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Effacer : ${label}`}>
        <Icon name="close-circle-outline" size={26} color={c.muted} />
      </Pressable>}
    </View>
    {open && <DateTimePicker value={new Date(`${shown}T12:00:00`)} mode="date" maximumDate={new Date(`${max}T12:00:00`)}
      minimumDate={min ? new Date(`${min}T12:00:00`) : undefined}
      onChange={(event, date) => {
        setOpen(Platform.OS === 'ios');
        if (event.type === 'set' && date) onChange(isoDay(date));
      }} />}
  </View>;
}

export function Choice<T extends string>({ options, value, onChange }: { options: readonly (readonly [T, string])[]; value: T | null; onChange: (value: T) => void }) {
  const s = useStockStyles();
  return <View style={s.chips}>
    {options.map(([key, label]) => <Pressable key={key} onPress={() => onChange(key)} accessibilityRole="radio" accessibilityState={{ selected: value === key }}
      style={[s.chip, value === key && s.chipOn]}>
      <Text style={[s.chipText, value === key && s.chipTextOn]}>{label}</Text>
    </Pressable>)}
  </View>;
}

/** Ligne du journal : type, lot, date effective et quantité signée. */
export function MovementRow({ movement, lot, onPress, first, last, corrected }: {
  movement: StockMovement; lot?: { speciesId: string; label: string | null; origin: StockLot['origin']; originDate: string } | null;
  onPress?: () => void; first?: boolean; last?: boolean; corrected?: boolean;
}) {
  const s = useStockStyles();
  const { c } = useTheme();
  const value = movement.direction * movement.quantity;
  return <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined}
    style={({ pressed }) => [s.row, first && s.rowFirst, last && s.rowLast, !last && s.sep, pressed && onPress && s.pressed]}
    accessibilityLabel={`${movementLabel(movement)}, ${signedNum(value)}, le ${frenchDay(movement.effectiveDate)}${corrected ? ', corrigé' : ''}`}>
    <View style={{ flex: 1 }}>
      <Text style={[s.rowTitle, corrected && s.struck]} numberOfLines={1}>{movementLabel(movement)}</Text>
      <Text style={s.muted} numberOfLines={2}>
        {frenchDay(movement.effectiveDate)}{lot ? ` · ${speciesText(lot.speciesId)} · ${lotName(lot)}` : ''}
        {movement.note ? ` · ${movement.note}` : ''}{corrected ? ' · corrigé' : ''}
      </Text>
    </View>
    <Text style={[s.amount, { color: value > 0 ? c.success : c.danger }, corrected && s.struck]}>{signedNum(value)}</Text>
  </Pressable>;
}

export const useStockStyles = themedStyles((c) => ({
  safe: { flex: 1, backgroundColor: c.bg },
  content: { paddingHorizontal: 20, paddingBottom: 40 },
  section: { fontSize: 13, fontWeight: '700', color: c.muted, textTransform: 'uppercase', letterSpacing: 0.8, marginTop: 22, marginBottom: 8 },
  card: { backgroundColor: c.card, borderRadius: 20, padding: 16, marginTop: 4 },
  cardTitle: { fontSize: 17, fontWeight: '800', color: c.text },
  body: { fontSize: 15, color: c.soft, marginTop: 4, lineHeight: 21 },
  muted: { fontSize: 13, color: c.muted, marginTop: 2 },
  errorCard: { gap: 8, backgroundColor: c.dangerBg, marginTop: 16 },
  loading: { alignItems: 'center', gap: 10, paddingVertical: 32 },
  updating: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: c.pendingBg, borderRadius: 14, paddingHorizontal: 14, minHeight: 44, marginTop: 8 },
  updatingText: { fontSize: 14, fontWeight: '700', color: c.warnText },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { flexGrow: 1, flexBasis: '45%', backgroundColor: c.primaryTint, borderRadius: 14, padding: 12 },
  tileWarn: { backgroundColor: c.warnBg },
  tileValue: { fontSize: 26, fontWeight: '800', color: c.text, fontVariant: ['tabular-nums'] },
  tileLabel: { fontSize: 13, color: c.soft, marginTop: 2 },
  banner: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderRadius: 14, padding: 12, marginTop: 10 },
  bannerWarn: { backgroundColor: c.warnBg },
  bannerDanger: { backgroundColor: c.dangerBg },
  bannerInfo: { backgroundColor: c.primaryTint },
  bannerText: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  primary: { flexDirection: 'row', alignSelf: 'flex-start', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: c.primary, borderRadius: 14, paddingHorizontal: 16, minHeight: 48 },
  primaryWide: { alignSelf: 'stretch', minHeight: 54, borderRadius: 16, marginTop: 20 },
  primaryText: { color: c.onPrimary, fontSize: 16, fontWeight: '800' },
  secondary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 14, borderWidth: 1, borderColor: c.border, backgroundColor: c.card, paddingHorizontal: 14, minHeight: 48 },
  secondaryText: { color: c.link, fontSize: 15, fontWeight: '800' },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.card, borderRadius: 16, paddingHorizontal: 16, minHeight: 60, marginTop: 8 },
  linkLabel: { fontSize: 16, fontWeight: '700', color: c.text },
  field: { marginTop: 18 },
  fieldLabel: { fontSize: 15, fontWeight: '800', color: c.text, marginBottom: 8 },
  hint: { fontSize: 13, color: c.muted, marginTop: 6 },
  input: { backgroundColor: c.card, borderRadius: 14, borderWidth: 1, borderColor: c.border, paddingHorizontal: 14, minHeight: 52, fontSize: 18, color: c.text },
  note: { minHeight: 80, fontSize: 16, paddingTop: 12, textAlignVertical: 'top' },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dateButton: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  dateText: { fontSize: 17, fontWeight: '700', color: c.text },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: c.card, borderWidth: 1, borderColor: c.border },
  chipOn: { backgroundColor: c.primary, borderColor: c.primary },
  chipText: { fontSize: 14, fontWeight: '700', color: c.text },
  chipTextOn: { color: c.onPrimary, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 16, minHeight: 60, backgroundColor: c.card },
  rowFirst: { borderTopLeftRadius: 20, borderTopRightRadius: 20, marginTop: 4, paddingTop: 14 },
  rowLast: { borderBottomLeftRadius: 20, borderBottomRightRadius: 20, paddingBottom: 14 },
  sep: { borderBottomWidth: 1, borderBottomColor: c.border },
  rowTitle: { fontSize: 15, fontWeight: '700', color: c.text },
  amount: { fontSize: 18, fontWeight: '800', color: c.text, fontVariant: ['tabular-nums'] },
  struck: { textDecorationLine: 'line-through', opacity: 0.6 },
  dim: { opacity: 0.45 },
  empty: { fontSize: 15, color: c.muted, textAlign: 'center', paddingVertical: 24 },
}));

/** Nombre maximal de lots montés dans un formulaire ; au-delà, une recherche affine le choix. */
export const LOTS_SHOWN = 12;
const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Sélection bornée de lots (règle M4R) : les `keep` restent visibles même hors des premiers résultats. */
export function boundedLots<T extends Pick<StockLot, 'id' | 'label' | 'origin' | 'originDate'>>(lots: T[], query: string, keep: string[] = []) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const matching = lots.filter((lot) => words.every((word) => fold(`${lotName(lot)} ${LOT_ORIGINS[lot.origin]} ${frenchDay(lot.originDate)}`).includes(word)));
  const kept = lots.filter((lot) => keep.includes(lot.id) && !matching.slice(0, LOTS_SHOWN).includes(lot));
  const shown = [...kept, ...matching.slice(0, Math.max(0, LOTS_SHOWN - kept.length))];
  return { shown, hidden: matching.filter((lot) => !shown.includes(lot)).length, total: lots.length };
}

export function LotSearch({ value, onChange, total }: { value: string; onChange: (value: string) => void; total: number }) {
  const s = useStockStyles();
  const { c } = useTheme();
  if (total <= LOTS_SHOWN) return null;
  return <TextInput value={value} onChangeText={onChange} placeholder={`Rechercher parmi ${num(total)} lots (libellé, date…)`} placeholderTextColor={c.muted}
    style={[s.input, { fontSize: 16, marginBottom: 8 }]} accessibilityLabel="Rechercher un lot" />;
}

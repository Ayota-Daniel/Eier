/**
 * Inventaire physique (M5) : quantité théorique (journal), quantité observée et écart.
 * L’écart devient un ajustement motivé ; le solde n’est jamais remplacé directement.
 * Pour une espèce dont la répartition entre lots est inconnue, l’écart peut rester non
 * réparti (rapprochement signalé) : aucune attribution n’est inventée.
 */
import { useMemo, useState } from 'react';
import { Keyboard, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { getSpecies, shortName } from '../../lib/species';
import { correctMovement, loadInventory, loadInventoryContext, loadStockOverview, recordInventory, resolveInventory, voidInventory } from '../../lib/stockService';
import { dayKey } from '../../lib/stages';
import { useApp } from '../AppProvider';
import { useDialog } from '../AppDialog';
import { ScreenHeader } from '../ScreenHeader';
import { Text, TextInput } from '../ui';
import {
  Banner, boundedLots, Choice, DateField, ErrorCard, Field, LotSearch, frenchDay, goBack, LoadingCard, lotName, movementLabel, NoteInput, num, NumberInput, PrimaryButton,
  reactivatedText, signedNum, speciesText, Tile,
  useStockLoad, useStockStyles,
} from './kit';

type Lots = Awaited<ReturnType<typeof loadInventoryContext>>['lots'];
const parse = (value: string) => (/^\d+$/.test(value.trim()) ? Number(value.trim()) : NaN);

export function StockInventoryScreen() {
  const params = useLocalSearchParams<{ lot?: string; resolve?: string }>();
  return params.resolve ? <ResolveInventory id={params.resolve} /> : <NewInventory lotParam={params.lot ?? null} />;
}

function NewInventory({ lotParam }: { lotParam: string | null }) {
  const k = useStockStyles();
  const app = useApp();
  const dialog = useDialog();
  const today = dayKey(app.today).padStart(10, '0');
  const overview = useStockLoad(loadStockOverview, 'overview');
  const preset = overview.data?.lots.find((lot) => lot.id === lotParam) ?? null;
  const [speciesId, setSpeciesId] = useState<string | null>(null);
  const [scope, setScope] = useState<string | null>(lotParam);
  const [date, setDate] = useState<string | null>(today);
  const [observed, setObserved] = useState('');
  const [note, setNote] = useState('');
  const [split, setSplit] = useState<Record<string, string>>({});
  const [allocate, setAllocate] = useState<'now' | 'later'>('now');
  const [busy, setBusy] = useState(false);
  const chosen = speciesId ?? preset?.speciesId ?? null;
  const lotId = scope === 'all' ? null : scope;
  const species = useMemo(() => [...new Set((overview.data?.lots ?? []).filter((lot) => !lot.archivedAt).map((lot) => lot.speciesId))], [overview.data]);
  const speciesLots = (overview.data?.lots ?? []).filter((lot) => lot.speciesId === chosen && !lot.archivedAt);
  const [lotQuery, setLotQuery] = useState('');
  const scopeLots = boundedLots(speciesLots, lotQuery, scope && scope !== 'all' ? [scope] : []);
  const context = useStockLoad(async () => chosen && scope && date ? loadInventoryContext(chosen, lotId, date) : null, `${chosen}/${scope}/${date}`);
  const theoretical = context.data?.total ?? null;
  const count = parse(observed);
  const gap = theoretical !== null && Number.isSafeInteger(count) ? count - theoretical : null;

  const save = async () => {
    Keyboard.dismiss();
    if (busy || !chosen || !scope || !date) return;
    if (!Number.isSafeInteger(count)) return void dialog({ title: 'Quantité observée manquante', variant: 'warning', message: 'Indiquez le nombre de poussins comptés.' });
    if (gap && !note.trim()) return void dialog({ title: 'Motif manquant', variant: 'warning', message: 'Un écart d’inventaire doit être expliqué.' });
    const allocations = lotId || !gap || allocate === 'later' ? [] : toAllocations(split, gap);
    if (allocations === null) return void dialog({ title: 'Répartition invalide', variant: 'warning', message: `Répartissez exactement ${num(Math.abs(gap!))} poussin(s) entre les lots, ou enregistrez l’écart sans le répartir.` });
    setBusy(true);
    try {
      const { reactivated } = await recordInventory({ speciesId: chosen, lotId, countedOn: date, observed: count, note: note || null, allocations });
      app.dataChanged();
      void dialog({
        title: 'Inventaire enregistré', variant: 'success',
        message: (gap ? `Écart de ${signedNum(gap)} ${allocations.length || lotId ? 'ajusté' : 'à répartir plus tard (rapprochement signalé dans le stock)'}.` : 'Aucun écart : le stock correspond au comptage.') +
          (reactivated.length ? `\n\n${reactivatedText(reactivated)}` : ''),
      });
      goBack();
    } catch (error) {
      void dialog({ title: 'Inventaire refusé', variant: 'error', message: error instanceof Error ? error.message : 'Enregistrement impossible.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={k.safe} edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader title="Inventaire physique" onBack={goBack} />
      <ScrollView contentContainerStyle={k.content} keyboardShouldPersistTaps="handled">
        {!overview.data && !overview.error && <LoadingCard label="Lecture du stock…" />}
        {overview.error && <ErrorCard title="Stock indisponible" message={overview.error} onRetry={overview.retry} />}
        {overview.data?.meta && <>
          <Field label="Espèce">
            <Choice options={species.map((id) => [id, `${getSpecies(id).emoji} ${shortName(getSpecies(id))}`] as const)} value={chosen}
              onChange={(id) => { setSpeciesId(id); setScope(null); setSplit({}); }} />
          </Field>
          {chosen && <Field label="Comptage" hint="Comptez un lot précis, ou toute l’espèce si vous ne savez pas répartir les poussins entre lots.">
            <LotSearch value={lotQuery} onChange={setLotQuery} total={speciesLots.length} />
            <Choice options={[['all', 'Toute l’espèce'], ...scopeLots.shown.map((lot) => [lot.id, `${lotName(lot)} (${num(lot.balance)})`] as const)]}
              value={scope} onChange={(value) => { setScope(value); setSplit({}); }} />
            {scopeLots.hidden > 0 && <Text style={k.hint}>{num(scopeLots.hidden)} autre(s) lot(s) : affinez la recherche.</Text>}
          </Field>}
          {scope && <>
            <Field label="Date du comptage">
              <DateField value={date} onChange={setDate} label="Date du comptage" max={today} min={overview.data.meta.activationDay} />
            </Field>
            <Field label="Quantité observée">
              <NumberInput value={observed} onChange={setObserved} label="Quantité observée" placeholder="Poussins comptés" />
            </Field>
            {context.error && <ErrorCard title="Quantité théorique indisponible" message={context.error} onRetry={context.retry} />}
            <View style={[k.tiles, { marginTop: 14 }]}>
              <Tile label={`Théorique au ${date ? frenchDay(date) : '—'}`} value={theoretical === null ? '…' : num(theoretical)} />
              <Tile label="Observé" value={Number.isSafeInteger(count) ? num(count) : '—'} />
              <Tile label="Écart" value={gap === null ? '—' : signedNum(gap)} tone={gap ? 'warn' : undefined} />
            </View>
            {gap !== null && gap !== 0 && <>
              <Banner tone="info" icon="information-outline">
                Le solde n’est pas remplacé : un ajustement de {signedNum(gap)} est enregistré avec votre motif, et l’inventaire reste dans l’historique.
              </Banner>
              <Field label="Motif de l’écart (obligatoire)">
                <NoteInput value={note} onChange={setNote} label="Motif de l’écart" placeholder="Ex. : deux poussins introuvables" />
              </Field>
              {!lotId && <AllocationEditor lots={context.data?.lots ?? []} gap={gap} split={split} onSplit={setSplit} mode={allocate} onMode={setAllocate} />}
            </>}
            <PrimaryButton label="Valider l’inventaire" icon="clipboard-check-outline" busy={busy} disabled={theoretical === null} onPress={() => void save()} />
          </>}
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}

function toAllocations(split: Record<string, string>, gap: number): { lotId: string; quantity: number }[] | null {
  const entries = Object.entries(split).map(([lotId, value]) => ({ lotId, value: value.trim() ? parse(value) : 0 }));
  if (entries.some((entry) => !Number.isSafeInteger(entry.value))) return null;
  const total = entries.reduce((sum, entry) => sum + entry.value, 0);
  if (total !== Math.abs(gap)) return null;
  return entries.filter((entry) => entry.value > 0).map((entry) => ({ lotId: entry.lotId, quantity: Math.sign(gap) * entry.value }));
}

function AllocationEditor({ lots, gap, split, onSplit, mode, onMode, fixed }: {
  lots: Lots; gap: number; split: Record<string, string>; onSplit: (value: Record<string, string>) => void; mode: 'now' | 'later'; onMode: (mode: 'now' | 'later') => void;
  fixed?: boolean;
}) {
  const k = useStockStyles();
  const [query, setQuery] = useState('');
  // Répartition bornée : les lots déjà renseignés restent affichés.
  const bounded = boundedLots(lots.map((item) => item.lot), query, Object.keys(split).filter((id) => split[id]?.trim()));
  const visible = lots.filter((item) => bounded.shown.includes(item.lot));
  const total = Object.values(split).reduce((sum, value) => sum + (Number.isSafeInteger(parse(value)) ? parse(value) : 0), 0);
  return <>
    {!fixed && <Field label="Répartition entre les lots">
      <Choice options={[['now', 'Je sais répartir'], ['later', 'Je ne sais pas encore']] as const} value={mode} onChange={onMode} />
    </Field>}
    {mode === 'later' ? <Banner tone="warn" icon="scale-unbalanced">
      L’écart sera enregistré sans être attribué à un lot. Il restera signalé dans le stock jusqu’à sa répartition.
    </Banner> : <View style={[k.card, { marginTop: 8 }]}>
      <Text style={k.body}>{gap < 0 ? 'Poussins manquants' : 'Poussins en plus'} par lot · {num(total)} / {num(Math.abs(gap))}</Text>
      <LotSearch value={query} onChange={setQuery} total={lots.length} />
      {visible.map(({ lot, atDay }) => <View key={lot.id} style={[k.dateRow, { marginTop: 10 }]}>
        <View style={{ flex: 1 }}>
          <Text style={k.rowTitle}>{lotName(lot)}</Text>
          <Text style={k.muted}>{num(atDay)} en théorie</Text>
        </View>
        <TextInput value={split[lot.id] ?? ''} onChangeText={(value) => onSplit({ ...split, [lot.id]: value })} inputMode="numeric" maxLength={7}
          style={[k.input, { width: 96, textAlign: 'center' }]} accessibilityLabel={`${gap < 0 ? 'Manquants' : 'En plus'} dans ${lotName(lot)}`} placeholder="0" />
      </View>)}
      {bounded.hidden > 0 && <Text style={k.hint}>{num(bounded.hidden)} autre(s) lot(s) : affinez la recherche.</Text>}
    </View>}
  </>;
}

/**
 * Régularisation d’un inventaire (M5R) : l’écart qui reste à traiter se répartit entre les
 * lots, ou le constat erroné est annulé explicitement (motif obligatoire, ajustements
 * actifs compensés). Le constat d’origine n’est jamais modifié.
 */
function ResolveInventory({ id }: { id: string }) {
  const k = useStockStyles();
  const app = useApp();
  const dialog = useDialog();
  const load = useStockLoad(() => loadInventory(id), id);
  const [split, setSplit] = useState<Record<string, string>>({});
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const view = load.data;
  const done = (reactivated: string[], title: string, message: string) => {
    app.dataChanged();
    void dialog({ title, variant: 'success', message: reactivated.length ? `${message}\n\n${reactivatedText(reactivated)}` : message });
    goBack();
  };
  const save = async () => {
    if (!view || busy) return;
    const allocations = toAllocations(split, view.remaining);
    if (!allocations?.length) return void dialog({ title: 'Répartition invalide', variant: 'warning', message: `Répartissez exactement ${num(Math.abs(view.remaining))} poussin(s) entre les lots.` });
    setBusy(true);
    try {
      done((await resolveInventory(id, allocations)).reactivated, 'Écart régularisé', `Ajustement de ${signedNum(view.remaining)} enregistré.`);
    } catch (error) {
      void dialog({ title: 'Répartition refusée', variant: 'error', message: error instanceof Error ? error.message : 'Enregistrement impossible.' });
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    Keyboard.dismiss();
    if (!view || busy) return;
    if (!reason.trim()) return void dialog({ title: 'Motif manquant', variant: 'warning', message: 'Indiquez pourquoi ce constat d’inventaire était erroné.' });
    const active = view.adjustments.filter((m) => !m.corrected);
    const choice = await dialog({
      title: 'Annuler ce constat ?', variant: 'confirmation',
      message: `Le constat du ${frenchDay(view.inventory.countedOn)} restera dans l’historique, marqué comme annulé avec votre motif.` +
        (active.length ? ` ${active.length} ajustement(s) actif(s) seront compensés par une correction.` : ''),
      actions: [{ key: 'cancel', label: 'Garder le constat', tone: 'secondary' }, { key: 'void', label: 'Annuler le constat' }],
    });
    if (choice !== 'void') return;
    setBusy(true);
    try {
      done((await voidInventory(id, reason)).reactivated, 'Constat annulé', 'Le constat est annulé. Enregistrez un nouvel inventaire si nécessaire.');
    } catch (error) {
      void dialog({ title: 'Annulation refusée', variant: 'error', message: error instanceof Error ? error.message : 'Enregistrement impossible.' });
    } finally {
      setBusy(false);
    }
  };
  /** Ajustement hérité daté autrement que l’inventaire : corrigé, puis remplacé au jour compté (historisé). */
  const redate = async (m: NonNullable<typeof view>['adjustments'][number]) => {
    if (!view || busy) return;
    const day = frenchDay(view.inventory.countedOn);
    const choice = await dialog({
      title: 'Redater cet ajustement ?', variant: 'confirmation',
      message: `L’ajustement de ${signedNum(m.direction * m.quantity)} du ${frenchDay(m.effectiveDate)} reste dans l’historique, annulé par une correction. ` +
        `Le même ajustement est enregistré au ${day}, jour de l’inventaire.`,
      actions: [{ key: 'cancel', label: 'Plus tard', tone: 'secondary' }, { key: 'redate', label: `Dater du ${day}` }],
    });
    if (choice !== 'redate') return;
    setBusy(true);
    try {
      const { reactivated } = await correctMovement({
        movementId: m.id, reason: `Ajustement redaté au jour de l’inventaire (${day})`,
        replacement: { quantity: m.quantity, effectiveDate: view.inventory.countedOn },
      });
      done(reactivated, 'Ajustement redaté', `L’ajustement de ${signedNum(m.direction * m.quantity)} est désormais daté du ${day}.`);
    } catch (error) {
      void dialog({ title: 'Régularisation refusée', variant: 'error', message: error instanceof Error ? error.message : 'Enregistrement impossible.' });
    } finally {
      setBusy(false);
    }
  };
  const inventory = view?.inventory;
  const misdated = view?.adjustments.filter((m) => m.misdated) ?? [];
  const scope = inventory?.lotId ? view?.lots.find((item) => item.lot.id === inventory.lotId)?.lot : null;
  return (
    <SafeAreaView style={k.safe} edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader title="Régulariser un inventaire" onBack={goBack} />
      <ScrollView contentContainerStyle={k.content} keyboardShouldPersistTaps="handled">
        {!view && !load.error && <LoadingCard label="Lecture de l’inventaire…" />}
        {load.error && <ErrorCard title="Inventaire indisponible" message={load.error} onRetry={load.retry} />}
        {view && inventory && <>
          <View style={[k.card, { marginTop: 8 }]}>
            <Text style={k.cardTitle}>Inventaire du {frenchDay(inventory.countedOn)} · {speciesText(inventory.speciesId)}{scope ? ` · ${lotName(scope)}` : ''}</Text>
            <Text style={k.body}>Théorique {num(inventory.theoretical)} · observé {num(inventory.observed)} · écart {signedNum(inventory.observed - inventory.theoretical)}{inventory.note ? `\n${inventory.note}` : ''}</Text>
            {view.adjustments.map((m) => <Text key={m.id} style={[k.muted, m.corrected && { textDecorationLine: 'line-through' }]}>
              {movementLabel(m)} {signedNum(m.direction * m.quantity)}{m.corrected ? ' · annulé' : m.misdated ? ` · daté du ${frenchDay(m.effectiveDate)}` : ''}
            </Text>)}
            {!inventory.voidedAt && <Text style={[k.body, { fontWeight: '800' }]}>Reste à traiter : {signedNum(view.remaining)}</Text>}
          </View>
          {inventory.voidedAt ? <Banner tone="info" icon="close-circle-outline">
            Constat annulé le {frenchDay(inventory.voidedAt.slice(0, 10))} : {inventory.voidReason}
          </Banner> : <>
            {misdated.map((m) => <View key={m.id}>
              <Banner tone="warn" icon="calendar-alert">
                L’ajustement de {signedNum(m.direction * m.quantity)} est daté du {frenchDay(m.effectiveDate)}, pas du jour de l’inventaire : le solde du {frenchDay(inventory.countedOn)} ne reflète pas le comptage.
                Enregistré par une version précédente, il est resté inchangé.
              </Banner>
              <PrimaryButton label={`Dater du ${frenchDay(inventory.countedOn)}`} icon="calendar-check" busy={busy} onPress={() => void redate(m)} />
            </View>)}
            {view.remaining === 0 ? !misdated.length && <Banner tone="info" icon="check">Cet écart est entièrement régularisé.</Banner> : <>
              <AllocationEditor lots={view.lots} gap={view.remaining} split={split} onSplit={setSplit} mode="now" onMode={() => undefined} fixed />
              <PrimaryButton label="Enregistrer l’ajustement" icon="check" busy={busy} onPress={() => void save()} />
            </>}
            {!voiding ? <Pressable onPress={() => setVoiding(true)} style={[k.secondary, { marginTop: 10 }]} accessibilityRole="button">
              <Text style={k.secondaryText}>Le comptage était faux : annuler ce constat</Text>
            </Pressable> : <>
              <Field label="Motif de l’annulation (obligatoire)">
                <NoteInput value={reason} onChange={setReason} label="Motif de l’annulation" placeholder="Ex. : un parquet oublié lors du comptage" />
              </Field>
              <Pressable onPress={() => void cancel()} disabled={busy} style={[k.secondary, { marginTop: 10 }]} accessibilityRole="button">
                <Text style={k.secondaryText}>Annuler ce constat</Text>
              </Pressable>
            </>}
          </>}
          <Pressable onPress={goBack} style={[k.secondary, { marginTop: 10 }]} accessibilityRole="button"><Text style={k.secondaryText}>Plus tard</Text></Pressable>
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}

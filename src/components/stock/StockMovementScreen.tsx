/**
 * Saisie d’une entrée, d’une sortie ou d’une mortalité (M5), sur une page dédiée.
 * Une sortie se rattache toujours à un lot choisi explicitement, avec sa quantité disponible.
 * Les contrôles (quantité, date, solde jamais négatif) sont refaits par le service métier.
 */
import { useMemo, useState } from 'react';
import { Keyboard, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { useLocalSearchParams } from 'expo-router';
import { DEFAULT_SPECIES_ID, getSpecies, shortName } from '../../lib/species';
import { MOVEMENT_TYPES, type EntryType, type ExitType } from '../../lib/stock';
import { loadStockOverview, recordEntry, recordExit } from '../../lib/stockService';
import { dayKey } from '../../lib/stages';
import { useApp } from '../AppProvider';
import { useDialog } from '../AppDialog';
import { ScreenHeader } from '../ScreenHeader';
import { SpeciesSheet } from '../SpeciesPicker';
import { Text, TextInput } from '../ui';
import {
  boundedLots, Choice, DateField, ErrorCard, LotSearch, Field, frenchDay, goBack, LoadingCard, lotName, NoteInput, num, NumberInput, originText, PrimaryButton, useStockLoad, useStockStyles,
} from './kit';

type Kind = 'entry' | 'exit' | 'mortality';
const ENTRY_OPTIONS = [['purchase', 'Achat'], ['donation_in', 'Don reçu'], ['other_in', 'Autre entrée']] as const;
const EXIT_OPTIONS = [['sale', 'Vente'], ['donation_out', 'Don'], ['transfer_out', 'Transfert vers l’extérieur'], ['other_out', 'Autre sortie']] as const;
const TITLES: Record<Kind, string> = { entry: 'Entrée de poussins', exit: 'Sortie de poussins', mortality: 'Mortalité' };

export function StockMovementScreen() {
  const k = useStockStyles();
  const app = useApp();
  const dialog = useDialog();
  const params = useLocalSearchParams<{ kind?: string; lot?: string }>();
  const kind: Kind = params.kind === 'exit' || params.kind === 'mortality' ? params.kind : 'entry';
  const load = useStockLoad(loadStockOverview, 'overview');
  const view = load.data;
  const today = dayKey(app.today).padStart(10, '0');
  const [entryType, setEntryType] = useState<EntryType>('purchase');
  const [exitType, setExitType] = useState<ExitType | null>(kind === 'mortality' ? 'mortality' : null);
  const [speciesId, setSpeciesId] = useState<string | null>(kind === 'entry' ? DEFAULT_SPECIES_ID : null);
  const [speciesOpen, setSpeciesOpen] = useState(false);
  const [lotId, setLotId] = useState<string | null>(params.lot ?? null);
  const [quantity, setQuantity] = useState('');
  const [date, setDate] = useState<string | null>(today);
  const [hatchDate, setHatchDate] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [lotQuery, setLotQuery] = useState('');

  const lots = useMemo(() => (view?.lots ?? []).filter((lot) => lot.balance > 0 && !lot.archivedAt), [view]);
  const preset = lots.find((lot) => lot.id === params.lot);
  const chosenSpecies = speciesId ?? preset?.speciesId ?? null;
  const species = useMemo(() => [...new Set(lots.map((lot) => lot.speciesId))], [lots]);
  const choices = lots.filter((lot) => lot.speciesId === chosenSpecies);
  const lot = lots.find((item) => item.id === lotId) ?? null;
  // Liste bornée (règle M4R) : jamais des centaines de lots montés dans la page.
  const { shown, hidden } = boundedLots(choices, lotQuery, lotId ? [lotId] : []);
  const type = kind === 'entry' ? entryType : exitType;
  const needsNote = type !== null && MOVEMENT_TYPES[type].note;
  const amount = /^\d+$/.test(quantity.trim()) ? Number(quantity.trim()) : NaN;

  const save = async () => {
    Keyboard.dismiss();
    if (busy) return;
    const problem = !Number.isSafeInteger(amount) || amount < 1 ? 'Indiquez une quantité entière positive.'
      : kind !== 'entry' && !lot ? 'Choisissez le lot concerné.'
        : kind === 'exit' && !exitType ? 'Choisissez le type de sortie.'
          : !date ? 'Indiquez la date.'
            : needsNote && !note.trim() ? 'Indiquez le motif.'
              : lot && amount > lot.balance ? `Ce lot ne contient que ${num(lot.balance)} poussin(s).` : null;
    if (problem) {
      void dialog({ title: 'Saisie incomplète', variant: 'warning', message: problem });
      return;
    }
    setBusy(true);
    try {
      if (kind === 'entry') {
        await recordEntry({ type: entryType, speciesId: chosenSpecies!, quantity: amount, effectiveDate: date!, hatchDate, label: label || null, note: note || null });
      } else {
        await recordExit({ type: exitType!, lotId: lot!.id, quantity: amount, effectiveDate: date!, note: note || null });
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      app.dataChanged();
      goBack();
    } catch (error) {
      void dialog({ title: 'Mouvement refusé', variant: 'error', message: error instanceof Error ? error.message : 'Enregistrement impossible.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={k.safe} edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader title={TITLES[kind]} onBack={goBack} />
      <ScrollView contentContainerStyle={k.content} keyboardShouldPersistTaps="handled">
        {!view && !load.error && <LoadingCard label="Lecture du stock…" />}
        {load.error && <ErrorCard title="Stock indisponible" message={load.error} onRetry={load.retry} />}
        {view && !view.meta && <Text style={k.body}>Initialisez d’abord le stock depuis l’onglet Stock.</Text>}
        {view?.meta && <>
          {kind === 'entry' && <>
            <Field label="Provenance">
              <Choice options={ENTRY_OPTIONS} value={entryType} onChange={setEntryType} />
            </Field>
            <Field label="Espèce">
              <Pressable onPress={() => setSpeciesOpen(true)} style={[k.input, { justifyContent: 'center' }]} accessibilityRole="button"
                accessibilityLabel={`Espèce : ${shortName(getSpecies(chosenSpecies))}. Toucher pour changer.`}>
                <Text style={k.dateText}>{getSpecies(chosenSpecies).emoji} {getSpecies(chosenSpecies).name}</Text>
              </Pressable>
            </Field>
            <Text style={k.muted}>Chaque entrée crée un nouveau lot : il n’est jamais fusionné avec un autre, même identique en apparence.</Text>
          </>}
          {kind !== 'entry' && <>
            {kind === 'exit' && <Field label="Type de sortie" hint="Quantité seulement : aucun prix n’est enregistré.">
              <Choice options={EXIT_OPTIONS} value={exitType} onChange={setExitType} />
            </Field>}
            {kind === 'mortality' && <Text style={[k.body, { marginTop: 12 }]}>
              Décès survenus après la clôture de l’incubation. Ils réduisent le stock sans modifier la production historique de la vague.
            </Text>}
            <Field label="Espèce">
              {species.length ? <Choice options={species.map((id) => [id, `${getSpecies(id).emoji} ${shortName(getSpecies(id))}`] as const)}
                value={chosenSpecies} onChange={(id) => { setSpeciesId(id); setLotId(null); setLotQuery(''); }} /> : <Text style={k.muted}>Aucun lot ne contient de poussins.</Text>}
            </Field>
            {chosenSpecies && <Field label="Lot" hint="Choisissez le lot réellement concerné : aucune sortie n’est attribuée automatiquement.">
              <LotSearch value={lotQuery} onChange={setLotQuery} total={choices.length} />
              {shown.map((item, index) => <Pressable key={item.id} onPress={() => setLotId(item.id)} accessibilityRole="radio" accessibilityState={{ selected: lotId === item.id }}
                style={[k.row, index === 0 && k.rowFirst, index === shown.length - 1 && k.rowLast, index < shown.length - 1 && k.sep, lotId === item.id && k.chipOn]}>
                <View style={{ flex: 1 }}>
                  <Text style={[k.rowTitle, lotId === item.id && k.chipTextOn]}>{lotName(item)}</Text>
                  <Text style={[k.muted, lotId === item.id && k.chipTextOn]}>{originText(item)} · {frenchDay(item.originDate)}</Text>
                </View>
                <Text style={[k.amount, lotId === item.id && k.chipTextOn]}>{num(item.balance)}</Text>
              </Pressable>)}
              {hidden > 0 && <Text style={k.hint}>{num(hidden)} autre(s) lot(s) : affinez la recherche.</Text>}
              {!shown.length && <Text style={k.hint}>Aucun lot ne correspond.</Text>}
            </Field>}
          </>}
          <Field label="Quantité" hint={lot ? `${num(lot.balance)} disponible(s) dans ce lot.` : undefined}>
            <NumberInput value={quantity} onChange={setQuantity} label="Quantité" placeholder="0" />
          </Field>
          <Field label={kind === 'entry' ? 'Date d’entrée' : kind === 'mortality' ? 'Date du décès' : 'Date de sortie'}
            hint="Date réelle du mouvement : une saisie tardive reste possible.">
            <DateField value={date} onChange={setDate} label="Date" max={today} min={lot?.originDate ?? view.meta.activationDay} />
          </Field>
          {kind === 'entry' && <>
            <Field label="Date d’éclosion" hint="Facultative : l’âge du lot n’est affiché que si elle est connue.">
              <DateField value={hatchDate} onChange={setHatchDate} label="Date d’éclosion" max={date ?? today} optional />
            </Field>
            <Field label="Libellé du lot" hint="Facultatif : provenance, bande, couleur de bague…">
              <TextInput value={label} onChangeText={setLabel} maxLength={60} style={k.input} accessibilityLabel="Libellé du lot" />
            </Field>
          </>}
          <Field label={needsNote ? 'Motif (obligatoire)' : 'Note'}>
            <NoteInput value={note} onChange={setNote} label={needsNote ? 'Motif' : 'Note'} placeholder={needsNote ? 'Expliquez ce mouvement' : 'Facultative'} />
          </Field>
          <PrimaryButton label="Enregistrer" icon="check" busy={busy} onPress={() => void save()} />
        </>}
      </ScrollView>
      <SpeciesSheet visible={speciesOpen} selectedId={chosenSpecies ?? DEFAULT_SPECIES_ID} onClose={() => setSpeciesOpen(false)}
        onSelect={(sp) => { setSpeciesId(sp.id); setSpeciesOpen(false); }} />
    </SafeAreaView>
  );
}

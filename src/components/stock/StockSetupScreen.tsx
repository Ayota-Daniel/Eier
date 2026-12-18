/**
 * Initialisation explicite du stock (M5). Le propriétaire déclare les poussins réellement
 * présents, par espèce et par lot, ou confirme un stock initial nul. Ces déclarations
 * deviennent de vrais mouvements d’ouverture datés du jour d’activation. Les incubations
 * déjà clôturées ne sont jamais converties automatiquement : elles restent hors stock,
 * sauf si un lot déclaré y est rattaché (alors aucune seconde entrée n’est créée).
 */
import { useMemo, useState } from 'react';
import { Keyboard, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { getSpecies, shortName } from '../../lib/species';
import { initializeStock, loadSetupContext } from '../../lib/stockService';
import { dayKey } from '../../lib/stages';
import { useTheme } from '../../theme';
import { useApp } from '../AppProvider';
import { useDialog } from '../AppDialog';
import { ScreenHeader } from '../ScreenHeader';
import { SpeciesSheet } from '../SpeciesPicker';
import { Text, TextInput } from '../ui';
import { Banner, Choice, DateField, ErrorCard, Field, frenchDay, goBack, LoadingCard, num, NumberInput, PrimaryButton, Section, useStockLoad, useStockStyles } from './kit';

type Draft = { key: number; speciesId: string; quantity: string; hatchDate: string | null; label: string; waveId: string | null };
const WAVES_SHOWN = 12;

export function StockSetupScreen() {
  const k = useStockStyles();
  const { c } = useTheme();
  const app = useApp();
  const dialog = useDialog();
  const load = useStockLoad(loadSetupContext, 'setup');
  const today = dayKey(app.today).padStart(10, '0');
  const [rows, setRows] = useState<Draft[]>([]);
  const [zero, setZero] = useState(false);
  const [picking, setPicking] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const view = load.data;
  const produced = useMemo(() => view?.waves.filter((wave) => wave.everClosed) ?? [], [view]);
  const attached = new Set(rows.map((row) => row.waveId).filter(Boolean));

  const update = (key: number, patch: Partial<Draft>) => setRows(rows.map((row) => row.key === key ? { ...row, ...patch } : row));
  const add = () => {
    setZero(false);
    setRows([...rows, { key: Date.now(), speciesId: rows.at(-1)?.speciesId ?? 'poule', quantity: '', hatchDate: null, label: '', waveId: null }]);
  };

  const save = async () => {
    Keyboard.dismiss();
    if (busy) return;
    const lots = rows.map((row) => ({ ...row, amount: /^\d+$/.test(row.quantity.trim()) ? Number(row.quantity.trim()) : NaN }));
    if (!lots.length && !zero) return void dialog({ title: 'Rien à déclarer ?', variant: 'warning', message: 'Ajoutez au moins un lot, ou confirmez qu’aucun poussin n’est présent.' });
    if (lots.some((lot) => !Number.isSafeInteger(lot.amount) || lot.amount < 1)) {
      return void dialog({ title: 'Quantité manquante', variant: 'warning', message: 'Indiquez une quantité entière positive pour chaque lot, ou retirez le lot.' });
    }
    const total = lots.reduce((sum, lot) => sum + lot.amount, 0);
    const outside = produced.length - lots.filter((lot) => lot.waveId).length;
    const choice = await dialog({
      title: zero ? 'Confirmer un stock initial nul ?' : `Déclarer ${num(total)} poussin(s) ?`,
      variant: 'confirmation',
      message: (zero ? 'Le stock commence à zéro aujourd’hui.' : `${lots.length} lot(s) d’inventaire initial, datés d’aujourd’hui (${frenchDay(today)}).`) +
        (outside > 0 ? `\n\n${num(outside)} incubation(s) déjà clôturée(s) resteront hors stock : elles ne seront pas ajoutées automatiquement, ni maintenant ni à une nouvelle clôture.` : '') +
        '\n\nLes clôtures suivantes alimenteront le stock automatiquement.',
      actions: [{ key: 'cancel', label: 'Annuler', tone: 'secondary' }, { key: 'ok', label: 'Initialiser' }],
    });
    if (choice !== 'ok') return;
    setBusy(true);
    try {
      await initializeStock(lots.map((lot) => ({
        speciesId: lot.speciesId, quantity: lot.amount, hatchDate: lot.hatchDate, label: lot.label || null, note: null, waveId: lot.waveId,
      })), zero);
      app.dataChanged();
      goBack();
    } catch (error) {
      void dialog({ title: 'Initialisation refusée', variant: 'error', message: error instanceof Error ? error.message : 'Enregistrement impossible.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={k.safe} edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader title="Initialiser le stock" onBack={goBack} />
      <ScrollView contentContainerStyle={k.content} keyboardShouldPersistTaps="handled">
        {!view && !load.error && <LoadingCard label="Lecture des vagues…" />}
        {load.error && <ErrorCard title="Données indisponibles" message={load.error} onRetry={load.retry} />}
        {view?.meta && <Banner tone="info" icon="check">Le stock est déjà initialisé depuis le {frenchDay(view.meta.activationDay)}.</Banner>}
        {view && !view.meta && <>
          <Text style={[k.body, { marginTop: 8 }]}>
            Déclarez les poussins réellement présents aujourd’hui. Séparez les lots qui doivent rester distincts (âges, provenances, bandes).
          </Text>
          {produced.length > 0 && <Banner tone="info" icon="history">
            {num(produced.length)} incubation(s) déjà clôturée(s) : leurs poussins ne sont pas ajoutés automatiquement. Si certains sont encore présents,
            déclarez-les ci-dessous et rattachez le lot à sa vague.
          </Banner>}

          {rows.map((row, index) => {
            const sp = getSpecies(row.speciesId);
            const waves = produced.filter((wave) => wave.speciesId === row.speciesId && (!attached.has(wave.id) || wave.id === row.waveId)).slice(0, WAVES_SHOWN);
            return <View key={row.key} style={[k.card, { marginTop: 14 }]}>
              <View style={k.dateRow}>
                <Text style={[k.cardTitle, { flex: 1 }]}>Lot {index + 1}</Text>
                <Pressable onPress={() => setRows(rows.filter((item) => item.key !== row.key))} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Retirer le lot ${index + 1}`}>
                  <Icon name="trash-can-outline" size={24} color={c.danger} />
                </Pressable>
              </View>
              <Field label="Espèce">
                <Pressable onPress={() => setPicking(row.key)} style={[k.input, { justifyContent: 'center' }]} accessibilityRole="button"
                  accessibilityLabel={`Espèce : ${shortName(sp)}. Toucher pour changer.`}>
                  <Text style={k.dateText}>{sp.emoji} {sp.name}</Text>
                </Pressable>
              </Field>
              <Field label="Quantité présente">
                <NumberInput value={row.quantity} onChange={(quantity) => update(row.key, { quantity })} label={`Quantité du lot ${index + 1}`} placeholder="0" />
              </Field>
              <Field label="Date d’éclosion" hint="Facultative">
                <DateField value={row.hatchDate} onChange={(hatchDate) => update(row.key, { hatchDate })} label="Date d’éclosion" max={today} optional />
              </Field>
              <Field label="Libellé" hint="Facultatif : provenance, bande, parquet…">
                <TextInput value={row.label} onChangeText={(label) => update(row.key, { label })} maxLength={60} style={k.input} accessibilityLabel={`Libellé du lot ${index + 1}`} />
              </Field>
              {waves.length > 0 && <Field label="Issus d’une incubation ?" hint="Facultatif. Une vague rattachée ne créera jamais de seconde entrée, même rouverte puis clôturée.">
                <Choice options={[['none', 'Non précisé'], ...waves.map((wave) => [wave.id, `J0 ${frenchDay(wave.j0)}${wave.alive !== null ? ` · ${num(wave.alive)} vivants` : ''}`] as const)]}
                  value={row.waveId ?? 'none'} onChange={(value) => update(row.key, { waveId: value === 'none' ? null : value })} />
              </Field>}
            </View>;
          })}
          <Pressable onPress={add} style={[k.secondary, { marginTop: 14 }]} accessibilityRole="button">
            <Icon name="plus" size={22} color={c.link} />
            <Text style={k.secondaryText}>{rows.length ? 'Ajouter un autre lot' : 'Déclarer un lot de poussins'}</Text>
          </Pressable>
          {!rows.length && <>
            <Section>Aucun poussin ?</Section>
            <Pressable onPress={() => setZero(!zero)} style={[k.linkRow, zero && { borderWidth: 2, borderColor: c.primary }]} accessibilityRole="checkbox" accessibilityState={{ checked: zero }}>
              <Icon name={zero ? 'checkbox-marked' : 'checkbox-blank-outline'} size={26} color={c.link} />
              <Text style={[k.linkLabel, { flex: 1, paddingVertical: 12 }]}>Je confirme qu’aucun poussin n’est présent aujourd’hui</Text>
            </Pressable>
          </>}
          <PrimaryButton label="Initialiser le stock" icon="check" busy={busy} disabled={!rows.length && !zero} onPress={() => void save()} />
        </>}
      </ScrollView>
      <SpeciesSheet visible={picking !== null} selectedId={rows.find((row) => row.key === picking)?.speciesId ?? 'poule'} onClose={() => setPicking(null)}
        onSelect={(sp) => { if (picking !== null) update(picking, { speciesId: sp.id, waveId: null }); setPicking(null); }} />
    </SafeAreaView>
  );
}

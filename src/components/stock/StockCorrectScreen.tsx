/**
 * Correction d’un mouvement validé (M5) : jamais de modification ni de suppression. Une
 * écriture inverse motivée annule le mouvement ; la valeur juste peut être enregistrée dans
 * la même opération atomique.
 */
import { useState } from 'react';
import { Keyboard, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { PRODUCTION_TYPES } from '../../lib/stock';
import { correctMovement, loadMovement } from '../../lib/stockService';
import { dayKey } from '../../lib/stages';
import { useApp } from '../AppProvider';
import { useDialog } from '../AppDialog';
import { ScreenHeader } from '../ScreenHeader';
import { Text } from '../ui';
import {
  Banner, Choice, DateField, ErrorCard, Field, frenchDay, goBack, LoadingCard, lotName, movementLabel, NoteInput, NumberInput, PrimaryButton, signedNum,
  speciesText, useStockLoad, useStockStyles,
} from './kit';

type Mode = 'replace' | 'cancel';
const MODES = [['replace', 'Remplacer par la valeur juste'], ['cancel', 'Annuler sans remplacer']] as const;

export function StockCorrectScreen() {
  const k = useStockStyles();
  const app = useApp();
  const dialog = useDialog();
  const { id } = useLocalSearchParams<{ id: string }>();
  const load = useStockLoad(() => loadMovement(id), id);
  const view = load.data;
  const today = dayKey(app.today).padStart(10, '0');
  const [mode, setMode] = useState<Mode>('replace');
  const [quantity, setQuantity] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    Keyboard.dismiss();
    if (!view || busy) return;
    const amount = Number((quantity ?? String(view.movement.quantity)).trim());
    if (!reason.trim()) return void dialog({ title: 'Motif manquant', variant: 'warning', message: 'Indiquez pourquoi ce mouvement est corrigé.' });
    if (mode === 'replace' && (!Number.isSafeInteger(amount) || amount < 1)) {
      return void dialog({ title: 'Quantité invalide', variant: 'warning', message: 'Indiquez une quantité entière positive, ou annulez sans remplacer.' });
    }
    setBusy(true);
    try {
      await correctMovement({
        movementId: view.movement.id, reason,
        replacement: mode === 'replace' ? { quantity: amount, effectiveDate: date ?? view.movement.effectiveDate } : null,
      });
      app.dataChanged();
      goBack();
    } catch (error) {
      void dialog({ title: 'Correction refusée', variant: 'error', message: error instanceof Error ? error.message : 'Enregistrement impossible.' });
    } finally {
      setBusy(false);
    }
  };

  const m = view?.movement;
  const blocked = !!view && (view.corrected || m!.type === 'correction' || PRODUCTION_TYPES.includes(m!.type));
  return (
    <SafeAreaView style={k.safe} edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader title="Corriger un mouvement" onBack={goBack} />
      <ScrollView contentContainerStyle={k.content} keyboardShouldPersistTaps="handled">
        {!view && !load.error && <LoadingCard label="Lecture du mouvement…" />}
        {load.error && <ErrorCard title="Mouvement indisponible" message={load.error} onRetry={load.retry} />}
        {view && m && <>
          <View style={[k.card, { marginTop: 8 }]}>
            <Text style={k.cardTitle}>{movementLabel(m)} · {signedNum(m.direction * m.quantity)}</Text>
            <Text style={k.body}>{frenchDay(m.effectiveDate)} · {speciesText(view.lot.speciesId)} · {lotName(view.lot)}{m.note ? `\n${m.note}` : ''}</Text>
          </View>
          {blocked ? <Banner tone="warn" icon="lock-outline">
            {view.corrected ? 'Ce mouvement a déjà été corrigé.' : m.type === 'correction' ? 'Une correction ne se corrige pas : corrigez le mouvement d’origine.'
              : 'La production se corrige depuis la vague : rouvrez-la puis clôturez à nouveau.'}
          </Banner> : <>
            <Banner tone="info" icon="information-outline">
              Le mouvement d’origine reste dans l’historique. Une écriture inverse de {signedNum(-m.direction * m.quantity)} est enregistrée avec votre motif.
            </Banner>
            <Field label="Correction">
              <Choice options={MODES} value={mode} onChange={setMode} />
            </Field>
            {mode === 'replace' && <>
              <Field label="Quantité juste">
                <NumberInput value={quantity ?? String(m.quantity)} onChange={setQuantity} label="Quantité juste" />
              </Field>
              {m.type !== 'opening' && <Field label="Date juste">
                <DateField value={date ?? m.effectiveDate} onChange={setDate} label="Date juste" max={today} min={view.lot.originDate} />
              </Field>}
            </>}
            <Field label="Motif (obligatoire)">
              <NoteInput value={reason} onChange={setReason} label="Motif de la correction" placeholder="Ex. : vente saisie en double" />
            </Field>
            <PrimaryButton label="Enregistrer la correction" icon="check" busy={busy} onPress={() => void save()} />
          </>}
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}

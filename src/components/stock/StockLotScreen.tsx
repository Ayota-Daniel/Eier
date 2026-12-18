/**
 * Détail d’un lot (M5) : origine, quantité, entrées, sorties, mortalité, lien vers la vague
 * source, rapprochement éventuel et historique chronologique (liste virtualisée).
 */
import { useState } from 'react';
import { FlatList, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { getSpecies, shortName } from '../../lib/species';
import { PRODUCTION_TYPES, type StockMovement } from '../../lib/stock';
import { loadLot, updateLotInfo } from '../../lib/stockService';
import { dayKey } from '../../lib/stages';
import { useApp } from '../AppProvider';
import { useDialog } from '../AppDialog';
import { openWave } from '../navigation';
import { ScreenHeader } from '../ScreenHeader';
import { Text, TextInput } from '../ui';
import {
  ageText, Banner, DateField, ErrorCard, Field, frenchDay, goBack, LinkRow, LoadingCard, lotName, movementLabel, MovementRow, num, originText,
  PrimaryButton, Section, signedNum, Tile, useStockLoad, useStockStyles,
} from './kit';

export function StockLotScreen() {
  const k = useStockStyles();
  const app = useApp();
  const dialog = useDialog();
  const { id } = useLocalSearchParams<{ id: string }>();
  const load = useStockLoad(() => loadLot(id), id);
  const view = load.data ?? load.stale;
  const [editing, setEditing] = useState(false);
  const today = dayKey(app.today).padStart(10, '0');
  const rows = view ? [...view.movements].reverse() : [];

  const onMovement = async (movement: StockMovement) => {
    if (!view) return;
    const corrected = view.corrected.has(movement.id);
    const production = PRODUCTION_TYPES.includes(movement.type);
    const fixed = corrected || movement.type === 'correction' || production;
    const choice = await dialog({
      title: movementLabel(movement),
      variant: 'info',
      message: `${signedNum(movement.direction * movement.quantity)} le ${frenchDay(movement.effectiveDate)} · enregistré le ${new Date(movement.recordedAt).toLocaleString('fr-FR')}` +
        (movement.note ? `\n${movement.note}` : '') +
        (corrected ? '\n\nCe mouvement a été corrigé : il est conservé dans l’historique.' : '') +
        (production ? '\n\nLa production se corrige depuis la vague : rouvrez-la puis clôturez à nouveau.' : '') +
        (!fixed ? '\n\nUn mouvement validé n’est jamais modifié : la correction enregistre une écriture inverse motivée, et éventuellement la valeur juste.' : ''),
      actions: fixed ? [{ key: 'ok', label: 'Fermer' }] : [{ key: 'cancel', label: 'Fermer', tone: 'secondary' }, { key: 'correct', label: 'Corriger' }],
    });
    if (choice === 'correct') router.push({ pathname: '/stock/correct', params: { id: movement.id } });
  };

  const lot = view?.lot;
  const sp = lot ? getSpecies(lot.speciesId) : null;
  const age = lot ? ageText(lot.hatchDate, today) : null;
  const balance = view?.totals.balance ?? 0;
  return (
    <SafeAreaView style={k.safe} edges={['top', 'left', 'right']}>
      <ScreenHeader title={lot ? lotName(lot) : 'Lot'} subtitle={lot && sp ? `${sp.emoji} ${shortName(sp)} · ${originText(lot)}` : undefined} onBack={goBack} />
      <FlatList
        data={rows}
        keyExtractor={(movement) => movement.id}
        contentContainerStyle={k.content}
        initialNumToRender={12}
        windowSize={7}
        removeClippedSubviews
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={<View>
          {load.status === 'loading' && (view ? <LoadingCard label="Lecture du lot" updating /> : <LoadingCard label="Lecture du lot…" />)}
          {load.error && <ErrorCard title="Lot indisponible" message={load.error} onRetry={load.retry} />}
          {view && lot && <View style={!load.data ? k.dim : null} pointerEvents={load.data ? 'auto' : 'none'}>
            <View style={[k.tiles, { marginTop: 8 }]}>
              <Tile label="Disponibles" value={num(balance)} />
              <Tile label="Entrées" value={num(view.totals.entries)} />
              <Tile label="Sorties" value={num(view.totals.exits)} />
              <Tile label="Mortalité" value={num(view.totals.mortality)} />
            </View>
            {view.totals.corrections !== 0 && <Text style={k.muted}>Corrections : {signedNum(view.totals.corrections)} (écritures annulées exclues des entrées et sorties).</Text>}
            <View style={[k.card, { marginTop: 10 }]}>
              <Info label="Origine" value={`${originText(lot)} · depuis le ${frenchDay(lot.originDate)}`} />
              <Info label="Éclosion" value={lot.hatchDate ? `${frenchDay(lot.hatchDate)}${age ? ` · ${age}` : ''}` : 'Date inconnue'} />
              {lot.note && <Info label="Note" value={lot.note} />}
              <Info label="État" value={lot.archivedAt ? `Archivé le ${frenchDay(lot.archivedAt.slice(0, 10))}` : balance > 0 ? 'Actif' : 'Épuisé'} />
            </View>
            {view.wave && <LinkRow icon="egg-outline" label="Incubation source" detail={`J0 ${frenchDay(view.wave.j0)} · ouvrir la vague`}
              onPress={() => openWave(view.wave!.id, { section: 'hatching' })} />}
            {view.wave?.correcting && <Banner tone="warn" icon="progress-wrench">
              Le résultat de production de cette vague est en cours de correction. Le lot et ses mouvements sont conservés ; seul l’écart avec le bilan déjà intégré
              ({num(view.link?.quantity ?? 0)} vivants) sera enregistré à la nouvelle clôture.
            </Banner>}
            {view.link?.state === 'pending' && !view.wave?.correcting && <Banner tone="warn" icon="help-circle-outline">
              Le dernier bilan de la vague ne connaît pas le nombre de poussins vivants : rapprochement en attente. Les mouvements déjà enregistrés sont conservés.
            </Banner>}
            {view.link?.state === 'opening' && <Banner tone="info" icon="information-outline">
              Lot de l’inventaire initial rattaché à cette vague : sa production ne crée pas de seconde entrée.
            </Banner>}

            {!lot.archivedAt && <View style={[k.chips, { marginTop: 14 }]}>
              <Pressable style={k.secondary} disabled={balance <= 0} onPress={() => router.push({ pathname: '/stock/movement', params: { kind: 'exit', lot: lot.id } })}
                accessibilityRole="button" accessibilityState={{ disabled: balance <= 0 }}>
                <Text style={[k.secondaryText, balance <= 0 && k.disabled]}>Sortie</Text>
              </Pressable>
              <Pressable style={k.secondary} disabled={balance <= 0} onPress={() => router.push({ pathname: '/stock/movement', params: { kind: 'mortality', lot: lot.id } })}
                accessibilityRole="button" accessibilityState={{ disabled: balance <= 0 }}>
                <Text style={[k.secondaryText, balance <= 0 && k.disabled]}>Mortalité</Text>
              </Pressable>
              <Pressable style={k.secondary} onPress={() => router.push({ pathname: '/stock/inventory', params: { lot: lot.id } })} accessibilityRole="button">
                <Text style={k.secondaryText}>Inventaire</Text>
              </Pressable>
              <Pressable style={k.secondary} onPress={() => setEditing(!editing)} accessibilityRole="button">
                <Text style={k.secondaryText}>{editing ? 'Fermer' : 'Modifier'}</Text>
              </Pressable>
            </View>}
            {(editing || lot.archivedAt) && <LotEditor key={`${lot.id}-${lot.archivedAt}`} lot={lot} balance={balance} today={today}
              onSaved={() => { setEditing(false); app.dataChanged(); }} />}
            <Section>Historique ({num(view.movements.length)})</Section>
          </View>}
        </View>}
        renderItem={({ item, index }) => <MovementRow movement={item} first={index === 0} last={index === rows.length - 1}
          corrected={view?.corrected.has(item.id)} onPress={load.data ? () => void onMovement(item) : undefined} />}
      />
    </SafeAreaView>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  const k = useStockStyles();
  return <View style={{ paddingVertical: 6 }}>
    <Text style={k.muted}>{label}</Text>
    <Text style={k.rowTitle}>{value}</Text>
  </View>;
}

function LotEditor({ lot, balance, today, onSaved }: {
  lot: NonNullable<Awaited<ReturnType<typeof loadLot>>['lot']>; balance: number; today: string; onSaved: () => void;
}) {
  const k = useStockStyles();
  const app = useApp();
  const [label, setLabel] = useState(lot.label ?? '');
  const [note, setNote] = useState(lot.note ?? '');
  const [hatchDate, setHatchDate] = useState<string | null>(lot.hatchDate);
  const [busy, setBusy] = useState(false);
  const save = async (archived: boolean) => {
    setBusy(true);
    try {
      await updateLotInfo({ lotId: lot.id, label: label || null, note: note || null, hatchDate, archived });
      onSaved();
    } catch (error) {
      app.showStorageError(error);
    } finally {
      setBusy(false);
    }
  };
  if (lot.archivedAt) {
    return <View style={[k.card, { marginTop: 14 }]}>
      <Text style={k.cardTitle}>Lot archivé</Text>
      <Text style={k.body}>Il reste consultable avec tout son historique. Réactivez-le pour y enregistrer de nouveaux mouvements.</Text>
      <PrimaryButton label="Réactiver le lot" icon="archive-arrow-up-outline" busy={busy} onPress={() => void save(false)} />
    </View>;
  }
  return <View style={[k.card, { marginTop: 14 }]}>
    <Field label="Libellé du lot" hint="Pour le reconnaître : bande, parquet, couleur de bague…">
      <TextInput value={label} onChangeText={setLabel} maxLength={60} style={k.input} accessibilityLabel="Libellé du lot" placeholder={lotName({ ...lot, label: null })} />
    </Field>
    <Field label="Date d’éclosion" hint="Facultative : l’âge n’est affiché que si elle est connue.">
      <DateField value={hatchDate} onChange={setHatchDate} label="Date d’éclosion" max={lot.originDate < today ? lot.originDate : today} optional />
    </Field>
    <Field label="Note">
      <TextInput value={note} onChangeText={setNote} maxLength={400} multiline style={[k.input, k.note]} accessibilityLabel="Note du lot" />
    </Field>
    <PrimaryButton label="Enregistrer" icon="content-save-outline" busy={busy} onPress={() => void save(false)} />
    {balance === 0 && <Pressable onPress={() => void save(true)} style={[k.secondary, { marginTop: 10 }]} accessibilityRole="button">
      <Text style={k.secondaryText}>Archiver ce lot épuisé</Text>
    </Pressable>}
  </View>;
}

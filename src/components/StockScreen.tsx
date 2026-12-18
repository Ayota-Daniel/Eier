/**
 * Onglet Stock (M5) : poussins disponibles d’après le journal des mouvements, ventilés
 * par espèce, rapprochements en attente, actions de saisie et derniers mouvements.
 * La production des vagues (Statistiques) reste distincte : elle n’est jamais recalculée
 * à partir de ce stock.
 */
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { router } from 'expo-router';
import { MOVEMENT_TYPES } from '../lib/stock';
import { acknowledgeNotice, loadStockOverview, resolveDecision } from '../lib/stockService';
import type { StockAlert } from '../lib/sqlite/stock';
import { themedStyles, useTheme } from '../theme';
import { useApp } from './AppProvider';
import { useDialog } from './AppDialog';
import { openWave } from './navigation';
import { ScreenHeader } from './ScreenHeader';
import {
  Banner, ErrorCard, frenchDay, LinkRow, LoadingCard, lotName, MovementRow, num, PrimaryButton, Section, signedNum, speciesText, Tile, useStockLoad, useStockStyles,
} from './stock/kit';
import { Text } from './ui';

const ALERTS_SHOWN = 5;
/** Liste dépliée bornée : les suivants apparaissent une fois ceux-ci traités. */
const ALERTS_MAX = 30;

export function StockScreen() {
  const k = useStockStyles();
  const s = useStyles();
  const { c } = useTheme();
  const app = useApp();
  const dialog = useDialog();
  const load = useStockLoad(loadStockOverview, 'overview');
  const view = load.data ?? load.stale;
  const stale = !load.data;
  const [allAlerts, setAllAlerts] = useState(false);

  const summary = useMemo(() => {
    if (!view) return null;
    const active = view.lots.filter((lot) => lot.balance > 0 && !lot.archivedAt);
    const bySpecies = new Map<string, { quantity: number; lots: number }>();
    for (const lot of active) {
      const entry = bySpecies.get(lot.speciesId) ?? { quantity: 0, lots: 0 };
      entry.quantity += lot.balance;
      entry.lots += 1;
      bySpecies.set(lot.speciesId, entry);
    }
    return {
      total: active.reduce((sum, lot) => sum + lot.balance, 0), active: active.length,
      species: [...bySpecies.entries()].sort((a, b) => b[1].quantity - a[1].quantity),
    };
  }, [view]);

  const onAlert = async (alert: StockAlert) => {
    if (alert.kind === 'pending') return openWave(alert.waveId, { section: 'hatching' });
    if (alert.kind === 'inventory') return router.push({ pathname: '/stock/inventory', params: { resolve: alert.inventoryId } });
    if (alert.kind === 'notice') return onNotice(alert);
    const alive = alert.alive;
    const choice = await dialog({
      title: 'Production antérieure à l’activation',
      variant: 'confirmation',
      message: `${speciesText(alert.speciesId)} · J0 ${frenchDay(alert.j0)} : fin réelle le ${alert.end ? frenchDay(alert.end) : '—'}, avant l’activation du stock. ` +
        'Si ces poussins figurent déjà dans votre inventaire initial ou ne sont plus là, laissez-les hors stock. Sinon, intégrez-les.' +
        (alive === null ? '\n\nLe nombre de vivants est inconnu : l’intégration restera en attente de rapprochement.' : ''),
      actions: [
        { key: 'cancel', label: 'Plus tard', tone: 'secondary' },
        { key: 'historical', label: 'Laisser hors stock', tone: 'secondary' },
        { key: 'integrate', label: alive === null ? 'Intégrer' : `Intégrer ${num(alive)} poussin(s)` },
      ],
    });
    if (choice !== 'integrate' && choice !== 'historical') return;
    try {
      await resolveDecision(alert.waveId, choice);
      app.dataChanged();
    } catch (error) {
      app.showStorageError(error);
    }
  };

  /** Écriture héritée de M5 : expliquée, jamais réécrite ; le propriétaire la régularise ou la marque comme vérifiée. */
  const onNotice = async (alert: Extract<StockAlert, { kind: 'notice' }>) => {
    // Écart d’inventaire non traité : il se régularise depuis l’inventaire, il ne se valide pas tel quel.
    if ((alert.notice === 'inventory_excess' || alert.notice === 'adjustment_date') && alert.inventoryId) {
      return router.push({ pathname: '/stock/inventory', params: { resolve: alert.inventoryId } });
    }
    const choice = await dialog({
      title: 'Écriture héritée à vérifier',
      variant: 'confirmation',
      message: noticeText(alert) + '\n\nRien n’a été modifié. Vous pouvez la corriger depuis le lot, ou la marquer comme vérifiée si elle est juste.',
      actions: [
        { key: 'cancel', label: 'Plus tard', tone: 'secondary' },
        ...(alert.lotId ? [{ key: 'lot', label: 'Ouvrir le lot', tone: 'secondary' as const }] : []),
        { key: 'ack', label: 'Marquer comme vérifiée' },
      ],
    });
    if (choice === 'lot' && alert.lotId) return router.push({ pathname: '/stock/lot/[id]', params: { id: alert.lotId } });
    if (choice !== 'ack') return;
    try {
      await acknowledgeNotice(alert.id);
      app.dataChanged();
    } catch (error) {
      app.showStorageError(error);
    }
  };

  const hasStock = !!summary && summary.total > 0;
  const alerts = view?.alerts ?? [];

  return (
    <SafeAreaView style={k.safe} edges={['top', 'left', 'right']}>
      <ScreenHeader title="Stock" subtitle="Poussins disponibles" actions={[{ icon: 'cog-outline', label: 'Réglages', onPress: app.openSettings }]} />
      <ScrollView contentContainerStyle={k.content}>
        {load.status === 'loading' && (view ? <LoadingCard label="Lecture du stock" updating /> : <LoadingCard label="Lecture du stock…" />)}
        {load.error && <ErrorCard title="Stock indisponible" message={load.error} onRetry={load.retry} />}
        {view && !view.meta && <View style={[k.card, { marginTop: 12 }]}>
          <Icon name="package-variant" size={34} color={c.link} />
          <Text style={[k.cardTitle, { marginTop: 8 }]}>Stock non initialisé</Text>
          <Text style={k.body}>
            Eier ne connaît pas encore les poussins réellement présents : ce n’est pas un stock de zéro. Les incubations passées ne sont pas converties
            automatiquement, car leurs poussins ont pu être vendus, donnés ou être morts.
          </Text>
          <Text style={k.body}>Déclarez les poussins présents par espèce et par lot, ou confirmez qu’il n’y en a aucun. Les clôtures suivantes alimenteront le stock.</Text>
          <PrimaryButton label="Initialiser le stock" icon="playlist-plus" onPress={() => router.push('/stock/setup')} disabled={stale} />
        </View>}
        {view?.meta && summary && <View style={stale ? k.dim : null} pointerEvents={stale ? 'none' : 'auto'}>
          <View style={[k.tiles, { marginTop: 12 }]}>
            <Tile label="Poussins disponibles" value={num(summary.total)} />
            <Tile label="Lots actifs" value={num(summary.active)} />
          </View>
          {summary.species.length > 0 && <View style={[k.card, { marginTop: 10 }]}>
            {summary.species.map(([id, entry], index) => <View key={id} style={[s.speciesRow, index > 0 && s.speciesSep]}>
              <Text style={s.speciesName}>{speciesText(id)}</Text>
              <Text style={k.muted}>{entry.lots} lot(s)</Text>
              <Text style={s.speciesQty}>{num(entry.quantity)}</Text>
            </View>)}
          </View>}
          {summary.total === 0 && <Banner tone="info" icon="information-outline">
            Aucun poussin disponible. Le stock est initialisé : il se remplira à la prochaine clôture ou entrée.
          </Banner>}

          {alerts.length > 0 && <>
            <Section>Rapprochements à faire ({alerts.length})</Section>
            {(allAlerts ? alerts.slice(0, ALERTS_MAX) : alerts.slice(0, ALERTS_SHOWN)).map((alert) => <AlertRow key={alertKey(alert)} alert={alert} onPress={() => void onAlert(alert)} />)}
            {alerts.length > ALERTS_SHOWN && <Pressable onPress={() => setAllAlerts(!allAlerts)} style={s.more} accessibilityRole="button">
              <Text style={s.moreText}>{allAlerts ? 'Réduire' : `Voir les ${alerts.length} rapprochements`}</Text>
            </Pressable>}
            {allAlerts && alerts.length > ALERTS_MAX && <Text style={k.muted}>{alerts.length - ALERTS_MAX} autre(s) : ils apparaîtront une fois les premiers traités.</Text>}
          </>}

          <Section>Enregistrer</Section>
          <View style={s.actions}>
            <Action icon="tray-arrow-down" label="Entrée" onPress={() => router.push({ pathname: '/stock/movement', params: { kind: 'entry' } })} />
            <Action icon="tray-arrow-up" label="Sortie" disabled={!hasStock} onPress={() => router.push({ pathname: '/stock/movement', params: { kind: 'exit' } })} />
            <Action icon="heart-off-outline" label="Mortalité" disabled={!hasStock} onPress={() => router.push({ pathname: '/stock/movement', params: { kind: 'mortality' } })} />
            <Action icon="clipboard-check-outline" label="Inventaire" disabled={!view.lots.length} onPress={() => router.push('/stock/inventory')} />
          </View>
          {!hasStock && <Text style={k.muted}>Sortie et mortalité deviennent possibles dès qu’un lot contient des poussins.</Text>}

          <Section>Consulter</Section>
          <LinkRow icon="format-list-bulleted" label="Lots" detail={`${num(view.lots.length)} lot(s), dont ${num(summary.active)} actif(s)`} onPress={() => router.push('/stock/lots')} />
          <LinkRow icon="history" label="Journal complet" detail="Tous les mouvements, du plus récent au plus ancien" onPress={() => router.push('/stock/journal')} />

          {view.recent.length > 0 && <>
            <Section>Derniers mouvements</Section>
            {view.recent.map((movement, index) => <MovementRow key={movement.id} movement={movement} corrected={movement.corrected}
              lot={{ speciesId: movement.speciesId, label: movement.lotLabel, origin: movement.origin, originDate: movement.lotOriginDate }}
              first={index === 0} last={index === view.recent.length - 1}
              onPress={() => router.push({ pathname: '/stock/lot/[id]', params: { id: movement.lotId } })} />)}
          </>}
          <Text style={s.footer}>Suivi du stock activé le {frenchDay(view.meta.activationDay)}.</Text>
        </View>}
      </ScrollView>
    </SafeAreaView>
  );
}

function alertKey(alert: StockAlert) {
  return alert.kind === 'inventory' ? `i-${alert.inventoryId}` : alert.kind === 'notice' ? `n-${alert.id}` : `${alert.kind}-${alert.waveId}`;
}

function noticeText(alert: Extract<StockAlert, { kind: 'notice' }>): string {
  const lot = alert.lotOrigin && alert.lotOriginDate ? `« ${lotName({ label: alert.lotLabel, origin: alert.lotOrigin, originDate: alert.lotOriginDate })} »` : '';
  const movement = alert.effectiveDate ? `${alert.type ? MOVEMENT_TYPES[alert.type].label : 'Mouvement'} du ${frenchDay(alert.effectiveDate)}` +
    `${alert.quantity ? ` (${num(alert.quantity)})` : ''}, lot ${lot},` : '';
  switch (alert.notice) {
    case 'production_before_origin': return `${movement} est daté avant l’entrée du lot. Il a été enregistré par une version précédente et reste inchangé.`;
    case 'movement_before_end': return `${movement} précède la fin réelle de l’incubation${alert.detail ? ` (${frenchDay(alert.detail)})` : ''}. ` +
      'S’il s’agit d’un décès pendant l’incubation, corrigez-le dans le stock et saisissez-le dans la vague ; sinon, vérifiez la fin réelle.';
    case 'adjustment_date': return `${movement} régularise l’inventaire du ${alert.detail ? frenchDay(alert.detail) : '?'} mais n’est pas daté de ce jour : ` +
      'le solde du jour compté ne reflète pas le comptage. Redatez-le ou annulez le constat.';
    case 'archived_with_stock': return `Le lot ${lot} était archivé alors qu’il contenait encore des poussins. Il a été réactivé ; sa date d’archivage est conservée dans ce signalement.`;
    default: return 'Les ajustements d’un inventaire dépassent l’écart constaté.';
  }
}

function AlertRow({ alert, onPress }: { alert: StockAlert; onPress: () => void }) {
  const k = useStockStyles();
  const { c } = useTheme();
  const [icon, title, detail] = alert.kind === 'pending'
    ? ['help-circle-outline', `${speciesText(alert.speciesId)} · J0 ${frenchDay(alert.j0)}`,
      `Vivants inconnus à la clôture : rien n’a été inventé. ${num(alert.quantity)} poussin(s) déjà intégré(s). Complétez le bilan de la vague.`] as const
    : alert.kind === 'decision'
      ? ['calendar-question', `${speciesText(alert.speciesId)} · J0 ${frenchDay(alert.j0)}`,
        `Fin réelle antérieure à l’activation du stock${alert.alive !== null ? ` · ${num(alert.alive)} vivant(s)` : ''}. Intégrer ou laisser hors stock ?`] as const
      : alert.kind === 'inventory'
        ? ['scale-unbalanced', `Inventaire du ${frenchDay(alert.countedOn)} · ${speciesText(alert.speciesId)}`,
          alert.lotId ? `Écart de ${signedNum(alert.remaining)} non régularisé dans ce lot. Ajustez-le ou annulez le constat s’il était faux.`
            : `Écart de ${signedNum(alert.remaining)} non réparti entre les lots. Aucune attribution n’a été inventée.`] as const
        : ['history', `À vérifier · ${speciesText(alert.speciesId)}`, noticeText(alert)] as const;
  return <Pressable onPress={onPress} style={({ pressed }) => [k.linkRow, { backgroundColor: c.warnBg }, pressed && k.pressed]} accessibilityRole="button">
    <Icon name={icon} size={24} color={c.warnText} />
    <View style={{ flex: 1, paddingVertical: 10 }}>
      <Text style={k.linkLabel}>{title}</Text>
      <Text style={[k.muted, { color: c.text }]}>{detail}</Text>
    </View>
    <Icon name="chevron-right" size={22} color={c.warnText} />
  </Pressable>;
}

function Action({ icon, label, onPress, disabled }: { icon: keyof typeof Icon.glyphMap; label: string; onPress: () => void; disabled?: boolean }) {
  const s = useStyles();
  const { c } = useTheme();
  return <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled }}
    style={({ pressed }) => [s.action, disabled && { opacity: 0.4 }, pressed && { opacity: 0.7 }]}>
    <Icon name={icon} size={28} color={c.link} />
    <Text style={s.actionText}>{label}</Text>
  </Pressable>;
}

const useStyles = themedStyles((c) => ({
  speciesRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  speciesSep: { borderTopWidth: 1, borderTopColor: c.border },
  speciesName: { flex: 1, fontSize: 16, fontWeight: '700', color: c.text },
  speciesQty: { fontSize: 20, fontWeight: '800', color: c.text, minWidth: 56, textAlign: 'right', fontVariant: ['tabular-nums'] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  action: { flexGrow: 1, flexBasis: '45%', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: c.card, borderRadius: 18, minHeight: 86, paddingVertical: 12 },
  actionText: { fontSize: 16, fontWeight: '800', color: c.text },
  more: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  moreText: { fontSize: 15, fontWeight: '700', color: c.link },
  footer: { fontSize: 12, color: c.muted, marginTop: 18, textAlign: 'center' },
}));

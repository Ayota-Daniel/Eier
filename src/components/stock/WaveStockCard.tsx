/**
 * Lien entre une vague et le stock (M5), sur la page de la vague : lot de production,
 * quantité intégrée, correction en cours, rapprochement en attente. Les décès après la
 * clôture s’enregistrent par le même service que l’onglet Stock (un seul événement).
 */
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { loadWaveStock } from '../../lib/stockService';
import { useTheme } from '../../theme';
import { Text } from '../ui';
import { Banner, lotName, num, useStockLoad, useStockStyles } from './kit';

export function WaveStockCard({ waveId, closed }: { waveId: string; closed: boolean }) {
  const k = useStockStyles();
  const { c } = useTheme();
  const load = useStockLoad(() => loadWaveStock(waveId), waveId);
  const view = load.data;
  if (!view?.meta) return null;
  const { link, lot, balance } = view;
  if (!link && !lot) return null;
  const open = () => lot && router.push({ pathname: '/stock/lot/[id]', params: { id: lot.id } });
  const production = link?.state === 'integrated' || link?.state === 'pending';
  return <View style={k.card}>
    <Text style={{ fontSize: 13, fontWeight: '800', color: c.muted, textTransform: 'uppercase', letterSpacing: 0.6 }}>Stock de poussins</Text>
    {production && lot && <Text style={k.cardTitle}>{num(balance ?? 0)} disponible(s) dans le lot « {lotName(lot)} »</Text>}
    {production && !lot && <Text style={k.cardTitle}>Aucun poussin entré en stock</Text>}
    {production && <Text style={k.body}>
      {link!.quantity ? `${num(link!.quantity)} poussin(s) vivant(s) intégré(s) à la clôture.` : 'Aucun poussin vivant intégré : rien n’a été inventé.'} Les sorties et décès après clôture ne modifient pas la production de la vague.
    </Text>}
    {!closed && production && lot && <Banner tone="warn" icon="progress-wrench">
      Production en cours de correction : le lot et ses mouvements sont conservés. À la nouvelle clôture, seul l’écart avec {num(link!.quantity ?? 0)} sera enregistré.
    </Banner>}
    {closed && link?.state === 'pending' && <Banner tone="warn" icon="help-circle-outline">
      Le bilan ne connaît pas le nombre de poussins vivants : rapprochement en attente. Rouvrez la vague et complétez les éclosions pour l’intégrer.
    </Banner>}
    {link?.state === 'opening' && <Text style={k.body}>Poussins comptés dans l’inventaire initial{lot ? ` (lot « ${lotName(lot)} », ${num(balance ?? 0)} disponible(s))` : ''} : aucune seconde entrée n’est créée.</Text>}
    {link?.state === 'historical' && <Text style={k.body}>Production antérieure au suivi du stock : laissée hors stock.</Text>}
    {link?.state === 'decision' && <Banner tone="warn" icon="calendar-question">
      Fin réelle antérieure à l’activation du stock : choisissez dans l’onglet Stock d’intégrer ces poussins ou de les laisser hors stock.
    </Banner>}
    {lot && <View style={[k.chips, { marginTop: 12 }]}>
      <Pressable onPress={open} style={k.secondary} accessibilityRole="button">
        <Icon name="package-variant" size={20} color={c.link} />
        <Text style={k.secondaryText}>Ouvrir le lot</Text>
      </Pressable>
      {closed && (balance ?? 0) > 0 && !lot.archivedAt && <Pressable onPress={() => router.push({ pathname: '/stock/movement', params: { kind: 'mortality', lot: lot.id } })}
        style={k.secondary} accessibilityRole="button">
        <Icon name="heart-off-outline" size={20} color={c.link} />
        <Text style={k.secondaryText}>Décès après clôture</Text>
      </Pressable>}
    </View>}
  </View>;
}

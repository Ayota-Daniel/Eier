/** Carte compacte d’une vague dans « Mes vagues » : toucher ouvre sa page détaillée. */
import { memo } from 'react';
import { Pressable, View } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { nextStepText, waveAttention, waveStateText } from '../lib/actionText';
import type { WaveOps } from '../lib/dailyActions';
import { speciesForWave, shortName } from '../lib/species';
import { formatDay } from '../lib/stages';
import type { Wave } from '../lib/storage';
import { themedStyles, useTheme } from '../theme';
import { SpeciesIcon } from './SpeciesIcon';
import { Text } from './ui';

export const WaveListItem = memo(function WaveListItem({ wave, ops, today, onPress }: { wave: Wave; ops: WaveOps | undefined; today: string; onPress: (id: string) => void }) {
  const s = useStyles();
  const { c } = useTheme();
  const species = speciesForWave(wave);
  const attention = waveAttention(ops);
  const state = waveStateText(ops);
  const eggs = wave.initialEggCount === undefined ? null : `${wave.initialEggCount.toLocaleString('fr-FR')} œufs`;
  return <Pressable onPress={() => onPress(wave.id)} style={({ pressed }) => [s.card, pressed && { opacity: 0.7 }]} accessibilityRole="button"
    accessibilityLabel={`Lot du ${formatDay(wave.j0)}, ${species.name}. ${state}${eggs ? `, ${eggs}` : ''}. ${nextStepText(ops, today)}${attention === 'todo' ? '. Action à faire' : attention === 'check' ? '. À vérifier' : ''}`}>
    <SpeciesIcon id={species.id} size={44} />
    <View style={{ flex: 1 }}>
      <View style={s.row}>
        <Text style={s.lot} numberOfLines={1}>Lot {formatDay(wave.j0)}</Text>
        {attention && <View style={[s.badge, attention === 'todo' ? s.badgeTodo : s.badgeCheck]}>
          <Text style={[s.badgeText, attention === 'todo' ? { color: c.onPrimary } : { color: c.soft }]}>{attention === 'todo' ? 'À faire' : 'À vérifier'}</Text>
        </View>}
      </View>
      <Text style={s.species} numberOfLines={1}>{shortName(species)}{eggs ? ` · ${eggs}` : ''}</Text>
      <Text style={[s.state, ops?.state === 'closed' && { color: c.success }]} numberOfLines={1}>{state}</Text>
      {ops?.state !== 'closed' && <Text style={s.next} numberOfLines={1}>{nextStepText(ops, today)}</Text>}
    </View>
    <Icon name="chevron-right" size={24} color={c.muted} />
  </Pressable>;
});

const useStyles = themedStyles((c) => ({
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.card, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 12, marginBottom: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lot: { flexShrink: 1, fontSize: 17, fontWeight: '800', color: c.text },
  species: { fontSize: 14, color: c.soft, fontWeight: '700', marginTop: 1 },
  state: { fontSize: 14, color: c.text, fontWeight: '700', marginTop: 3 },
  next: { fontSize: 14, color: c.muted, marginTop: 1 },
  badge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  badgeTodo: { backgroundColor: c.primary },
  badgeCheck: { backgroundColor: c.neutralBg },
  badgeText: { fontSize: 12, fontWeight: '800' },
}));

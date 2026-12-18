import { Pressable } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { themedStyles, useTheme } from '../theme';
import { Text } from './ui';

/** Puce de filtre (même apparence que celles des statistiques). */
export function Chip({ label, on, onPress, icon }: { label: string; on: boolean; onPress: () => void; icon?: keyof typeof Icon.glyphMap }) {
  const { c } = useTheme();
  const s = useStyles();
  return <Pressable onPress={onPress} style={[s.chip, on && s.chipOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
    {icon && <Icon name={icon} size={16} color={on ? c.onPrimary : c.link} />}
    <Text style={[s.text, on && s.textOn]}>{label}</Text>
  </Pressable>;
}

const useStyles = themedStyles((c) => ({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: c.card, borderWidth: 1, borderColor: c.border },
  chipOn: { backgroundColor: c.primary, borderColor: c.primary },
  text: { fontSize: 14, fontWeight: '700', color: c.text },
  textOn: { color: c.onPrimary, fontWeight: '800' },
}));

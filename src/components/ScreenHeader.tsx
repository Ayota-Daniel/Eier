/** En-tête des écrans : retour éventuel, titre, sous-titre et boutons d’icône (Réglages…). */
import { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { themedStyles, useTheme } from '../theme';
import { Text } from './ui';

export type HeaderAction = { icon: keyof typeof Icon.glyphMap; label: string; onPress: () => void; badge?: boolean };

export function ScreenHeader({ title, subtitle, onBack, actions = [], leading }: {
  title: string; subtitle?: string; onBack?: () => void; actions?: HeaderAction[]; leading?: ReactNode;
}) {
  const s = useStyles();
  const { c } = useTheme();
  return (
    <View style={s.header}>
      {onBack && <IconButton icon="arrow-left" label="Retour" onPress={onBack} />}
      {leading}
      <View style={{ flex: 1 }}>
        <Text style={[s.title, onBack && s.titleSmall]} numberOfLines={1} accessibilityRole="header">{title}</Text>
        {!!subtitle && <Text style={s.subtitle} numberOfLines={1}>{subtitle}</Text>}
      </View>
      {actions.map((action) => <IconButton key={action.label} {...action} color={c.text} />)}
    </View>
  );
}

export function IconButton({ icon, label, onPress, color, badge }: HeaderAction & { color?: string }) {
  const s = useStyles();
  const { c } = useTheme();
  return (
    <Pressable onPress={onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [s.button, pressed && { opacity: 0.6 }]}>
      <Icon name={icon} size={26} color={color ?? c.text} />
      {badge && <View style={s.badge} />}
    </Pressable>
  );
}

const useStyles = themedStyles((c) => ({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 10, paddingBottom: 12 },
  title: { fontSize: 30, fontWeight: '800', color: c.text, letterSpacing: -0.5 },
  titleSmall: { fontSize: 22 },
  subtitle: { fontSize: 15, color: c.muted, marginTop: -2 },
  button: {
    width: 50, height: 50, borderRadius: 16, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center',
    elevation: 2, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 },
  },
  badge: { position: 'absolute', top: 10, right: 10, width: 9, height: 9, borderRadius: 5, backgroundColor: c.primary },
}));

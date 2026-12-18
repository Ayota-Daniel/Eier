/** Barre de navigation inférieure persistante : Accueil, Vagues, Stock, Statistiques. */
import { Pressable, View } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { themedStyles, useTheme } from '../theme';
import { useApp } from './AppProvider';
import { Text } from './ui';

const TABS: Record<string, { label: string; icon: keyof typeof Icon.glyphMap; active: keyof typeof Icon.glyphMap }> = {
  index: { label: 'Accueil', icon: 'home-outline', active: 'home' },
  waves: { label: 'Vagues', icon: 'egg-outline', active: 'egg' },
  stock: { label: 'Stock', icon: 'package-variant', active: 'package-variant-closed' },
  stats: { label: 'Statistiques', icon: 'chart-box-outline', active: 'chart-box' },
};

export function TabBar({ state, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const s = useStyles();
  const { c } = useTheme();
  const { dashboard, dashboardStatus } = useApp();
  // Pastille seulement sur des tâches calculées pour les données et la date actuelles.
  const todo = dashboard && dashboardStatus === 'ready' ? dashboard.todayActions.length + dashboard.attention.filter((action) => action.tone === 'urgent').length : 0;
  return (
    <View style={[s.bar, { paddingBottom: Math.max(insets.bottom, 8) }]} accessibilityRole="tablist">
      {state.routes.map((route, index) => {
        const tab = TABS[route.name];
        if (!tab) return null;
        const focused = state.index === index;
        const badge = route.name === 'index' && todo > 0 ? todo : 0;
        return (
          <Pressable key={route.key} accessibilityRole="tab" accessibilityState={{ selected: focused }}
            accessibilityLabel={badge ? `${tab.label}, ${badge} action(s) à faire` : tab.label}
            onPress={() => {
              const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
              if (!focused && !event.defaultPrevented) navigateToTab(route.key);
            }}
            style={s.item}>
            <View style={[s.pill, focused && s.pillOn]}>
              <Icon name={focused ? tab.active : tab.icon} size={26} color={focused ? c.link : c.muted} />
              {badge > 0 && <View style={s.badge}><Text style={s.badgeText}>{badge > 99 ? '99+' : badge}</Text></View>}
            </View>
            <Text style={[s.label, focused && s.labelOn]}>{tab.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const useStyles = themedStyles((c) => ({
  bar: { flexDirection: 'row', backgroundColor: c.card, borderTopWidth: 1, borderTopColor: c.border, paddingTop: 6 },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 56, gap: 2 },
  pill: { width: 64, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  pillOn: { backgroundColor: c.primaryTint },
  label: { fontSize: 13, fontWeight: '700', color: c.muted },
  labelOn: { color: c.link, fontWeight: '800' },
  badge: {
    position: 'absolute', top: -4, right: 6, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5,
    backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center',
  },
  badgeText: { fontSize: 12, fontWeight: '800', color: c.onPrimary },
}));

/** Navigation principale : Accueil, Vagues, Stock, Statistiques. Le retour Android revient à l’accueil. */
import { Tabs } from 'expo-router/js-tabs';
import { TabBar } from '../../components/TabBar';
import { useTheme } from '../../theme';

export default function TabsLayout() {
  const { c } = useTheme();
  return (
    <Tabs backBehavior="firstRoute" tabBar={(props) => <TabBar {...props} />}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: c.bg } }}>
      <Tabs.Screen name="index" options={{ title: 'Accueil' }} />
      <Tabs.Screen name="waves" options={{ title: 'Vagues' }} />
      <Tabs.Screen name="stock" options={{ title: 'Stock' }} />
      <Tabs.Screen name="stats" options={{ title: 'Statistiques' }} />
    </Tabs>
  );
}

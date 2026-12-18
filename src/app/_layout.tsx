/**
 * Racine de l’appli (Expo Router, M4UX) : thème Eier, dialogues, état partagé, puis une pile
 * native : onglets principaux, page d’une vague, nouvelle incubation et pages du stock (M5), avec le retour Android.
 */
import { Stack, ThemeProvider as NavigationTheme, DarkTheme, DefaultTheme, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider } from '../components/AppProvider';
import { DialogProvider } from '../components/AppDialog';
import { ThemeProvider, useTheme } from '../theme';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <DialogProvider>
          <AppProvider onRestored={() => { if (router.canDismiss()) router.dismissAll(); }}>
            <Navigation />
          </AppProvider>
        </DialogProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function Navigation() {
  const { c, mode } = useTheme();
  const base = mode === 'dark' ? DarkTheme : DefaultTheme;
  const theme = { ...base, dark: mode === 'dark', colors: { ...base.colors, background: c.bg, card: c.card, text: c.text, border: c.border, primary: c.primary } };
  return (
    <NavigationTheme value={theme}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: 'slide_from_right' }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="wave/[id]" />
        <Stack.Screen name="new" options={{ animation: 'slide_from_bottom' }} />
        <Stack.Screen name="stock/lots" />
        <Stack.Screen name="stock/lot/[id]" />
        <Stack.Screen name="stock/journal" />
        <Stack.Screen name="stock/movement" options={{ animation: 'slide_from_bottom' }} />
        <Stack.Screen name="stock/inventory" options={{ animation: 'slide_from_bottom' }} />
        <Stack.Screen name="stock/correct" options={{ animation: 'slide_from_bottom' }} />
        <Stack.Screen name="stock/setup" options={{ animation: 'slide_from_bottom' }} />
      </Stack>
    </NavigationTheme>
  );
}

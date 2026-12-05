/**
 * Thème de l'appli : palette « coquille d'œuf » (clair) et bruns chauds (sombre),
 * police Nunito, et le choix clair/sombre mémorisé sur le téléphone.
 */
import { createContext, createElement, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Appearance, StyleSheet, useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type Palette = {
  dark: boolean;
  bg: string;
  card: string;
  text: string;
  /** Texte secondaire (assez contrasté sur fond carte et fond page). */
  muted: string;
  /** Texte tertiaire sur fond de carte (méta-infos). */
  soft: string;
  border: string;
  primary: string;
  primaryDark: string;
  primarySoft: string;
  primaryTint: string;
  onPrimary: string;
  /** Liens et textes d'action en orange (plus foncé que primary pour la lisibilité). */
  link: string;
  warnBg: string;
  warnText: string;
  success: string;
  successBg: string;
  danger: string;
  dangerBg: string;
  pendingBg: string;
  neutralBg: string;
  backdrop: string;
  shadow: string;
};

export const LIGHT: Palette = {
  dark: false,
  bg: '#F6F1E9',
  card: '#FFFFFF',
  text: '#2A2118',
  muted: '#7A6B5B',
  soft: '#5E5143',
  border: '#E6DCCD',
  primary: '#D9822B',
  primaryDark: '#B5651B',
  primarySoft: '#F3D9B8',
  primaryTint: '#FFF8EF',
  onPrimary: '#FFFFFF',
  link: '#A65A16',
  warnBg: '#FFF1D6',
  warnText: '#8A5A00',
  success: '#2E7D4F',
  successBg: '#E3F4EA',
  danger: '#B83227',
  dangerBg: '#FBE6E3',
  pendingBg: '#FFF1D6',
  neutralBg: '#EFE8DC',
  backdrop: 'rgba(30,20,10,0.45)',
  shadow: '#000000',
};

export const DARK: Palette = {
  dark: true,
  bg: '#17120D',
  card: '#241D16',
  text: '#F4ECE1',
  muted: '#B8A894',
  soft: '#CDBFAE',
  border: '#3A3027',
  primary: '#E8964A',
  primaryDark: '#C97A34',
  primarySoft: '#5A3F22',
  primaryTint: '#33261A',
  onPrimary: '#1B130B',
  link: '#F0A860',
  warnBg: '#3A2D16',
  warnText: '#F2C46D',
  success: '#7FD3A2',
  successBg: '#1D3527',
  danger: '#F08A7E',
  dangerBg: '#3A1F1B',
  pendingBg: '#3A2D16',
  neutralBg: '#30271F',
  backdrop: 'rgba(0,0,0,0.6)',
  shadow: '#000000',
};

/** Nunito est embarquée dans l'appli (plugin expo-font, graisses 400 à 900). */
export const FONT = 'Nunito';

type Mode = 'light' | 'dark';
/** Choix de l'utilisateur : suivre le téléphone, ou forcer clair / sombre. */
export type ThemePref = 'system' | Mode;
const KEY_THEME = 'eier.theme.v1';

type ThemeValue = { c: Palette; mode: Mode; pref: ThemePref; setPref: (p: ThemePref) => void };
const ThemeCtx = createContext<ThemeValue>({ c: LIGHT, mode: 'light', pref: 'system', setPref: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [pref, setPrefState] = useState<ThemePref>('system');

  useEffect(() => {
    AsyncStorage.getItem(KEY_THEME)
      .then((v) => {
        if (v === 'light' || v === 'dark') {
          setPrefState(v);
          Appearance.setColorScheme(v); // boîtes de dialogue Android (date, alertes) au même thème
        }
      })
      .catch(() => {});
  }, []);

  const mode: Mode = pref === 'system' ? (system === 'dark' ? 'dark' : 'light') : pref;

  const setPref = useCallback((p: ThemePref) => {
    setPrefState(p);
    Appearance.setColorScheme(p === 'system' ? 'unspecified' : p);
    (p === 'system' ? AsyncStorage.removeItem(KEY_THEME) : AsyncStorage.setItem(KEY_THEME, p)).catch(() => {});
  }, []);

  const value = useMemo(() => ({ c: mode === 'dark' ? DARK : LIGHT, mode, pref, setPref }), [mode, pref, setPref]);
  return createElement(ThemeCtx.Provider, { value }, children);
}

export const useTheme = () => useContext(ThemeCtx);

/** Feuille de styles dépendante du thème (une instance par palette, mise en cache). */
type Styles = Parameters<typeof StyleSheet.create>[0];

export function themedStyles<S extends Styles>(make: (c: Palette) => S & Styles) {
  const cache = new Map<Palette, Readonly<S>>();
  return function useStyles(): Readonly<S> {
    const { c } = useTheme();
    let st = cache.get(c);
    if (!st) {
      st = StyleSheet.create(make(c));
      cache.set(c, st);
    }
    return st;
  };
}

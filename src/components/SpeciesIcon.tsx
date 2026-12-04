/** Icône d'une espèce (pack « Coquille »), à la place des emoji. */
import { memo } from 'react';
import { SvgXml } from 'react-native-svg';
import { SPECIES_ICONS } from '../lib/speciesIcons';
import { DEFAULT_SPECIES_ID } from '../lib/species';

export const SpeciesIcon = memo(function SpeciesIcon({ id, size = 40 }: { id: string; size?: number }) {
  const xml = SPECIES_ICONS[id] ?? SPECIES_ICONS[DEFAULT_SPECIES_ID];
  return <SvgXml xml={xml} width={size} height={size} accessibilityElementsHidden importantForAccessibility="no" />;
});

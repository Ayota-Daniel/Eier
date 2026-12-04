import { writeFileSync } from 'node:fs';
import { icon, SPECIES } from './render.mjs';
const out = process.argv[2];
const lines = SPECIES.map((s) => {
  const xml = icon('coquille', s, 64, '')
    .replace(/ width="64" height="64"/, '')
    .replace(/ role="img" aria-label="[^"]*"/, '')
    .replace(/ xmlns="[^"]*"/, '');
  return `  '${s.id}':\n    '${xml}',`;
});
writeFileSync(out, `/**
 * Icônes d'espèces, pack « Coquille » : l'oiseau sort d'un œuf de la couleur de la coquille
 * de l'espèce. Fichier GÉNÉRÉ par tools/species-icons/gen-rn.mjs : ne pas modifier à la main.
 */
export const SPECIES_ICONS: Record<string, string> = {
${lines.join('\n')}
};
`);
console.log(SPECIES.length, 'icônes');

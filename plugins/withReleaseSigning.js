/**
 * Config plugin Expo : signe le build Android « release » avec votre propre clé,
 * si un fichier `keystore.properties` existe à la racine du projet.
 * Sans ce fichier, le build release est signé avec la clé de debug (comportement Expo par défaut).
 *
 * keystore.properties (à NE PAS publier) :
 *   storeFile=../../eier-release.keystore   (chemin relatif à android/app)
 *   storePassword=...
 *   keyAlias=eier
 *   keyPassword=...
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// eier-release-signing';

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let gradle = cfg.modResults.contents;
    if (gradle.includes(MARKER)) return cfg;

    // 1) Charger keystore.properties
    gradle = gradle.replace(
      /android\s*\{/,
      `${MARKER}
def eierKeystoreFile = rootProject.file("../keystore.properties")
def eierKeystore = new Properties()
if (eierKeystoreFile.exists()) { eierKeystore.load(new FileInputStream(eierKeystoreFile)) }

android {`,
    );

    // 2) Déclarer la signingConfig release
    gradle = gradle.replace(
      /signingConfigs\s*\{/,
      `signingConfigs {
        release {
            if (eierKeystoreFile.exists()) {
                storeFile file(eierKeystore['storeFile'])
                storePassword eierKeystore['storePassword']
                keyAlias eierKeystore['keyAlias']
                keyPassword eierKeystore['keyPassword']
            }
        }`,
    );

    // 3) L'utiliser pour le buildType release
    gradle = gradle.replace(
      /(release\s*\{[^}]*?)signingConfig\s+signingConfigs\.debug/,
      `$1signingConfig eierKeystoreFile.exists() ? signingConfigs.release : signingConfigs.debug`,
    );

    cfg.modResults.contents = gradle;
    return cfg;
  });
};

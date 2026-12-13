# Eier M2 · Suivi des incubations

La branche `feat/m2-incubation-tracking` part du commit de fusion M1 `fa431d7a7694aa2ae910d3781372e4d3cf46d5d7`. La CI de M1 était verte et la PR était fusionnable sans demande de modification bloquante. La version visible du build M2 est **1.4.3**, avec le `versionCode` Android **12**. [PR M1](https://github.com/Ayota-Daniel/Eier/pull/2)

## Modèle métier et stockage

| Table | Données |
| --- | --- |
| `incubation_waves` | Vague et plan historiques. Le champ `initial_egg_count` est un entier strictement positif ou `NULL` si la quantité est inconnue. |
| `wave_assessments` | Un résultat courant par vague et mirage. Il conserve son identifiant et sa date d’enregistrement à la correction. |
| `egg_discard_events` | Un retrait daté, une quantité entière positive, une catégorie, un moment et une note facultative. |
| `wave_observations` | Texte daté à l’heure de l’observation. Le moment associé est facultatif. |

Les trois tables enfants ont leur propre clé primaire, des clés étrangères avec suppression en cascade et des index sur la vague et les dates. Le passage de `PRAGMA user_version` 1 à 2 ajoute les structures dans une transaction. Il laisse les quantités historiques à `NULL`, avec des listes vides, et ne modifie ni les dates de planification ni les références du calendrier. La migration AsyncStorage de M1 reste disponible pour les anciennes installations qui passent directement à M2.

Le repository lit le suivi et réévalue l’ensemble des quantités dans une transaction avant d’enregistrer un changement. Les accès utilisent le même verrou SQLite que les rappels et le calendrier. Les mises à jour des références natives conservent la quantité initiale. Les dates de mirage et d’exclusion sont des jours civils. Une observation conserve son heure en UTC, affichée selon le fuseau du téléphone. Chaque entrée garde sa date de création et sa dernière modification.

## Quantités et dates

- Quantité restante = quantité initiale − somme de toutes les exclusions.
- Population au Mirage 1 = quantité initiale − exclusions déclarées **Avant le Mirage 1**.
- Population au Mirage 2 = quantité initiale − exclusions **Avant le Mirage 1**, **Au Mirage 1** et **Entre les deux mirages**.
- Restant à classer à un mirage = population disponible − résultat du mirage − exclusions déclarées à ce mirage. Le taux affiché rapporte le résultat à la population disponible pour ce mirage.
- Un résultat enregistré à zéro reste visible. Une étape sans résultat ou une quantité initiale inconnue reste explicitement renseignée comme telle. Le Mirage 2 peut être saisi en l’absence du premier.
- Une correction qui rend le stock ou un résultat incohérent est refusée avant écriture. Les résultats qualifiés n’entrent pas dans le calcul des pertes. Un retrait classé **Autre moment** affecte le restant global et reste sans attribution à un mirage.
- Les actions de mirage apparaissent au premier jour prévu par les paramètres historiques de la vague, puis restent accessibles. La date réelle saisie et la date d’enregistrement restent distinctes.

## Catégories et moments d’exclusion

| Identifiant stable | Libellé |
| --- | --- |
| `unfertilized` | Non fécondé / œuf clair |
| `embryonic_death` | Développement arrêté / embryon mort |
| `poor_development` | Croissance insuffisante |
| `damaged` | Œuf fêlé ou endommagé |
| `contaminated` | Contamination / fuite |
| `other` | Autre, avec précision obligatoire |

Les moments sont `before_mirage1`, `mirage1`, `between_mirages`, `mirage2`, `after_mirage2`, `eclosoir`, `eclosion` et `other`. Les catégories sont des saisies manuelles de l’éleveur. Chaque retrait déclaré est compté une seule fois à son moment. Le modèle agrégé ne peut pas identifier deux déclarations concernant le même œuf physique.

## Sauvegarde et récupération

Les exports restent au **format 2**, avec un **modèle portable 2** indépendant du schéma SQLite. Les modèles M0 et M0R sont migrés en quantité inconnue et suivi vide. Un fichier M2 transporte les résultats, exclusions et observations avec leurs dates. La limite reste de 512 Kio.

La révision d’aperçu inclut désormais l’intégralité du suivi. Le remplacement des vagues, des trois tables enfants et des préférences validées se fait dans la transaction qui écrit le point de récupération. Un import identique conserve le point existant. Les points M0R et M1 restent lisibles. Le calendrier du téléphone et les intentions de transfert restent locaux. [Format de sauvegarde](../format-sauvegarde.md)

## Vérifications

Les **37 tests** passent, dont les 31 régressions M0/M0R/M1 conservées et 6 scénarios M2 supplémentaires. Les tests SQLite utilisent de vrais fichiers et couvrent la migration depuis le schéma 1, l’annulation du changement de schéma sur erreur, les accès concurrents, les contraintes métier, les sauvegardes et la réouverture des données. L’installation propre, TypeScript, ESLint et la vérification des icônes sont verts dans la CI du commit de l’APK. [Exécution GitHub Actions](https://github.com/Ayota-Daniel/Eier/actions/runs/49146400615)

## Recette Android

La recette utilise une copie isolée du profil Android 11 x86_64 de M1 avec deux vagues fictives. L’installation de l’APK M2 signé par-dessus M1, Wi-Fi et données mobiles coupés, a fait passer la base du schéma 1 au schéma 2. Les deux vagues historiques conservent leurs dates et fenêtres, les heures et identifiants de rappel ainsi que les huit événements déjà présents. Leur quantité initiale est `NULL`.

Une vague fictive de 100 œufs a été créée avec un J0 antérieur aux deux mirages. L’interface a permis la saisie tardive de 80 puis 75 œufs qualifiés, deux exclusions de 15 et 8 par catégorie et une observation datée. Le bilan affichait **77 œufs restants**, dont 5 puis 2 restaient à classer aux mirages respectifs.

Le fichier exporté hors connexion depuis Android contenait les trois vagues, les deux mirages, les deux exclusions et l’observation. Après avoir corrigé la quantité à 101, la restauration via le sélecteur Android a remis la quantité à 100 et rétabli le suivi complet. Les huit événements d’agenda préexistants sont restés identiques.

La lecture de SQLite après fermeture forcée et redémarrage a retrouvé les mêmes données. Dans le profil fictif, les identifiants de rappel des deux vagues futures ont été vidés, puis `eier-sync-check` a été déclenchée par WorkManager avec l’application en arrière-plan. Android a signalé un succès. Les huit identifiants sont réapparus dans SQLite et le suivi de la troisième vague est resté intact.

<img src="m2-bilan-clair.png" width="270" alt="Bilan M2 en thème clair, 77 œufs restants">
<img src="m2-historique-sombre.png" width="270" alt="Historique M2 en thème sombre, deux exclusions et une observation">

## APK de test

L’APK `dist/Eier-1.4.3-M2-0cec05b.apk` correspond au commit `0cec05b`. Il porte le paquet `app.eier.incubation`, affiche `1.4.3` et utilise le `versionCode` 12. Son certificat correspond à celui de l’APK M1 testé.

- SHA-256 APK `ecc5a7b3167f2d9274dfc002937b3f03437e2205aef067232a2b128bce55d61c`
- SHA-256 du certificat `ee021c8961e1116d71b0f20fecdce8dcb382ab8ba3cb28636ea447a4d9c6e55f`

## Risques résiduels et préparation de M3

Le journal est agrégé par quantité et par événement. La limite de 512 Kio s’applique aussi aux historiques riches en observations. La préparation de M3 pourra s’appuyer sur les identifiants stables, la quantité restante et les dates conservées par vague.

La recette Android a utilisé un calendrier local fictif et un déclenchement forcé de WorkManager. La synchronisation sur un compte Google réel, la sonnerie à l’heure prévue et la demande de permission de notifications sur Android 13 et ultérieur restent à vérifier.

# Eier M4 · Statistiques de production et tableau de bord

Version visible **1.4.3**, `versionCode` Android **17**. SQLite reste au schéma **6** et le modèle portable au modèle **5** : M4 ne fait que lire les données, aucune migration ni nouveau format n’a été nécessaire.

## Intégration de M3R

- La PR [#4](https://github.com/Ayota-Daniel/Eier/pull/4) avait une CI verte, aucune revue ni commentaire en attente. Après confirmation du propriétaire, sa description a été actualisée (M3 + M3R) et elle a été fusionnée par squash dans `master` (`de9740e`).
- La branche `feat/m4-production-analytics` part de ce `master`.

## Harmonisation préalable du suivi

`WaveTrackingPanel` ne décide plus localement si un taux de mirage est définitif. Le libellé et l’aide viennent de `hatchIndicators` (`indicators.fertility` et `indicators.development`) par `mirageRateText` ([indicatorText.ts](../../src/lib/indicatorText.ts)). Une population entièrement classée mais concernée par une date historique contradictoire affiche donc « Taux de fécondation observé » et l’aide « Une date historique contredit les éclosions… », comme le contrat métier (nature `partial`, raison `historical_timing`).

## Architecture analytique

| Couche | Fichier | Rôle |
| --- | --- | --- |
| Lecture | `readProductionData` ([analytics.ts](../../src/lib/analytics.ts)) | Vagues, suivi et éclosions lus dans **une seule opération de stockage** (`withStorage`, verrou inter-runtimes). Aucune écriture. |
| Résultat par vague | `productionResults` | Un `ProductionResult` par identifiant stable de vague, calculé par `hatchIndicators`, `hatchSummary`, `activeClosure`, `effectiveEnd`. Les quantités d’une vague clôturée viennent du **bilan figé** de la clôture active ; une clôture M3 sans bilan figé est recalculée et signalée (`source: 'recomputed'`). |
| Agrégation | `productionDashboard`, `aggregateRate`, `countTotal` | Filtres, sections « production terminée » et « en cours », taux agrégés, séries des graphiques. Fonctions pures, testées sans interface. |
| Service | [analyticsService.ts](../../src/lib/analyticsService.ts) | Lecture + calcul, avec la durée mesurée. |
| Interface | [StatsSheet.tsx](../../src/components/StatsSheet.tsx), [StatsCharts.tsx](../../src/components/StatsCharts.tsx) | Affichage seulement : aucune règle métier dans les composants. |

`ProductionResult` est la frontière préparée pour M5 : identifiant stable de vague, espèce, fin réelle effective, identifiant de la clôture active et résultat de production corrigé. Les poussins vivants à la clôture restent un **résultat de production**, pas un stock physique ; aucune vente, achat ou mouvement de stock n’a été ajouté.

## Règles de calcul

- **Production terminée** : vague dont la clôture active a sa **fin réelle effective** (`effectiveEnd`) dans la période. La date de saisie de la clôture n’est pas utilisée.
- **En cours** : vague jamais clôturée ou rouverte, en cours pendant la période (J0 ≤ fin de période). Ses résultats sont provisoires et affichés à part. Une vague rouverte quitte la production terminée jusqu’à sa nouvelle clôture.
- **Pas de double comptage** : seule la clôture active compte. Une clôture corrective remplace la précédente ; une fin réelle corrigée déplace la vague vers la nouvelle période.
- **Taux agrégé = somme des numérateurs / somme des dénominateurs**, jamais une moyenne de pourcentages. Exemple obligatoire : 9/10 et 50/100 donnent **59/110 ≈ 53,6 %**, pas 70 %.
- Pour chaque taux : numérateur, dénominateur, population de référence, vagues contributrices, vagues exclues et raisons d’exclusion. Seules les valeurs **définitives** entrent dans le taux ; les valeurs **partielles** forment une statistique provisoire séparée ; les valeurs **inconnues** sont exclues avec leur raison.
- Les populations ne sont jamais mélangées : chaque taux garde la population de `hatchIndicators` (œufs mis en incubation, disponibles au Mirage 1 ou 2, fécondés connus, transférés, poussins éclos). L’éclosion sur œufs transférés n’existe qu’avec un transfert physique (« sans objet » sinon).
- **Inconnu ≠ zéro** : un total indique le nombre de vagues où la quantité est inconnue ; un zéro confirmé est un zéro connu. Population vide ou dénominateur nul : pas de taux.
- Périodes : ce mois, cette année, tout l’historique, période personnalisée (bornes incluses, dates locales AAAA-MM-JJ comme les dates réelles du suivi), et filtre par espèce.

## Tableau de bord

Accès : nouveau bouton « Statistiques » (icône graphique) dans l’en-tête, à côté des Réglages. La feuille reprend la présentation des Réglages (palette Eier, Nunito, clair et sombre).

1. Filtres (période, dates personnalisées, espèce si plusieurs).
2. **Production terminée** : vagues clôturées, œufs mis en incubation, éclosions, poussins vivants à la clôture, puis trois taux essentiels (éclosion sur quantité initiale, rendement en poussins vivants, taux de fécondation observé).
3. Détail dépliable : écartés, mortalité, non éclos classés et les sept taux avec numérateur / dénominateur, population, vagues contributrices et exclues, raisons et statistique provisoire séparée.
4. **En cours · résultats provisoires**.
5. Graphiques (un à la fois) : production dans le temps, taux dans le temps, espèces, répartition des œufs, qualité des observations. Une période sans donnée n’a pas de marque (« — » ou point absent). Toucher une colonne affiche ses valeurs.
6. Liste des vagues de la sélection : toucher une vague ferme les statistiques, déplie sa carte et y fait défiler l’écran (réouverture et correction s’y font comme avant).

Les statistiques sont recalculées à chaque ouverture, donc après une saisie, une clôture, une réouverture ou une restauration.

## Tests

`npm test` : **73 tests, 73 réussis** (les 66 précédents inchangés + 7 tests M4 sur de vrais fichiers SQLite). `tsc --noEmit` et `eslint . --max-warnings 0` passent.

| Test M4 | Couvre |
| --- | --- |
| Taux agrégés pondérés | 9/10 + 50/100 → **59/110**, pas 70 % ; raisons d’exclusion (mirage absent, pas de transfert physique) |
| Filtres | ce mois, cette année, tout, période personnalisée (bornes inversées corrigées, février), espèce ; vagues en cours selon la période ; série mensuelle ou annuelle, mois sans donnée ≠ zéro ; comparaison par espèce |
| Inconnu ≠ zéro | quantité initiale inconnue, zéro confirmé (0/20 connu), vague en cours sans éclosion (« inconnu ») |
| Clôtures incomplètes et anciennes clôtures | bilan incomplet séparé du taux définitif (130/200 définitif, 60/100 provisoire), bilan complet à fécondation inconnue, clôture M3 sans bilan figé recalculée, répartition limitée aux bilans équilibrés |
| Contradiction historique | population entièrement classée mais date héritée contradictoire : libellé « Taux de fécondation observé », raison `historical_timing` ; réouverture (la vague quitte la production terminée), régularisation, clôture corrective sans double comptage |
| Fin réelle corrigée | réouverture, correction motivée de la fin réelle, nouvelle clôture : la vague passe de novembre à décembre, compte une seule fois |
| Restauration et lecture seule | aucune requête d’écriture pendant la lecture (`runAsync` piégé), tables identiques avant et après ; statistiques identiques après export, vidage et restauration |

## Recette Android

Émulateur Pixel 4 XL, Android 11 x86_64, APK release signé. Données fictives uniquement.

| Vérification | Résultat |
| --- | --- |
| Mise à jour par-dessus M3R (`versionCode` 16 → 17) sans désinstallation | Faite deux fois : avec un build intermédiaire sur la vague M3R de l’émulateur, puis avec l’APK final sur 1 000 vagues restaurées dans M3R. Données conservées, statistiques disponibles. |
| Jeu de recette aux résultats calculés à la main (5 vagues, restauré depuis un fichier) | Cette année : 4 clôturées, 150 œufs (+ 1 vague inconnue), 109 éclosions, 104 vivants, éclosion 89/150 = 59,3 %, rendement 84/150 = 56 %, fécondation 90/100 = 90 %, sur fécondés 50/90 = 55,6 %, sur transférés 30/40 = 75 %, survie 84/89 = 94,4 % et provisoire séparé 20/20. Répartition 10 + 84 + 5 + 51 = 150. Espèces : Poule 59/110 = 53,6 %, Caille 30/40 = 75 %. Tout est conforme. |
| Réouverture et correction depuis les statistiques | Liste des vagues → vague B ouverte et dépliée → réouverture : 3 clôturées, 59 éclosions ; B passe « en cours ». Nouvelle clôture au 15/12 : 4 clôturées, 109 éclosions (pas de double comptage) ; « Ce mois » compte B et C (140 œufs, 80 éclosions, 57,1 %). |
| Thèmes clair et sombre | Vérifiés, captures ci-dessous. |
| Hors connexion | Mode avion activé, appli arrêtée puis relancée : statistiques identiques. |

![Tableau de bord, clair](m4-tableau-clair.png) ![Taux, clair](m4-taux-clair.png) ![Tableau de bord, sombre](m4-tableau-sombre.png) ![Répartition, sombre](m4-repartition-sombre.png)

### Mesure du temps de calcul

Historique de **1 000 vagues** (2,05 Mo, 900 clôturées et 100 en cours, chacune avec 2 mirages, 2 retraits, 2 éclosions, mortalité éventuelle). Il a été généré avec le code de l’appli sur SQLite réel puis restauré.

- Durée mesurée : lecture SQLite et calcul (`loadProductionResults`), affichée en pied d’écran. Le rendu n’est pas compris.
- Conditions : émulateur Android 11 x86_64, 4 cœurs et 2 Go de RAM, hôte AMD Ryzen 5 5600G, APK release, mode avion.
- Résultats : **938 ms** à la première ouverture après le lancement (base froide), puis **166 ms** et **143 ms**.
- Sur Node 24 (même hôte), le calcul seul prend 42 ms pour 1 000 vagues.
- Les totaux affichés (900 clôturées, 80 966 œufs, 49 483 éclosions) sont identiques au calcul Node.

## Défaut antérieur constaté pendant la recette

Avec un historique conséquent, l’appli **plante quand elle passe en arrière-plan** : touche Accueil, ou ouverture du sélecteur de fichiers pour une restauration. L’erreur est `TransactionTooLargeException`, avec un état d’activité de 1,34 Mo pour 400 vagues et 3,34 Mo pour 1 000.

Le défaut est **reproduit à l’identique avec l’APK M3R** (`versionCode` 16) : il vient de l’écran principal, qui affiche toutes les cartes de vagues, et non de M4. Le seuil se situe vers 300 vagues. Les données restent intactes, mais au-delà de ce seuil la restauration et l’export par le sélecteur deviennent impossibles. M4 ne le corrigeait pas ; il est corrigé par M4R (`versionCode` 18), voir [M4R-scalability.md](M4R-scalability.md).

## APK signé

- Fichier : `dist/Eier-1.4.3-M4-4e44fc8.apk`, construit au commit `4e44fc8` (le commit suivant ne touche qu’un test).
- Version visible **1.4.3**, `versionCode` **17**.
- SHA-256 de l’APK : `f1e6f4516716cbda0f5c4b0ac592c6c70753f244545474353e8b6a9a273afe36`
- Certificat inchangé, SHA-256 : `ee021c8961e1116d71b0f20fecdce8dcb382ab8ba3cb28636ea447a4d9c6e55f`

## Limites et reprise

- Pas de test sur un appareil physique.
- La mesure de performance vient d’un émulateur, pas d’un téléphone d’entrée de gamme.
- Défaut antérieur ci-dessus (plantage en arrière-plan au-delà d’environ 300 vagues), non corrigé dans M4.
- La période « en cours » est l’intervalle de J0 à aujourd’hui. Une vague en cours n’a pas de date de fin et n’entre dans aucun graphique temporel.
- Les vagues sans quantité initiale comptent dans les éclosions mais pas dans les taux sur quantité initiale. Elles sont signalées « inconnu pour N vague(s) ».
- M5 n’est pas commencé. Il pourra s’appuyer sur `ProductionResult` (identifiant stable, clôture active, résultat corrigé), sans stock, vente ni comptabilité dans M4.

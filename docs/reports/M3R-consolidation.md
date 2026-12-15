# Eier M3R · Consolidation métier avant M4 et M5

M3R poursuit la branche `feat/m3-hatching-tracking` après la revue du commit `38916beee6920f286c614329d4e54fee310117a7`. La version visible reste **1.4.3**. L’APK Android final utilise le `versionCode` **16**. M4 et M5 ne sont pas commencés. [PR #4](https://github.com/Ayota-Daniel/Eier/pull/4)

Commits : [`29777cf`](https://github.com/Ayota-Daniel/Eier/commit/29777cfe290cad0288df3bc10abee47f631b2014) (correctifs, tests, documentation) [`60b9c27`](https://github.com/Ayota-Daniel/Eier/commit/60b9c2720b5ade29c62273be8736d40127cd8a07) (accord d’un libellé relevé pendant la recette) et [`c287b1b`](https://github.com/Ayota-Daniel/Eier/commit/c287b1b5ad0e6b27d5005583d793ddf0b7e88184) (rétrocompatibilité des contradictions acceptées par M3).

## Vérification de la revue

Les quatre constats ont été reproduits sur `38916be` avant correction :

- `hatchIndicators` affichait 90 % d’éclosion sur fécondés pour 100 œufs, 50 fécondés, 50 indéterminés et 45 éclosions. La condition `mirage1.available === initial` ne garantissait pas que chaque œuf était classé.
- Sans transfert renseigné, `validateHatching` ne comparait aucun mirage aux éclosions. Un Mirage 1 daté du 22 décembre après des éclosions du 21 était accepté.
- Le libellé « Quantité restante » de `WaveTrackingPanel` valait toujours quantité initiale − exclusions, même après les éclosions.
- `HatchClosure` ne conservait pas le bilan quantitatif de chaque clôture.

## P1 · Indicateurs de production

`fertilityKnowledge` (`src/lib/hatching.ts`) décrit ce que le Mirage 1 apprend sur la vague entière. La fécondation n’est connue que pour les œufs comptés fécondés et pour les retraits **Non fécondé confirmé** au Mirage 1. `summarizeTracking` expose ce nombre par mirage dans `confirmedInfertile`. Un œuf non classé ou un retrait d’une autre catégorie laisse la fécondation indéterminée. C’est aussi le cas d’un œuf écarté avant le mirage ou d’un chevauchement inconnu. Aucune infertilité n’est déduite de l’absence de résultat positif ni de la seule présence d’une exclusion.

`hatchIndicators` sépare désormais deux complétudes :

- `production` : `open`, `incomplete` ou `complete`, selon la clôture active ;
- `biology` : `complete`, `incomplete` ou `unknown`, avec les nombres de fécondés, de non fécondés confirmés et d’indéterminés.

Chaque indicateur suit le contrat `Indicator` réutilisable par M4 : `numerator`, `denominator`, `value`, `nature` (`definitive`, `partial`, `unknown`), `reason` et `population` de référence. `populations` regroupe la population initiale, la population disponible au Mirage 1, les œufs à fécondation connue, les fécondés, les transférés, les éclos et les vivants.

| Indicateur | Population | Définitif si |
| --- | --- | --- |
| `fertility` | Disponibles au Mirage 1 | Aucun œuf à fécondation indéterminée à ce mirage |
| `development` | Disponibles au Mirage 2 | Aucun œuf restant à classer au Mirage 2 |
| `excluded`, `hatchingOnInitial`, `liveYield` | Initiale | Bilan de production complet |
| `hatchingOnTransferred` | Transférés | Bilan complet et transfert physique |
| `hatchingOnFertile` | Fécondés | Bilan complet **et** fécondation connue pour toute la vague |
| `survivalAtClosure` | Éclos | Bilan complet |

Un taux observé sur une vague ouverte ou un bilan incomplet reste disponible avec la nature `partial`. Si la fécondation n’est pas entièrement connue, `hatchingOnFertile` vaut `null` avec la nature `unknown` et le motif `fertility_unknown`, même lorsque le bilan de production est complet. Les autres motifs sont documentés dans le type `IndicatorReason`. Aucun tableau de bord n’a été ajouté.

Dans le suivi, le taux du Mirage 1 devient « Taux de fécondation observé » lorsqu’il n’est pas définitif. La ligne suivante précise le nombre d’œufs à fécondation indéterminée.

## P1 · Chronologie sans transfert

`validateHatching` refuse désormais deux cas, que le transfert soit absent, physique ou sur le même équipement :

- un mirage daté **strictement après** la première éclosion ;
- un retrait rattaché aux mirages, c’est-à-dire avant le Mirage 1, au Mirage 1, entre les mirages ou au Mirage 2, daté après la première éclosion.

Seule la date réelle compte : un mirage réalisé avant les éclosions peut être saisi plus tard. Le même jour, aucun ordre n’est déclaré entre mirage et éclosion. L’incertitude est conservée et la saisie acceptée. Les retraits **Après le Mirage 2**, **Mise en éclosoir**, **Éclosion** et **Autre moment** restent hors de cette règle, faute d’ordre établi.

La règle s’applique dans les deux sens. Elle couvre l’ajout ou la correction d’un mirage ou d’un retrait par la validation croisée M2R. Elle couvre aussi l’ajout ou la correction d’une éclosion. Le contrôle est appliqué à la lecture d’une sauvegarde, à la restauration transactionnelle et dans les transactions SQLite. Avec le même équipement, un retrait affecté aux œufs **non transférés** est refusé.

Les dates M2 marquées `legacyTiming` et les dates déjà mises en doute par M2R ne participent pas au contrôle. Elles restent lisibles, comme dans M2R. Les contradictions acceptées par M3 sont traitées de la même façon : voir « Contradictions héritées de M3 ». Une sauvegarde au modèle 5 qui contient une contradiction sur une date non marquée reste refusée.

## P2 · Quantités affichées

`eggBalance` dérive les quantités de la vague entière sans modifier les calculs historiques des mirages. Le suivi affiche :

- **Quantité initiale** et **Total écarté**.
- **Œufs non écartés**, total historique égal à la quantité initiale moins les exclusions. Une note précise qu’il comprend les œufs éclos.
- Dès qu’une éclosion est observée ou confirmée nulle : **Total éclos** et **Œufs ni éclos ni écartés**. Tant que la vague est ouverte, ces œufs restent à classer à la clôture.
- Après la clôture : **Œufs non éclos classés** et **Œufs restant à classer**. Ce dernier nombre est l’écart inexpliqué, ou « Inconnu » sans classification.

Pour 100 œufs, 15 exclusions, 72 éclosions et 13 non éclos, l’écran affiche 85 non écartés comme total historique. Il affiche aussi 13 œufs ni éclos ni écartés, 13 classés et 0 restant à classer. Le panneau Éclosion et clôture conserve ses calculs par population transférée.

## P2 · Bilans figés et corrections

Chaque nouvelle clôture enregistre un `snapshot` compact et immuable. Il contient la quantité initiale connue, les exclusions, le mode et la quantité de transfert, le total éclos, les poussins vivants et morts, les œufs non éclos classés et la complétude. Les résultats valent `null` si aucune éclosion n’a été observée ni confirmée nulle. Ce bilan sert à la traçabilité. Le bilan courant reste calculé à partir des événements sources. Pour la clôture active, le bilan figé doit correspondre au calcul, sinon la donnée est refusée.

- `kind` vaut `production` pour la première clôture d’une vague et `correction` ensuite. `replaces` cite la clôture précédente. M4 et M5 doivent compter une seule production par vague : la clôture active en donne la version courante, les précédentes restent l’historique.
- La réouverture ne modifie que `reopened_at`, `reopen_note` et la correction de fin. Des déclencheurs SQLite refusent toute réécriture du bilan figé, de la fin réelle, de l’horodatage, de la complétude, de la note et des œufs classés.
- Une nouvelle clôture reçoit son propre identifiant et son propre bilan. Aucun mouvement de stock M5 n’est créé.
- Les clôtures M3 existantes gardent `snapshot = null`. L’historique indique « Bilan enregistré à cette clôture non disponible ». Rien n’est reconstruit à partir des données corrigées. Un bilan absent ne peut pas suivre un bilan figé.

## Correction de la fin réelle

La protection M3 est conservée : après une réouverture, un décès postérieur à la fin réelle précédente est refusé. Une vague rouverte propose maintenant **Corriger la fin réelle précédente**. Cette action enregistre `endCorrection` sur la dernière clôture, avec la nouvelle date, le motif obligatoire et l’horodatage. La date d’origine et le bilan figé restent intacts. La protection utilise ensuite la date corrigée (`effectiveEnd`).

Une correction est refusée sans motif, avec la date déjà retenue ou avant une éclosion ou un décès déjà enregistré. Eier ne déplace jamais un constat implicitement d’une période à l’autre. La correction n’est possible que sur la dernière clôture rouverte. Elle se fige à la clôture suivante.

**Conséquences pour M5.** Les décès postérieurs à la fin réelle retenue appartiendront au futur suivi d’élevage. Une correction qui avance la fin réelle n’est acceptée que si aucun décès d’incubation ne la dépasse. Une correction qui la recule rattache à l’incubation la période ajoutée. M5 devra donc vérifier qu’aucune mortalité d’élevage n’est datée dans l’intervalle concerné, ou demander une décision explicite. Il ne devra jamais réaffecter automatiquement un mouvement de stock.

## Contradictions héritées de M3

La revue de `3c3e25e` a relevé un problème. M3 acceptait un mirage, ou un retrait rattaché aux mirages, daté après les premières éclosions sans transfert renseigné. Or `serializeBackup` appelle `validateBackup`. Une base M3 migrée conservait donc ses données dans SQLite, mais **ne pouvait plus être exportée** : « Données de sauvegarde invalides (Le Mirage 1 daté du 08/12/2026 ne peut pas suivre les premières éclosions…) ». Le problème a été reproduit avec une vraie base SQLite au schéma 4. Les anciennes sauvegardes au modèle 4 et les points de récupération M3 étaient touchés de la même façon.

Le correctif réutilise le mécanisme historique de M2R, `legacyTiming`. Ces entrées deviennent des dates historiques au lieu d’être refusées. Leurs dates, quantités et identifiants ne changent pas :

- La **migration SQLite 6** marque `legacy_timing = 1` les mirages et retraits rattachés aux mirages datés après la première éclosion de leur vague.
- La lecture d’une **sauvegarde au modèle 4** applique le même marquage avant validation. Les erreurs structurelles et numériques restent refusées.
- L’export d’un **point de récupération** applique aussi ce marquage (`toBackupData(..., historical)`). L’export de l’état courant n’est pas assoupli.
- Une sauvegarde au **modèle 5** non marquée reste refusée. La validation des sauvegardes n’est pas assouplie globalement.

Le marquage est exporté au modèle 5, ce qui conserve l’incertitude après un export puis un réimport. `hatchChronologyConflicts` liste les entrées concernées. Le suivi affiche pour chacune « date historique postérieure aux premières éclosions ». Tant qu’elle existe, le taux de fécondation et la proportion bien développée sont `partial` avec le motif `historical_timing`. La fécondation de la vague devient incomplète, donc le taux d’éclosion sur fécondés est indisponible.

Pour régulariser, l’utilisateur corrige la date réelle du mirage ou du retrait, ou celle des éclosions. Changer la date ou le moment retire le marquage, comme dans M2R, et la nouvelle date est validée strictement. Modifier seulement la quantité conserve le marquage. Une nouvelle contradiction reste refusée, même à côté d’une donnée historique. Une éclosion ajoutée plus tôt reste acceptée si elle ne crée pas de contradiction avec une date non marquée.

## Migrations et sauvegardes

- Le schéma SQLite **5** ajoute les colonnes `snapshot` et `end_correction` en JSON à `wave_closures`, ainsi que deux déclencheurs d’immuabilité, dans la transaction de migration habituelle. Les identifiants et les données M3 sont conservés.
- Le modèle portable passe à **5**, avec la même enveloppe au format 2. Les modèles 1 à 4 restent lisibles. Une sauvegarde au modèle 4 ou un point de récupération M3 sont lus avec des bilans et corrections à `null`, puis exportés au modèle 5 sans bilan inventé. Le journal de récupération reste en version 4. Les révisions d’aperçu, la restauration transactionnelle, la vérification après écriture et la restauration identique incluent ces champs. [Format de sauvegarde](../format-sauvegarde.md)
- La réserve de 8 Kio par suivi ouvert couvre la clôture. Le bilan maximal mesuré par test occupe moins de 7 Kio, en comptant 4 catégories, des notes au plafond en caractères de 4 octets et des nombres maximaux. Le bilan figé occupe environ 300 octets. La réouverture et la correction de fin passent par le contrôle de croissance habituel. L’historique n’est jamais tronqué.

## Tests

Les 52 tests sont conservés. Huit assertions ont été adaptées au nouveau comportement. Trois attendaient le schéma SQLite 4, deux le modèle portable 4, et trois lisaient `liveYield` comme un nombre au lieu du contrat `indicators.liveYield.value`.

Les **12 tests M3R** utilisent de vrais fichiers SQLite. Ils couvrent les scénarios suivants :

- mirage partiel et taux sur fécondés inconnu malgré un bilan complet ;
- exclusions indéterminées ou endommagées ;
- mirage entièrement classé et retrait avant le mirage ;
- chronologie sans transfert, saisie tardive et corrections dans les deux sens ;
- dates M2 préservées et sauvegarde contradictoire refusée ;
- bilan figé après réouverture, déclencheurs SQLite et absence de double production ;
- correction motivée de la fin réelle ;
- migration 4 → 5 et sauvegarde au modèle 4 sans bilan inventé ;
- export, restauration, ancien point de récupération et restauration identique ;
- bilan maximal et clôture proche de 4 Mio ;
- quantités 100 / 15 / 72 / 13 ;
- rappels et agenda après correction et nouvelle clôture.

Deux tests ciblés couvrent ensuite les contradictions héritées. Le premier enchaîne la migration réelle d’une base au schéma 4 contradictoire, l’export après migration, l’export d’un point de récupération M3, le réimport avec conservation de l’incertitude, la correction explicite des dates et le refus d’une nouvelle contradiction. Le second couvre la restauration d’une sauvegarde au modèle 4 concernée, le refus du même contenu au modèle 5 non marqué et le refus d’une erreur numérique.

Les **66 tests**, TypeScript, ESLint et la vérification des 25 icônes passent en local. [CI de `29777cf`](https://github.com/Ayota-Daniel/Eier/actions/runs/49567668456) · [CI de `60b9c27`](https://github.com/Ayota-Daniel/Eier/actions/runs/49572747161)

## Recette Android

La recette utilise l’émulateur Android 11 x86_64 et des données fictives. Le profil de l’émulateur contenait une version 1.4.2 de test. L’APK M3 signé (`versionCode` 14) a été installé par-dessus. Une sauvegarde fictive au modèle 4 a ensuite été restaurée avec le sélecteur Android. Elle contenait une vague clôturée en M3 (100 œufs, 15 écartés, 85 transférés, 72 éclos, 2 décès, 13 non éclos) et une vague ouverte (Mirage 1 à 50 fécondés, 45 éclosions). Le code M3 a validé ce fichier avant l’import.

La mise à jour signée vers M3R (`versionCode` 15) s’est installée sans désinstallation. Les deux vagues, la clôture M3, son identifiant et sa classification étaient conservés. L’historique signalait le bilan M3 comme non disponible. Le suivi affichait les quantités du scénario 100 / 15 / 72 / 13 et « Taux de fécondation observé · 50 % des disponibles » avec 50 œufs à fécondation indéterminée.

Depuis l’interface, la vague clôturée a été rouverte avec un motif. Sa fin réelle a été corrigée du 12 au 13 décembre avec un motif, puis elle a été clôturée à nouveau. L’historique conserve la première clôture, sa réouverture et sa correction. Il présente la nouvelle clôture avec « Bilan corrigé · initial 100 · écartés 15 · transférés 85 · éclos 72 · vivants 70 · morts 2 · non éclos 13 · complet ».

En mode avion, une sauvegarde a été écrite dans un nouveau dossier puis vérifiée. Le fichier relu est au modèle 5. La clôture M3 y garde un bilan `null` et sa correction de fin. La nouvelle clôture porte un bilan de type `correction` qui remplace la clôture M3. Après passage en thème clair, la restauration de ce fichier a rétabli le thème sombre et les deux vagues. Après un arrêt forcé et un redémarrage, l’historique des clôtures était identique.

<img src="m3r-bilan-clair.png" width="290" alt="Suivi en thème clair : 100 initiaux, 15 écartés, 85 non écartés, 72 éclos, 13 non éclos classés, 0 restant"> <img src="m3r-historique-sombre.png" width="290" alt="Historique des clôtures en thème sombre avec bilan M3 indisponible, correction de fin et bilan corrigé"> <img src="m3r-fecondation-sombre.png" width="290" alt="Taux de fécondation observé à 50 % avec 50 œufs indéterminés">

Pendant la recette, le libellé « Taux de fécondation observée » a été corrigé en « observé » dans `60b9c27`. L’APK final a été reconstruit depuis ce commit et installé par-dessus le précédent build M3R. Le libellé corrigé a été vérifié.

### Recette du correctif de rétrocompatibilité

L’émulateur a été réinitialisé, avec des données fictives uniquement. L’APK M3 signé (`versionCode` 14) a restauré une sauvegarde au modèle 4, générée avec le code M3. Elle contenait un Mirage 1 de 80 fécondés daté du 08/12/2026 et une éclosion du 07/12/2026, sans transfert. La mise à jour signée vers `c287b1b` (`versionCode` 16) a fait passer la base du schéma 4 au schéma 6 sans désinstallation.

Le suivi affichait « Mirage 1 daté du 08/12/2026 : date historique postérieure aux premières éclosions » et « Taux de fécondation observé · 80 % des disponibles ». L’export depuis les Réglages a réussi. Le fichier relu est au modèle 5 et conserve `recette-conflit-t0`, sa date, ses 80 fécondés, `legacyTiming: true` et l’éclosion `recette-conflit-h1`.

<img src="m3r-date-historique-clair.png" width="290" alt="Mirage 1 daté après les éclosions signalé comme date historique">

## APK signé

- Fichier local `dist/Eier-1.4.3-M3R-c287b1b.apk`, construit depuis le commit `c287b1b`. Le build précédent `60b9c27` (`versionCode` 15) est remplacé.
- Identifiant Android `app.eier.incubation`, version visible `1.4.3`, `versionCode` 16.
- SHA-256 de l’APK `8bb55f845ecdc29d6554878871fb4abde89a811559de0051f9920d0c82d4ef72`.
- SHA-256 du certificat `ee021c8961e1116d71b0f20fecdce8dcb382ab8ba3cb28636ea447a4d9c6e55f`, identique à celui de l’APK M3. Aucun nouveau certificat n’a été créé.

## Limites et reprise

- Une exclusion « non fécondé confirmé » datée après le Mirage 1 ne remet pas en cause le classement de ce mirage. Une révision biologique de ce type pourra être traitée par M4.
- La chronologie entre un mirage et une éclosion du même jour reste incertaine, faute de champ d’ordre. Une précision d’ordre demanderait une évolution du modèle.
- La règle de chronologie ne s’applique pas aux moments **Après le Mirage 2** et **Autre moment**.
- La recette n’a pas été répétée sur un téléphone physique ni avec un compte Google synchronisé. Dans le sélecteur de fichiers de l’émulateur, les fichiers ont été choisis au clavier : les touchers simulés n’y étaient pas pris en compte.
- Pour M4, lire `hatchIndicators(...).indicators` et afficher la nature et la population avec chaque valeur. Pour M5, partir de la clôture active et de `effectiveEnd`, et traiter `snapshot.kind` comme distinction entre production et correction.

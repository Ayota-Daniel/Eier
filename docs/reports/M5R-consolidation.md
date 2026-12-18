# M5R — Consolidation du stock de poussins

- Branche : `feat/m5-stock-management` (même PR #8, non fusionnée)
- Commit de revue : `45fb507` (M5) → commits M5R `7bc200d`, `53c59f0`, `7e7f434`, `62e2af0` ; complément après la revue de `62e2af0` : `8cb45b9` (section J)
- Version visible : **1.4.3** · versionCode **23** · SQLite **schéma 9** · modèle de sauvegarde **8** · point de récupération **version 7**
- APK courant : `dist/Eier-1.4.3-M5R-8cb45b9.apk` (111 787 789 octets), SHA-256 `9b796ae84db939681c13a7f41de02c2852cf26f8e53fc8811efbf491bf164986`, même certificat que M0 à M5 (`ee021c8961e1116d71b0f20fecdce8dcb382ab8ba3cb28636ea447a4d9c6e55f`)
- APK précédent (versionCode 22, schéma 8, modèle 7) : `dist/Eier-1.4.3-M5R-7e7f434.apk`, SHA-256 `ee373fca2f4fc127bafb0de9c4fd147e263b6e8f2a80e23e77575919ddbddbd9`
- Tests : **125** (les 111 existants, 11 tests M5R et 3 tests M5R-J), TypeScript et ESLint sans avertissement
- Recette Android : émulateur Pixel 4 XL (Android 11, x86_64), données fictives. **Aucun téléphone physique n’a été utilisé.**

## A. Reproduction préalable

Chaque constat a été reproduit avant toute correction, en exécutant le code M5 (`45fb507`) sur de vrais fichiers SQLite (Node, `node:sqlite`) : services du dépôt, puis `serializeBackup` et `deserializeBackup`. Tous les constats sont reproductibles ; aucun n’a été écarté.

| Constat | Résultat obtenu avec M5 | Cause exacte |
| --- | --- | --- |
| **B** Ouverture 10 → 12 | Stock 12 ; export refusé : « Stock incohérent : mouvement d’ouverture. » | `correct` recopie le type du mouvement corrigé. Le remplacement est donc une seconde ouverture, alors que `validateStock` exige que l’ouverture soit le premier mouvement du lot. |
| **C1** Ajustement −2 remplacé par −1 | Stock 9 ; export refusé : « ajustements supérieurs à l’écart constaté » | Le remplacement garde `inventoryId`. La correction compensatoire n’en a pas. `validateStock` additionne donc −2 (annulé) et −1. |
| **C2** Ajustement −2 annulé | Stock 10 ; `inventoryRemaining` = 0 ; aucune alerte | `inventoryRemaining` additionne aussi l’ajustement annulé. De plus, `readAlerts` ne regardait que les inventaires d’espèce (`lot_id IS NULL`). Aucun moyen n’existait pour annuler un constat. |
| **D** Fin 10/12 → 09/12 et 70 → 72 | Clôture acceptée, ajustement +2 daté du 09/12 dans un lot entré le 10/12 ; export refusé : « date d’un mouvement » | `integrate` datait l’ajustement de max(fin réelle, activation), sans tenir compte de l’entrée du lot que le validateur impose. |
| **E** Production portée à 92 (mouvements, liaison, solde concordants) | Fichier accepté par `stockFromPortable` et par la lecture complète | `StockWave` ne transmettait que les identifiants des clôtures. Le validateur comparait la liaison aux mouvements, jamais au bilan figé. |
| **F** Vente de 10, archivage, vente annulée | Lot à 10 poussins, toujours archivé | Seule l’intégration d’une production réactivait un lot. `correct` et les inventaires ignoraient l’archivage. |
| **G** Mortalité de stock le 11/12, réouverture, nouvelle clôture au 12/12 | Clôture acceptée | Le contrôle n’existait que pour `correctEnd`. Le chemin `close` et les nouveaux mouvements après une fin corrigée n’étaient pas vérifiés. |
| **H** Exportabilité | Les états B, C1 et D étaient validés à l’écriture puis inexportables | Le contrôle de croissance (`estimateBackupBytes`) mesure la taille sans appliquer les règles de `serializeBackup`. |

Sur l’émulateur, avec l’APK M5 et des saisies faites par l’interface, l’export d’un historique contenant un ajustement remplacé est refusé (« Stock incohérent : ajustements supérieurs à l’écart constaté. », première capture de la planche claire).

Les 11 nouveaux tests M5R échouent tous sur le code `45fb507` et passent sur M5R. Pour le vérifier, ils ont été exécutés contre une copie de travail de `45fb507`.

## Décisions d’architecture

1. **Un seul validateur, partagé.** `validateStock` est la règle de référence de l’export, de la restauration et de chaque écriture. Il accepte un stock partiel : chaque lot présent l’est avec tous ses mouvements, et seuls les inventaires touchés voient leurs ajustements additionnés.
2. **Contrôle ciblé de chaque écriture (H).** Chaque écriture note les lots, inventaires et vagues qu’elle touche. Avant la validation de la transaction, `verify` relit ces éléments avec ce dont dépendent leurs règles : lot de production ↔ vague, lots portant les ajustements d’un inventaire touché, clôtures de la vague, liaisons et signalements. Le validateur de l’export leur est ensuite appliqué. Une incohérence annule toute la transaction. Les changements de clôture (clôture, réouverture, correction de la fin réelle) passent par le même contrôle. Le contrôle de taille de sauvegarde est inchangé et reste appliqué. L’export et la restauration gardent la validation complète.
3. **Entrées fondatrices (B).** Une ouverture, un achat ou un don ne se remplace que par une chaîne : correction motivée, puis remplacement enregistré juste après, dans la même opération (numéros d’ordre consécutifs). Un lot n’a qu’une entrée fondatrice active ; une seconde ouverture indépendante est refusée, même dans un fichier. L’ouverture d’origine reste dans l’historique. Le remplacement d’une ouverture garde le jour d’activation.
4. **Ajustements actifs et annulation d’un constat (C).** Un ajustement annulé ne compte plus. L’écart restant d’un inventaire est l’écart constaté moins ses ajustements actifs, pour les inventaires par lot comme par espèce. Tout écart restant est signalé. Un remplacement d’ajustement garde la date de l’inventaire et ne peut pas dépasser l’écart constaté. Un constat erroné est **annulé explicitement** : son motif est obligatoire, l’annulation est enregistrée dans une table séparée (le constat reste figé), et ses ajustements actifs sont compensés par des corrections dans la même transaction. Un constat annulé ne peut plus avoir d’ajustement actif.
5. **Date de régularisation de la production (D).** Un ajustement de production est daté de la fin réelle corrigée, sauf si elle précède l’activation du suivi ou l’entrée du lot. Il prend alors la plus tardive des trois. Le mouvement d’origine garde sa date et son contenu, et la clôture garde sa fin réelle biologique. Quand les deux dates diffèrent, le motif de l’ajustement le dit : « Bilan corrigé : 70 → 72 poussins vivants (fin réelle du 09/12/2026, régularisé au 10/12/2026, entrée du lot) ». Aucun ajustement n’est antérieur au lot et le contrôle des soldes de fin de journée s’applique toujours.
6. **Concordance avec la production source (E).** Les vagues transmises au validateur portent leurs clôtures dans l’ordre, avec le bilan figé et la fin réelle. Le validateur vérifie :
   - chaque mouvement de production reprend exactement le nombre de vivants figé par sa clôture (cumul), sans revenir à une clôture antérieure ;
   - une liaison intégrée ou en attente suit la **dernière** clôture de la vague : intégrée si son bilan est connu (quantité égale), en attente s’il est inconnu ;
   - une décision ne porte que sur une clôture antérieure à l’activation ;
   - une liaison historique ou d’ouverture n’a ni clôture ni quantité ;
   - toute vague clôturée a une liaison ;
   - aucun mouvement de production n’est corrigé à la main.

   Une liaison en attente n’adopte jamais une quantité reconstruite.
7. **Réactivation (F).** Toute écriture qui rend de nouveau positif un lot archivé le réactive dans la même transaction : correction, remplacement, ajustement d’inventaire, annulation d’un constat ou production. L’écran l’annonce : « Le lot « … » contient de nouveau des poussins : il a été réactivé. » Un lot archivé doit être vide ; le validateur le vérifie. Une correction rétroactive qui laisse le lot vide aujourd’hui ne le réactive pas.
8. **Chronologie après clôture (G).** Dans un lot de production, aucun mouvement actif hors production ne précède la fin réelle de la dernière clôture ; le même jour est admis. La règle s’applique à la correction de la fin réelle, à toute nouvelle clôture, aux sorties, aux mortalités, aux inventaires, aux répartitions et aux dates de remplacement. Aucun décès n’est déplacé automatiquement. La règle existante sur la mortalité d’incubation est conservée : elle est refusée à partir du premier décès du stock.
9. **Modèle et migration (I).** Ce qui justifie le schéma 8 et le modèle 7 :
   - deux informations nouvelles et durables : l’annulation d’un constat et le signalement d’une écriture héritée ;
   - leur triggers : annulation non modifiable, signalement seulement « vérifié », aucune suppression hors restauration.

   Le format compact et la limite de 4 Mio sont conservés. Sur l’historique de 1 009 vagues, l’export grossit de 1 122 octets.

## I. Compatibilité avec les installations M5

Une fonction pure, `adoptLegacyStock`, reprend un historique M5. Elle sert à trois endroits :
- la migration SQLite 8, dans la même transaction que son DDL ;
- la lecture d’une sauvegarde au modèle 6 ;
- la lecture d’un point de récupération en version 5.

Elle est idempotente : identifiants déterministes, signalements déjà présents conservés. Elle ne réécrit rien d’autre :

| Situation héritée | Traitement |
| --- | --- |
| Ouverture ou entrée remplacée (B), ajustement remplacé dans l’écart (C1) | Valides selon les règles M5R : aucun signalement |
| Ajustement annulé (C2) | L’écart redevient « à traiter » et apparaît dans les rapprochements |
| Ajustement de production daté avant l’entrée du lot (D) | Signalement `production_before_origin` ; mouvement inchangé |
| Mouvement antérieur à la fin réelle (G) | Signalement `movement_before_end`, avec la fin réelle dans le détail |
| Lot archivé contenant des poussins (F) | Lot réactivé (même règle que les nouvelles écritures), signalement `archived_with_stock` qui conserve la date d’archivage |
| Ajustements dépassant l’écart constaté | Signalement `inventory_excess` |
| Ajustement d’inventaire actif daté autrement que son inventaire (section J) | Signalement `adjustment_date` ; régularisation depuis l’inventaire |

- **Signalements et validation.** Les signalements figurent dans les rapprochements de l’onglet Stock et sur l’accueil. Le validateur accepte l’écart signalé, et seulement celui-là, pour le mouvement ou l’inventaire désigné. La validation n’est pas assouplie globalement.
- **Décision du propriétaire.** Il corrige l’écriture depuis le lot, ou la marque comme vérifiée. Le signalement reste alors dans l’historique, avec sa date de vérification.
- **Nouvelles écritures.** Elles restent strictes. Par exemple, une vague signalée G ne peut pas être reclôturée à la même fin tant que le décès n’est pas corrigé ou la fin réelle avancée.

Mouvements, identifiants, dates, motifs et bilans de clôture restent intacts, ce que vérifient les tests octet par octet.

## Correctifs et tests

Les tests M5R sont dans `tests/stockReview.test.cjs`, avec les outils partagés de `tests/stockFixture.cjs`. Chaque écriture testée est suivie d’un aller-retour complet : lecture, `serializeBackup`, `deserializeBackup`, restauration réelle dans une autre base SQLite, réexport, puis comparaison des données métier.

| Constat | Correctif (fichiers) | Test |
| --- | --- | --- |
| B | Chaîne correction → remplacement (`stock.ts`), date de l’ouverture figée (`sqlite/stock.ts`) | M5R-B : correction positive, négative, annulation, corrections successives, refus du négatif, aller-retour, refus d’une seconde ouverture et d’un remplacement non précédé de sa correction |
| C1 | Ajustements actifs (`activeAdjustments`), plafond à l’écart et date figée dans `correct` | M5R-C1 : scénario de la revue, écart restant signalé, dépassement refusé, régularisation, fichier altéré refusé |
| C2 | `inventoryRemaining`, alertes sur tous les inventaires (`OPEN_INVENTORIES`), `voidInventory`, table `stock_inventory_voids`, écran « Régulariser un inventaire » | M5R-C2 : annulation par lot, répartition sur deux lots dont une part annulée, constat annulé intact, annulations successives, refus du négatif, triggers, fichier altéré refusé |
| D | Date de régularisation dans `integrate` | M5R-D : scénario de la revue, corrections positive, négative et nulle, fin avancée puis repoussée |
| E | `StockClosure`, concordance cumulée, liaison sur le dernier bilan, toute clôture liée | M5R-E : six fichiers cohérents entre eux mais contraires à la production, réouverture légitime, quantité inconnue restée en attente |
| F | `reactivate` dans `write`, validateur « lot archivé vide », message dans les écrans | M5R-F : scénario de la revue, inventaire, remplacement, correction rétroactive, fichier altéré refusé |
| G | Contrôle `close` et `correctEnd` dans `onHatchChange`, `checkLotDay` pour chaque mouvement | M5R-G : scénario de la revue, même jour admis, sortie, inventaire, répartition et remplacement refusés avant la fin, mortalité d’incubation |
| H | `verify` dans chaque transaction du stock et des clôtures ; espèce d’une vague liée figée | M5R-H : onze écritures enchaînées, chacune suivie d’un aller-retour ; incohérence préexistante qui annule toute la transaction |
| I | Migration 8 (`stockLegacy.ts`), modèle 6 → 7 (`upgradePortableStock6`), point de récupération 5 → 6 | M5R-I (2 tests) : base M5 réelle (schéma 7) contenant chaque écriture héritée, migration sans réécriture, export, vérification, règles strictes, régularisation, reprise idempotente ; fichier modèle 6 et point de récupération version 5 repris à l’identique |

**Adaptations mécaniques des tests existants**, sans affaiblir aucune assertion :
- liste des tables (deux tables de plus) ;
- modèle exporté 6 → 7 (3 assertions) ;
- version du point de récupération 5 → 6 (3 assertions) ;
- dans le test de migration M5, suppression aussi des deux tables M5R pour revenir au schéma 6 ;
- une assertion `/postérieure/` conservée avec son message d’origine pour la correction de la fin réelle.

## Mesures comparatives

**Node, même machine, historique fictif** : 1 009 vagues, 1 056 lots, 10 050 mouvements, 100 inventaires. Code `45fb507` comparé à M5R, plusieurs passages.

| Mesure | M5 | M5R |
| --- | --- | --- |
| Sortie (transaction, contrôles, taille de sauvegarde) | 75–96 ms | 76–92 ms (contrôle ciblé compris) |
| Correction avec remplacement | 79 ms | 76–81 ms |
| Inventaire d’un lot | 77 ms | 75–76 ms |
| Annulation d’un constat | — | 75–76 ms |
| Export complet (relecture et `serializeBackup`, modèle courant) | 200 ms | 207–228 ms |
| Lecture d’une sauvegarde M5 de 2,4 Mo (modèle 6) | 163 ms | 213–235 ms (reprise de l’historique comprise, une fois) |
| Restauration complète | 901 ms | 953–1 008 ms |
| Relecture complète | 33 ms | 31–37 ms |

Une boucle quadratique sur les inventaires a été retirée avant ces mesures.

**Émulateur.** La machine hôte était très chargée pendant cette recette (charge moyenne 5 à 12, contre une machine au repos pour M5). Les durées absolues sont donc plus longues que dans le rapport M5. Les comparaisons ont été refaites **dans la même session, sur la même base et avec le même fichier**, en réinstallant l’APK M5 :

| Mesure (1 009 vagues, 10 058 mouvements) | M5, même session | M5R |
| --- | --- | --- |
| Sortie | 641–748 ms | 649–754 ms |
| Correction (annulation de vente) | — | 659 ms |
| Annulation d’un constat d’inventaire | — | 722–759 ms |
| Vérification d’un signalement (contrôle de taille seul) | — | 496 ms |
| Restauration de la sauvegarde M5 de 2,4 Mo : début de la transaction / accueil relu | +3,1 s / +49,8 s | +3,0 s / +40,8 s |
| Restauration de l’export M5R (modèle 7) | — | +3,6 s / +48,9 s |
| Démarrage à froid après redémarrage (`TotalTime`) | — | 868–1 457 ms |
| Premier lancement après mise à jour depuis M5 (migration 8 comprise) | — | 884–4 450 ms (le premier inclut la préparation du code après installation) |

Conclusion : le contrôle ciblé n’ajoute pas de coût mesurable aux écritures ni aux restaurations. Le coût d’une écriture à 10 000 mouvements reste dominé par le contrôle de taille de sauvegarde, inchangé depuis M5. Il n’y a eu aucune `TransactionTooLargeException` ni aucune erreur fatale de toute la recette. PSS après une restauration complète : 204 Mo.

**Taille.** Le même historique exporté par M5R pèse 2 402 796 octets contre 2 401 674 en M5 (+1 122 octets). Avec les signalements et l’inventaire annulé, l’export pèse 2 404 160 octets. La limite de 4 Mio est inchangée.

## Recette Android

APK final `7e7f434`, émulateur, données fictives uniquement.

| Vérification | Résultat |
| --- | --- |
| Écritures héritées créées avec l’APK M5 | Par l’interface : vente annulée d’un lot archivé (F), ajustement d’inventaire remplacé (C1). Par sqlite3 sur l’émulateur, à l’identique des lignes que M5 écrit : fin réelle repoussée après une mortalité de stock (G). Export M5 refusé, comme dans la revue. |
| Mise à jour signée M5 (vc21) → M5R (vc22), même certificat | ✅ trois fois (la base M5 est remise en place à chaque fois). Schéma 8, 10 058 mouvements conservés, 2 signalements, lot archivé réactivé ; accueil : « 3 rapprochements à faire » |
| Export après la mise à jour | ✅ « Sauvegarde enregistrée et vérifiée » (2 404 160 octets, modèle 7, relu en Node) ; réimport : « Sauvegarde identique » |
| Annulation du constat d’inventaire (C2) | ✅ dialogue de confirmation, constat conservé et marqué annulé, ajustement compensé, alerte levée |
| Vérification d’un signalement hérité | ✅ « Marquer comme vérifiée » : le signalement quitte les rapprochements et reste dans l’historique |
| Réactivation (F) | ✅ vente de 3, archivage, vente annulée : dialogue « Lot réactivé » |
| Chronologie (G) | ✅ vague rouverte : clôture au 18/12 refusée avec l’explication, aucune clôture écrite ; clôture au 04/11 acceptée, liaison mise à jour sans mouvement |
| Restauration d’une sauvegarde M5 (modèle 6) de 1 009 vagues | ✅ reprise et validation complètes, point de récupération version 6 ; export du point de récupération vérifié (modèle 7, relu en Node) |
| Restauration de l’export M5R par-dessus | ✅ 10 058 mouvements et 2 signalements restaurés |
| Mode avion | ✅ toute la recette s’est déroulée en mode avion |
| Trois passages en arrière-plan, arrêt forcé, redémarrage de l’appareil | ✅ données intactes, rapprochements identiques |
| Thèmes clair et sombre | ✅ planches ci-dessous |

![Recette M5R, thème clair : export refusé par M5, rapprochements, réactivation, clôture refusée](m5r-recette-clair.png)

![Recette M5R, thème sombre : rapprochements, régularisation d’un inventaire, écriture héritée](m5r-recette-sombre.png)

## J. Complément : ajustement daté autrement que son inventaire (revue de `62e2af0`)

La revue indépendante de `62e2af0` confirme les sept corrections précédentes et signale un dernier cas hérité de M5 :
1. stock initial de 10 poussins au 01/12 ;
2. inventaire de 8 au 10/12, ajustement −2 ;
3. correction de l’ajustement avec la même quantité, mais datée du 12/12 (M5 l’autorisait) ;
4. migration vers M5R.

**Reproduction.** Le code M5 (`45fb507`) a écrit la base, puis le code `62e2af0` l’a ouverte, sur de vrais fichiers SQLite. Résultat identique à la revue :
- solde au 10/12 : 10 ;
- `inventoryRemaining` : 0 ;
- aucune alerte ;
- export modèle 7 accepté.

Sur l’émulateur, le même scénario a été saisi par l’interface de l’APK M5 (inventaire du 14/12, ajustement redaté au 16/12), puis mis à jour en versionCode 22. Après la migration 8, la base n’avait aucun signalement pour cet ajustement.

**Cause.** M5 laissait choisir la date du remplacement d’un ajustement. M5R n’accepte plus qu’un remplacement à la date de l’ajustement corrigé. Or l’ajustement hérité du 12/12 est lui-même mal daté, et cette règle conservait cette date. `validateStock` ne comparait jamais la date d’un ajustement à celle de son inventaire. `inventoryRemaining` additionne les ajustements actifs sans tenir compte de leur date. L’écart paraissait donc traité alors que le solde du jour compté ne reflétait pas le comptage.

**Règle.** Un ajustement d’inventaire **actif** est daté du jour de son inventaire (`countedOn`).
- Le validateur partagé l’exige à l’export, à la restauration et à chaque écriture (contrôle ciblé).
- Seule exception : un ajustement hérité désigné par un signalement `adjustment_date`. Le signalement nomme l’ajustement, son lot et son inventaire, et son détail est le jour de l’inventaire.
- Le remplacement d’un ajustement est daté du jour de l’inventaire, et non plus de l’ajustement corrigé. Pour un ajustement conforme, les deux dates sont les mêmes.
- Un ajustement annulé n’est pas contrôlé : il ne compte plus.

**Reprise non destructive.**
- **Base SQLite, schéma 9.** La contrainte `CHECK` de `stock_notices` est élargie au nouveau type. SQLite ne sait pas modifier une contrainte : la table est reconstruite à l’identique, lignes et triggers compris.
  - La reprise `adoptLegacyStock` s’exécute à la version 9, dans la transaction de la migration. Elle est idempotente.
  - Une base M5 (schéma 7) et une base déjà migrée en 8 par le versionCode 22 reçoivent donc les mêmes signalements.
  - Les mouvements, leurs identifiants, dates et motifs restent intacts (vérifié ligne par ligne).
- **Sauvegardes, modèle 8.** Même colonnes que le modèle 7. Un fichier modèle 7 (versionCode 22) est relu strictement, colonnes et soldes compris, puis repris comme une base, avant la validation complète.
  - Un fichier modèle 8 portant la même contradiction sans signalement est refusé.
  - Le versionCode 22 refusera un fichier modèle 8 comme « version incompatible », au lieu d’un message d’incohérence obscur.
- **Points de récupération, version 7.** Les points version 6 (versionCode 22) sont repris à la lecture, comme les points version 5 de M5.

**Régularisation historisée.** Depuis l’alerte « À vérifier », l’écran « Régulariser un inventaire » montre l’ajustement concerné et sa date, puis propose deux voies :
- **« Dater du … »**, après confirmation. Une correction annule l’ajustement hérité à sa date, et le même ajustement est enregistré au jour de l’inventaire.
- **Annuler le constat**, avec un motif. C’est la voie à suivre si le comptage a en réalité eu lieu à l’autre date ; un nouvel inventaire peut ensuite être enregistré au bon jour.

Dans les deux cas, le signalement reste dans l’historique, marqué vérifié à la date de la régularisation. Il ne peut pas être marqué « vérifié » tel quel : l’écart du jour compté n’est pas traité.

L’écran de correction d’un mouvement :
- remplace toujours un ajustement au jour de l’inventaire ;
- affiche un avertissement quand l’ajustement hérité porte une autre date.

Si la date juste rendrait le lot négatif, la régularisation est refusée sans rien écrire, avec le jour et le solde concernés. Exemple : une vente que seul l’ajustement mal daté rendait possible. Il faut alors corriger d’abord le mouvement en cause.

Effet lié, dans le même mécanisme : un signalement `inventory_excess` est aussi marqué vérifié quand son constat est annulé. Jusqu’ici, l’alerte restait affichée sans action possible après l’annulation.

**Tests** (`tests/stockReview.test.cjs`, 3 tests M5R-J) :

| Test | Contenu |
| --- | --- |
| Migration et régularisation | Bases aux schémas 7 (M5) et 8 (versionCode 22) : migration 9 sans réécriture, solde et écart constatés, signalement exact, alerte, aller-retour complet (modèle 8). Puis « vérifiée » refusé, remplacement daté autrement refusé sans écriture, régularisation (solde du 10/12 à 8, signalement vérifié, plus d’alerte), aller-retour et reprise idempotente |
| Autres régularisations | Annulation du constat puis nouvel inventaire au bon jour ; ajustement +2 redaté avant une vente de 11 : redatage et annulation refusés (« négatif le 09/12/2026 ») sans écriture, puis vente corrigée et redatage accepté ; allers-retours |
| Nouvelles contradictions et anciens fichiers | Remplacement redaté refusé dans les deux sens ; inventaire par espèce daté du jour compté ; fichier modèle 8 redaté refusé ; même fichier en modèle 7 accepté avec signalement, restauré réellement, réexporté à l’identique ; modèle 7 conforme relu à l’identique ; point version 6 repris et exportable ; point version 7 non signalé refusé ; validateur : signalement exigé et cohérent (inventaire), reprise idempotente |

Les trois tests échouent sur `62e2af0` pour la raison du constat : pas d’ajustement repéré, pas de signalement, contradiction acceptée. Ils passent sur `8cb45b9`. Les tests existants n’ont reçu que des adaptations de numéros de version : modèle 7 → 8 (4 assertions), point 6 → 7 (3), schéma 8 → 9 (1).

**Mesures (Node, même historique de 10 050 mouvements, `62e2af0` contre `8cb45b9`, même session)** :

| Mesure | versionCode 22 | versionCode 23 |
| --- | --- | --- |
| Sortie | 75–87 ms | 75–89 ms |
| Correction avec remplacement | 78–79 ms | 75–80 ms |
| Inventaire d’un lot | 78 ms | 74–78 ms |
| Export complet | 202–209 ms | 202–210 ms |
| Lecture d’une sauvegarde M5 de 2,4 Mo | 222 ms | 213 ms |
| Restauration complète | 1 032 ms | 978 ms |

La nouvelle règle est un passage unique sur les mouvements : pas de coût mesurable. La taille des exports est inchangée hors signalements (142 octets pour un signalement `adjustment_date`).

**Recette Android (APK `8cb45b9`, émulateur, mode avion, données fictives).**

| Vérification | Résultat |
| --- | --- |
| Scénario de la revue avec l’APK M5 (vc21), par l’interface | ✅ inventaire du 14/12 (12 → 10), ajustement corrigé avec la date du 16/12, accepté par M5 |
| Mise à jour M5 → versionCode 22 | ✅ schéma 8, aucun signalement pour cet ajustement (constat de la revue reproduit) |
| Mise à jour signée versionCode 22 → 23, même certificat | ✅ schéma 9, 10 061 mouvements inchangés, signalement `adjustment_date` (lot, mouvement, inventaire, 14/12), alerte « À vérifier » |
| Export de l’état signalé | ✅ copie de la base relue par le code `8cb45b9` : export valide (2 404 624 octets) |
| « Dater du 14/12/2026 » | ✅ dialogue de confirmation, correction + remplacement au 14/12, signalement vérifié, alerte levée ; écriture 616 ms |
| Export dans l’application, puis réimport | ✅ « Sauvegarde enregistrée et vérifiée » (modèle 8, 2 405 178 octets, relu en Node) ; « Sauvegarde identique » |
| Export du point de récupération (version 5, hérité de M5) | ✅ « Sauvegarde enregistrée et vérifiée » |
| Annulation du constat (autre voie, sur une copie de l’état signalé) | ✅ ajustement compensé, signalement vérifié |
| Arrière-plan ×3, arrêt forcé, relance | ✅ données intactes, `integrity_check` OK sur une copie, 0 erreur fatale, 0 `TransactionTooLargeException` |
| Thèmes clair et sombre | ✅ planches ci-dessous |

![Section J, thème clair : alerte, régularisation de l’inventaire, confirmation du redatage](m5r-j-clair.png)

![Section J, thème sombre : alerte et régularisation de l’inventaire](m5r-j-sombre.png)

Non couvert sur l’appareil : un point de récupération version 6. Le seul point présent datait de M5 (version 5). Le cas version 6 est couvert par le test M5R-J.

## Limites résiduelles

- **Pas de téléphone physique.** La recette a eu lieu sur un émulateur chargé. Durées à revérifier sur téléphone : écritures (≈ 0,5 à 0,75 s à 10 000 mouvements sur l’émulateur), restauration complète et démarrage à froid.
- **Contrôle de taille de sauvegarde.** Il reste la part dominante de chaque écriture sur un gros historique (relecture et sérialisation complètes). Le rendre incrémental est possible, mais ce serait un changement distinct de M5R.
- **Portée du contrôle ciblé.** Il vérifie ce qu’une écriture touche. Une incohérence introduite hors de l’application dans un autre lot ne bloque pas l’écriture, mais l’export la refuse (test M5R-H).
- **Signalements G.** Tant qu’un décès signalé précède la fin réelle, la vague ne peut pas être reclôturée à une fin plus tardive : le propriétaire doit d’abord corriger ce décès ou la fin réelle. C’est voulu (règles strictes pour les nouvelles écritures).
- **Ajustement de production régularisé à l’entrée du lot.** Le solde historique du lot entre la fin réelle corrigée et l’entrée du lot n’est pas rétro-calculé. Le motif de l’ajustement indique les deux dates.
- **Bornes des dates dans les formulaires.** Le sélecteur de date d’une sortie ne connaît pas la fin réelle de la vague : une date antérieure est refusée à l’enregistrement, avec l’explication.
- **Ajustement redaté vers une date où le lot n’existe pas encore.** Si un inventaire par espèce a été réparti par M5 sur un lot entré après le jour compté, l’ajustement ne peut pas être redaté. Il faut annuler le constat puis recompter. Ce cas n’a pas été rencontré ; il est expliqué à l’enregistrement.
- **Journal.** Il repart encore des mouvements les plus récents après une relecture des données. Ce point non bloquant n’a pas été modifié.

# Eier M5 · Gestion du stock de poussins

- Branche `feat/m5-stock-management`, PR en brouillon vers `main`, non fusionnée.
- Point de départ : `main` à jour après la fusion par squash de M4UX + M4UXR (PR #7, `a42576c`), fusion autorisée explicitement par le propriétaire.
- Version visible **1.4.3**, `versionCode` Android **21**, même certificat de signature.
- Schéma SQLite **6 → 7** ; modèle de sauvegarde **5 → 6** (les modèles 1 à 5 restent lisibles).
- M6 n’est pas commencé. Aucun prix, aucune facture, aucun client, aucun serveur.

## Résumé

- **Stock séparé de la production.** Un journal de mouvements immuable (entrées, sorties, mortalité, inventaires, corrections) donne le stock par espèce et par lot. La production des vagues reste celle de leurs bilans de clôture et n’est jamais recalculée à partir du stock.
- **Entrée automatique à la clôture**, dans la même transaction SQLite que la clôture, une seule fois par vague ; réouverture et nouvelle clôture n’enregistrent que l’écart (70 → 68 : −2).
- **Migration sans stock fictif** : après la mise à jour, le stock est « non initialisé » ; le propriétaire déclare ses poussins présents ou confirme zéro.
- **Sauvegarde modèle 6** dans la limite de 4 Mio inchangée : 1 009 vagues et 10 050 mouvements tiennent en 2,4 Mo.
- **Écrans** : onglet Stock, lots, détail d’un lot, journal, entrée, sortie, mortalité, inventaire, initialisation, partie Stock des statistiques ; listes virtualisées ou bornées.
- **111 tests** passent (94 + 17). Recette Android sur émulateur avec l’APK final, scénario de référence refait de bout en bout. Deux défauts trouvés en recette ont été corrigés avant l’APK final (restauration par-dessus des corrections ; listes de lots non bornées dans les formulaires), plus un défaut de couleur en thème sombre.

### APK

| | |
| --- | --- |
| Fichier | `dist/Eier-1.4.3-M5-463bc88.apk` (non versionné) |
| Construit depuis | `463bc88` |
| Version | 1.4.3, `versionCode` 21 |
| Certificat (SHA-256) | `ee021c8961e1116d71b0f20fecdce8dcb382ab8ba3cb28636ea447a4d9c6e55f` (inchangé depuis M0R) |
| SHA-256 de l’APK | `cec01ec2752e2322476d5bb33c75bf735e7b30448efe7161e30b837db370d00e` |
| Taille | 111 727 489 octets |
| Diagnostics | aucune classe `EierState` ; erreurs simulées de recette inactives (variable non définie au build) |


## Architecture

### Points d’intégration retenus

| Point existant | Rôle dans M5 |
| --- | --- |
| `ClosureSnapshot.alive` (bilan figé M3R, calculé par `hatchSummary`) | Seule source de la quantité produite. C’est déjà la valeur des statistiques M4 (`productionResults`). Aucune formule concurrente. |
| `hatching.change` (une transaction `BEGIN IMMEDIATE`) | Clôture, réouverture et correction de la fin réelle. Le rapprochement du stock s’exécute **dans cette même transaction**, juste après l’écriture du cycle : une clôture refusée par le stock n’est pas enregistrée. |
| Règle M3R « décès postérieurs à la fin réelle refusés dans l’incubation » | Frontière nette : avant la fin réelle, un décès appartient à la vague (il réduit les vivants intégrés) ; après, il appartient au stock. |
| `writeWaves` (suppression d’une vague → cascade SQLite) | Bloqué pour une vague liée à un lot (contrôle métier + clé étrangère `RESTRICT`). |
| `revision` / `dataChanged` (M4UXR) | Toute écriture de stock relit l’Accueil, les vagues et les statistiques ; les écrans Stock ne présentent que des données lues pour la révision et le jour courants. |
| Sauvegarde portable et point de récupération SQLite | Le stock est inclus dans le modèle 6 et dans le point de récupération (journal version 5). |

### Modèle de données (SQLite 7)

```mermaid
erDiagram
  incubation_waves ||--o{ wave_closures : "clôtures (M3/M3R)"
  incubation_waves ||--o| stock_production_links : "liaison (1 par vague)"
  incubation_waves ||--o| stock_lots : "lot de production (unique)"
  stock_lots ||--o{ stock_movements : "journal"
  stock_lots ||--o{ stock_inventories : "inventaire d’un lot"
  stock_inventories ||--o{ stock_movements : "ajustements"
  stock_movements ||--o| stock_movements : "corrige"
  wave_closures ||--o{ stock_movements : "bilan intégré"
  stock_lots {
    text id PK
    text species_id
    text origin "incubation | purchase | donation | opening | other"
    text wave_id FK "RESTRICT ; unique si origin = incubation"
    text origin_date "date de la première entrée"
    text hatch_date "facultative"
    text label
    text note
    text created_at
    text archived_at
  }
  stock_movements {
    text id PK
    int seq UK "ordre d’enregistrement global"
    text lot_id FK "RESTRICT"
    text type
    int direction "1 ou -1, imposé par le type"
    int quantity "entier 1..1 000 000"
    text effective_date
    text recorded_at
    text note "obligatoire selon le type"
    text wave_id FK
    text closure_id FK "production uniquement"
    text corrects_id FK "UNIQUE"
    text inventory_id FK
  }
  stock_production_links {
    text wave_id PK
    text lot_id FK
    text state "integrated | pending | opening | historical | decision"
    text closure_id "dernier bilan pris en compte"
    int quantity "total intégré"
    text updated_at
  }
  stock_inventories {
    text id PK
    text species_id
    text lot_id "NULL = toute l’espèce"
    text counted_on
    text recorded_at
    int theoretical
    int observed
    text note "obligatoire si écart"
  }
```

`app_metadata` reçoit `stock_activated_at`, `stock_activation_day` (date d’activation du suivi) et `stock_replacing` (drapeau interne de la restauration).

**Garanties SQLite.**
- Clés étrangères `RESTRICT` partout où une suppression détruirait le journal ; la liaison est supprimée en cascade avec une vague, seulement si aucun lot n’en dépend.
- Contraintes `CHECK` : type connu, sens cohérent avec le type, quantité entière bornée, date `AAAA-MM-JJ`, motif obligatoire (autres entrées et sorties, ajustements, corrections), bilan de clôture présent si et seulement si le mouvement est une production, inventaire présent si et seulement si c’est un ajustement.
- Index unique partiel : une seule production par vague (`stock_lot_production`). `corrects_id` est unique : un mouvement n’est corrigé qu’une fois.
- Triggers : `UPDATE` interdit sur les mouvements et les inventaires ; `DELETE` interdit sur les mouvements, les inventaires et les lots, sauf pendant le remplacement intégral d’une restauration (dans sa transaction).
- Index : `(lot_id, effective_date, seq)` pour les soldes et l’historique d’un lot, `(effective_date, seq)` pour le journal paginé, `inventory_id` partiel.

**Soldes.** Aucun cache : chaque solde est une somme indexée du journal (`SUM(direction * quantity)` groupée par lot). Mesuré à 10 050 mouvements : vue d’ensemble du stock en 15 ms et flux d’une année en 7 ms sur Node, sans N+1. Un cache aurait ajouté une seconde vérité à tenir cohérente ; il n’était pas nécessaire.

**Couches.**
- [`src/lib/stock.ts`](../../src/lib/stock.ts) : règles pures (types, contrôles, soldes de fin de journée, plan de rapprochement, validation complète d’un stock, format portable).
- [`src/lib/sqlite/stock.ts`](../../src/lib/sqlite/stock.ts) : dépôt transactionnel (saisies, corrections, inventaires, initialisation, rapprochement appelé par `hatching.change`, remplacement).
- [`src/lib/stockService.ts`](../../src/lib/stockService.ts) : accès depuis l’interface par la file SQLite commune.

**Extension financière future.** Les mouvements portent un identifiant stable et un type ; une future table de prix ou de facturation pourra les référencer (`movement_id`) sans dupliquer le journal. Rien de financier n’est ajouté dans M5.

## Règles métier

### Types de mouvements

| Entrées (sens +1) | Sorties (sens −1) | Sens fixé par l’écriture |
| --- | --- | --- |
| Inventaire initial (`opening`) | Vente (`sale`), quantité seulement | Ajustement de production (`production_adjust`) |
| Production d’incubation (`production`) | Don (`donation_out`) | Correction d’un mouvement (`correction`), motif obligatoire |
| Achat (`purchase`) | Mortalité après incubation (`mortality`) | |
| Don reçu (`donation_in`) | Transfert vers l’extérieur (`transfer_out`) | |
| Autre entrée (`other_in`), motif obligatoire | Autre sortie (`other_out`), motif obligatoire | |
| Ajustement d’inventaire + (`adjust_in`), motif | Ajustement d’inventaire − (`adjust_out`), motif | |

### Journal

- Le journal est la seule source de vérité quantitative ; un mouvement validé n’est jamais modifié ni supprimé.
- **Date effective et date d’enregistrement** sont distinctes : une saisie tardive garde la date réelle.
- **Ordre déterministe** : date effective, puis numéro d’ordre d’enregistrement (`seq`) pour une même journée. Aucune heure n’est inventée.
- **Jamais de stock négatif** : avant toute écriture, le solde de **fin de journée** du lot concerné est recalculé pour chaque jour concerné. Une sortie rétroactive qui rendrait négatif un jour ultérieur est refusée, avec la date et le solde en cause. Une vente saisie avant l’achat du même jour reste acceptée : leur ordre réel est inconnu.
- **Corrections** : une écriture inverse motivée annule le mouvement ; la valeur juste peut être enregistrée dans la même opération atomique. Les deux écritures sont contrôlées ensemble. La production ne se corrige pas ici : elle se corrige depuis la vague.
- Toutes ces règles sont appliquées dans la couche métier (dépôt) et revérifiées à la restauration, pas seulement dans les formulaires.

### Lots

- Un lot a une espèce, une origine, une date d’origine (sa première entrée), une date d’éclosion facultative, un libellé et une note facultatifs, et un état actif ou archivé. « Épuisé » se déduit d’un solde nul.
- Deux lots identiques en apparence restent distincts ; une entrée manuelle crée toujours un nouveau lot. Aucune fusion automatique.
- Une sortie se rattache à un lot choisi explicitement. Seul un lot épuisé peut être archivé ; un lot archivé n’accepte plus de sortie tant qu’il n’est pas réactivé.

### Inventaire physique

- La quantité théorique est le solde de fin de journée à la date du comptage. L’écart crée un ajustement motivé daté du comptage ; le solde n’est jamais remplacé.
- Exemple de référence : théorique 45, observé 43 → ajustement −2 avec motif. L’inventaire et l’ajustement restent dans l’historique (inventaires non modifiables).
- Comptage d’une espèce sans répartition connue entre lots : l’écart est enregistré **sans attribution**. Il reste signalé (« écart à répartir ») jusqu’à ce que le propriétaire le répartisse explicitement ; la répartition doit égaler l’écart.

## Initialisation historique

1. Après la migration, le stock est **non initialisé** : aucun lot, aucun mouvement, aucune liaison. L’onglet Stock l’explique ; il n’affiche pas « 0 poussin ».
2. **Initialiser le stock** crée de vrais mouvements d’ouverture (`opening`), datés du jour d’activation, un par lot déclaré (espèce, quantité, date d’éclosion et libellé facultatifs). Un stock initial nul doit être confirmé explicitement.
3. Un lot déclaré peut être rattaché à une vague de même espèce. La vague reçoit une liaison `opening` : rouverte puis clôturée, elle ne crée jamais de seconde entrée.
4. Toutes les autres vagues ayant déjà au moins une clôture reçoivent une liaison `historical` : elles restent hors stock, y compris après une réouverture et une nouvelle clôture. Leur production reste consultable et inchangée.
5. Une vague jamais clôturée à l’activation est éligible : sa première clôture alimentera le stock.

**Clôtures dont la fin réelle précède l’activation.** Par exemple une ancienne incubation clôturée tardivement. Ses poussins ont pu être comptés dans l’inventaire initial : rien n’est intégré automatiquement. La liaison passe à `decision` et l’onglet Stock (et l’Accueil) le signale. Le propriétaire choisit :
- **Intégrer** : une entrée de production est créée, datée du jour d’activation (le stock commence ce jour-là) ;
- **Laisser hors stock** : la liaison devient `historical`.

## Rapprochement production-stock

La liaison `stock_production_links` (une ligne par vague) mémorise le lot, la dernière clôture prise en compte et le **total déjà intégré**.

| Situation à la clôture | Effet sur le stock |
| --- | --- |
| Stock non initialisé | Aucun |
| Liaison `opening` ou `historical` | Aucun |
| Fin réelle antérieure à l’activation (sans liaison) | Liaison `decision`, aucune quantité |
| Vivants connus > 0, première intégration | Lot `incubation` + entrée `production` datée de la fin réelle + liaison `integrated` |
| Vivants connus = 0 | Liaison `integrated` à 0, **aucun lot, aucun mouvement** |
| Vivants inconnus (aucune éclosion observée ni zéro confirmé) | Liaison `pending`, total intégré inchangé, aucune quantité inventée |
| Nouvelle clôture, vivants connus | Ajustement `production_adjust` de l’écart seulement (70 → 68 : −2 ; 68 → 71 : +3). Jamais une nouvelle entrée complète. |
| Nouvelle clôture, vivants devenus inconnus | Mouvements conservés, liaison `pending` |
| Ajustement négatif qui rendrait le lot négatif | **Clôture refusée** avec la date et le solde en cause ; rien n’est écrit. Le propriétaire corrige d’abord ses sorties erronées. |

- Un bilan incomplet n’empêche pas l’intégration si le nombre de vivants est connu (il vient des éclosions comptées) : seule son absence met la liaison en attente.
- **Idempotence.** Une seule production par vague (index unique) ; le rapprochement compare toujours au total intégré, donc le rejouer pour la même clôture n’écrit rien. Une clôture répétée est refusée par M3 ; un redémarrage ne rejoue rien ; une restauration remplace tout le stock par celui du fichier, sans fusion.
- **Réouverture.** Le lot et ses mouvements restent ; la vague et le lot affichent « production en cours de correction ».
- **Correction de la fin réelle.** Les mouvements existants ne sont ni déplacés ni dupliqués ; seule la période statistique de production change (règle M4). Une fin réelle ne peut pas être reportée après le premier mouvement de stock du lot (vente, décès…) : ces mouvements doivent d’abord être corrigés.
- **Espèce.** L’espèce d’une vague n’est pas modifiable dans Eier ; la validation refuse un lot dont l’espèce diffère de sa vague (fichier modifié).
- **Suppression.** Une vague liée à un lot ne peut pas être supprimée (message explicite, vérifié avant toute action sur l’agenda). Une vague sans lot (zéro vivant, historique) reste supprimable ; sa liaison disparaît avec elle.
- **Atomicité.** Clôture, lot, mouvement et liaison sont écrits dans la même transaction : une panne simulée sur l’un d’eux annule les quatre (tests).

## Mortalité avant et après clôture

- **Avant la fin réelle** : décès saisis dans le suivi de la vague (M3). Ils réduisent les vivants du bilan, donc la quantité intégrée (72 éclos − 2 décès = 70 intégrés).
- **Après la clôture** : décès saisis comme mouvement `mortality` du lot. Ils réduisent le stock sans modifier les éclosions ni le bilan historique.
- **Un seul service, un seul événement** : le bouton **Décès après clôture** de la page de la vague ouvre le même formulaire et le même service que l’onglet Stock ; le mouvement porte la vague (`wave_id`) du lot.
- **Aucun double comptage** :
  - M3R refuse déjà, sur une vague rouverte, un décès postérieur à la fin réelle précédente ;
  - M5 refuse en plus un décès d’incubation daté du jour ou après le premier décès déjà enregistré au stock pour ce lot (le cas du jour même de la fin réelle). Si un décès a été saisi au mauvais endroit, il faut d’abord corriger le mouvement de stock (test « M5-10/11/12 »).
- La mortalité après incubation n’est jamais présentée comme un taux.

## Migration et rétrocompatibilité

- **SQLite 6 → 7** : une seule migration, dans la transaction `migrateSchema` existante. Elle n’ajoute que des colonnes à `app_metadata` et quatre tables vides. Aucune ligne existante n’est réécrite ; identifiants, vagues, suivis, clôtures, réglages, rappels, intentions de transfert et liens d’agenda sont intacts.
- **Interruption** : un échec au milieu du DDL (simulé par un objet en conflit) annule toute la migration ; la base reste au schéma 6 avec ses données, puis la migration aboutit à l’ouverture suivante (test « M5-1/2 »).
- Aucun stock fictif n’est créé.
- **Calendrier, notifications, autorisations** : inchangés. Le certificat Android est inchangé.

## Sauvegarde, restauration et capacité

### Étude de la limite de 4 Mio

| Élément | Mesure |
| --- | --- |
| 1 009 vagues M4UXR (modèle 5) | 1 103 091 octets |
| Même historique + stock de 1 056 lots, 10 050 mouvements, 100 inventaires, 200 corrections (modèle 6) | **2 401 674 octets**, dont 1 296 442 pour le stock |
| Même stock écrit en objets JSON (estimation par mouvement) | environ 2,5 Mo pour le stock seul : le fichier aurait dépassé 3,6 Mo |
| Réserve du contrôle de croissance (marge 64 Kio + 8 Kio par vague ouverte, ici ~103) | environ 0,9 Mo |
| Marge restante après la réserve | environ 0,9 Mo, soit **6 000 à 7 000 mouvements supplémentaires** à ce volume |

**Décision.** La limite de 4 Mio est **conservée**. Le stock est écrit en lignes compactes précédées de leurs colonnes (environ 129 octets par mouvement, lots compris), ce qui fait tenir l’objectif de 1 000 vagues et 10 000 mouvements avec une marge mesurée. Relever la limite aurait multiplié la mémoire de l’import (chaîne UTF-16, objets, aperçu, point de récupération) sans nécessité démontrée. Le contrôle de croissance existant s’applique aussi à chaque écriture de stock : un ajout qui empêcherait l’export est refusé, comme pour les vagues.

**Mesures Android (APK final, historique de 1 009 vagues et 10 050 mouvements).**

| Opération | Résultat |
| --- | --- |
| Aperçu de restauration (lecture, validation complète) | environ 1,9 s, PSS 142 Mo |
| Restauration confirmée (point de récupération, remplacement, vérification, rappels) | 7,4 à 7,8 s ; pic PSS 171 à 183 Mo ; aucune erreur |
| Export (lecture, sérialisation, écriture, relecture de vérification) | 1,6 à 1,8 s ; 2 401 674 octets |
| Réexport comparé au fichier source | vagues, stock (10 050 mouvements) et préférences identiques ; seul `createdAt` diffère |
| Réimport du fichier exporté | « Sauvegarde identique », point de récupération conservé |


### Format portable (modèle 6)

Décrit dans [format-sauvegarde.md](../format-sauvegarde.md). `data.stock` vaut `null` (stock non initialisé, ou fichier des modèles 1 à 5) ou contient l’activation, les colonnes attendues et les lignes des lots (avec leur solde), mouvements, liaisons et inventaires.

### Garanties

- Lecture des modèles 1 à 5 (avec `stock: null`), marquages `legacyTiming`, bilans figés et corrections de fin réelle conservés (les tests M3R et M4 existants passent).
- Validation complète avant écriture : colonnes, types, unicité, références, sens, motifs, soldes de fin de journée, quantités intégrées et soldes enregistrés. Un fichier incohérent est refusé en entier.
- Restauration transactionnelle : point de récupération (version 5, stock compris) écrit dans la même transaction, puis stock vidé, vagues, suivis et clôtures remplacés, stock réinséré et relu pour vérification. Une panne simulée pendant l’insertion du stock laisse le stock d’origine intact.
- Anciens points de récupération (versions 1 à 4) toujours lisibles et exportables.
- **Ancienne sauvegarde sans stock** : l’aperçu avertit que le stock actuel (lots et mouvements comptés) sera retiré et remis à l’état non initialisé. Le point de récupération conserve le stock ; l’exporter puis le restaurer le rétablit intégralement (test « M5-23/27 »).
- Pas d’export partiel par période : la sauvegarde reste complète.

## Tests automatisés

`npm test` : **111 tests, 111 réussis** (94 existants + 17 nouveaux dans [tests/stock.test.cjs](../../tests/stock.test.cjs), sur de vrais fichiers SQLite). TypeScript et ESLint (`--max-warnings 0`) sans erreur ; icônes d’espèces inchangées (contrôle de la CI).

**Adaptations des tests existants**, toutes mécaniques et imposées par le nouveau schéma, sans assertion affaiblie :
- liste des tables attendues : quatre tables de stock en plus (1 test) ;
- version du point de récupération : 5 au lieu de 4 (2 tests) ;
- version du modèle exporté : 6 au lieu de 5 (3 tests) ;
- fichiers des modèles 1 à 5 fabriqués à partir d’un export courant : le champ `stock`, inconnu de ces modèles, en est retiré, comme dans un vrai fichier ancien (6 tests) ; objet de test `BackupData` complété par `stock: null` (2 lignes).

| Cas demandé | Test |
| --- | --- |
| 1, 2. Migration depuis M4UXR, interruption, aucun stock automatique | M5-1/2 |
| 3. Initialisation positive, nulle explicite, rattachement | M5-3 |
| 4, 9, 11, 26, 28. Scénario de référence, entrées et sorties, mortalité après clôture, cohérence Stock/Vagues/Statistiques, production historique inchangée | M5-4/9/11/26/28 |
| 5, 6, 20. Vivants inconnus, zéro connu, quantité devenue inconnue | M5-5/6/20 |
| 7, 8. Idempotence (répétition, redémarrage, restauration), vagues identiques distinctes | M5-7/8 |
| 9, 13, 14. Saisies manuelles, refus du négatif, rétroactivité incohérente, ordre déterministe, contraintes SQLite directes | M5-9/13/14 |
| 10, 11, 12. Mortalité avant et après clôture, aucun double comptage | M5-10/11/12 |
| 15. Inventaire, motif obligatoire, écart d’espèce non attribué puis réparti | M5-15 |
| 16. Correction historisée, atomique, triggers anti-modification | M5-16 |
| 17, 18, 19. Réouverture sans perte, corrections −2 et +3, correction incompatible refusée puis acceptée après régularisation | M5-17/18/19 |
| 21. Correction de la fin réelle | M5-21 |
| 22. Suppression d’une vague liée bloquée | M5-22 |
| 23, 27. Ancienne sauvegarde, avertissement, point de récupération conservé et restauré, ancien point v4 lisible | M5-23/27 |
| 24, 25. Export et restauration complets, réexport identique, refus de 10 fichiers altérés | M5-24/25 |
| Clôtures antérieures à l’activation, décision, vague historique rouverte | M5 historique |
| Échecs simulés sur le lot, le mouvement, la liaison ou la clôture ; panne pendant une restauration | M5 échecs simulés |
| Restauration par-dessus un stock contenant des corrections (défaut trouvé en recette) | M5 restauration |

## Mesures de performance

Conditions : émulateur Pixel 4 XL, Android 11, x86_64 ; **APK release** sauf mention « diag » (build de diagnostic `EIER_STATE_DIAG=1`, seul capable de compter l’état sauvegardé). Historique fictif : 1 009 vagues, 1 056 lots, 10 050 mouvements, 100 inventaires, 200 corrections. Les mesures M4UXR sont reprises de son rapport (mêmes conditions, sans stock).

| Mesure | M4UXR (sans stock) | M5 |
| --- | --- | --- |
| Démarrage à froid, `TotalTime` (APK final, 3 essais, machine au repos) | 318–400 ms (diag) ; 376–1 221 ms (final, bruité) | 493–662 ms |
| Premier lancement après mise à jour (migration 6 → 7 comprise) | — | 646 ms |
| Lecture / calcul des actions du jour (1 009 vagues) | 51–78 / 52–96 ms | 52–84 / 68–82 ms |
| Vues montées sur l’Accueil · PSS au démarrage | 213 · 108–109 Mo | 113 · 106 Mo |
| Ouverture de l’onglet Stock (vue d’ensemble SQL) | — | 160 ms la première fois, puis 30–39 ms ; 122 vues |
| Liste des 1 056 lots parcourue jusqu’au bout | — | 82 vues ; PSS 266 Mo ; images saccadées 30 %, p90 18 ms, p99 22 ms |
| Journal parcouru sur 1 860 mouvements (pages de 60) | — | 66 vues ; PSS 247 Mo ; saccadées 34 %, p90 19 ms, p99 22 ms |
| Formulaire de sortie, espèce à 232 lots | — | 104 vues (983 avant la correction de recette) |
| Écriture d’une sortie (transaction, contrôles, contrôle de taille de sauvegarde) | — | 11–15 ms sur 15 vagues ; **417–445 ms** sur 1 009 vagues et 10 050 mouvements |
| Initialisation du stock sur 1 009 vagues (902 liaisons historiques) | — | 561 ms (diag) |
| État sauvegardé Android (diag, liste des lots ouverte) | 3,6 Ko | 3,7 Ko (7 états de vue) ; aucune `TransactionTooLargeException` |
| Liste des vagues / statistiques de production | inchangées | inchangées (aucune modification de ces écrans hors sélecteur Production/Stock) |

Mesures Node (mêmes requêtes, SQLite de Node, 1 009 vagues et 10 050 mouvements) : validation du fichier 155 ms, restauration complète 920 ms, relecture complète 32 ms, vue d’ensemble du stock 15 ms, page de journal 1 ms, flux d’une année 7 ms, détail d’un lot < 1 ms, sortie avec contrôle de taille 89 ms.

**Lecture.** Les listes restent bornées (66 à 122 vues) quel que soit le volume. Le coût d’une écriture à très gros volume vient du contrôle de taille de sauvegarde (relecture et sérialisation de tout l’historique), déjà appliqué aux saisies de suivi depuis M1 ; voir les limites.


## Recette Android

Données fictives uniquement, sur émulateur. Aucun téléphone physique n’a été utilisé.

APK final `463bc88` (`versionCode` 21), sauf mention. Jeux fictifs générés avec le code d’Eier : 1 009 vagues M4UXR (modèle 5) ; « petit » (15 vagues, 14 lots, 62 mouvements) ; « 1009 » (1 009 vagues, 1 056 lots, 10 050 mouvements).

| Vérification | Résultat |
| --- | --- |
| Mise à jour signée M4UXR (vc 20, 1 009 vagues) → M5 (vc 21) sans désinstallation | ✅ 1 009 vagues, 107 en cours, réglages conservés ; onglet Stock « non initialisé » |
| Initialisation (build de diagnostic, sur les 1 009 vagues) | ✅ lot de 40 rattaché à une vague du 25/09 ; 902 vagues clôturées laissées hors stock, annoncées avant confirmation |
| Scénario de référence : 100 œufs, 72 éclos, 2 décès le 17/12, clôture (28 non éclos) | ✅ lot « Incubation du 17/12/2026 » créé automatiquement avec **70** |
| 5 décès après clôture depuis la page de la vague (**Décès après clôture**) | ✅ même formulaire et même service que l’onglet Stock ; la vague affiche aussitôt 65 |
| Vente de 100 | ✅ refusée : « Ce lot ne contient que 65 poussin(s) » |
| Vente de 20, achat externe de 10 (« Couvoir voisin ») | ✅ lots à **45** et **10** (55 pour le scénario) ; production de la vague toujours 70 |
| Réouverture depuis le lot (lien « Incubation source ») | ✅ lot et mouvements conservés ; bandeau « Production en cours de correction » |
| Décès d’incubation daté du 18/12 (après la fin réelle) | ✅ refusé : il relève du stock |
| 2 décès oubliés le 17/12, nouvelle clôture à 68 vivants | ✅ « Ajustement de production −2 », lot à **43**, 10 dans le lot externe (53) |
| Inventaire physique : théorique 43, observé 41 | ✅ écart −2, motif obligatoire, ajustement enregistré |
| Mode avion (inventaire, sortie, restauration) | ✅ aucune dépendance réseau |
| Arrière-plan ×3, arrêt forcé, redémarrage complet de l’appareil | ✅ données intactes, aucune `TransactionTooLargeException` ni plantage |
| Bouton Retour : formulaire → lot → lots → onglet Stock (position conservée) → Accueil → sortie | ✅ |
| Consultation d’un ancien lot (1 056 lots, bas de la liste) et retour à la même position (diag) | ✅ |
| Restauration d’une sauvegarde M4UXR (sans stock) par-dessus un stock | ✅ avertissement explicite (lots et mouvements comptés) ; annulée pour la suite |
| Restauration de l’historique volumineux, export, réexport identique, réimport identique | ✅ voir mesures |
| Thèmes clair et sombre | ✅ après correction de la couleur des quantités (défaut trouvé sur l’APK `1e28224`) |

**Défauts trouvés pendant la recette et corrigés avant l’APK final.**
1. Restaurer une sauvegarde par-dessus un stock contenant des **corrections** échouait (« FOREIGN KEY constraint failed ») : une clé `RESTRICT` se vérifie ligne par ligne pendant la suppression. Rien n’était perdu (restauration annulée entièrement). Les corrections sont maintenant supprimées avant les mouvements qu’elles corrigent ; test de non-régression ajouté.
2. Le formulaire de sortie montait **tous les lots** de l’espèce (983 vues pour 232 lots). Les choix de lot (sortie, inventaire, répartition) sont bornés à 12 avec une recherche ; les rapprochements dépliés à 30.
3. En **thème sombre**, les quantités des statistiques du stock étaient sombres sur fond sombre.

Le scénario de référence complet, la mise à jour, l’avertissement de restauration et les mesures ont été refaits sur l’APK final après ces corrections. Les captures du stock non initialisé (build de diagnostic), du refus de vente, de l’inventaire et de l’avertissement de restauration (APK `1e28224`) proviennent de la même branche avant les corrections 2 et 3, qui ne changent pas ces écrans ; ces étapes ont été refaites sur l’APK final.


## Captures

Écrans principaux en thème clair : onglet Stock, lots, détail d’un lot, sortie, journal, statistiques du stock.

![Écrans du stock, thème clair](m5-ecrans-clair.png)

Thème sombre : onglet Stock, lots, détail d’un lot, sortie, statistiques du stock, page de la vague avec son lot.

![Écrans du stock, thème sombre](m5-ecrans-sombre.png)

Recette : stock non initialisé après la mise à jour, entrée automatique de 70 à la clôture, historique du lot après la correction 70 → 68, vente refusée, inventaire 43 → 41, avertissement de restauration d’une sauvegarde sans stock.

![Étapes de la recette](m5-recette.png)


## Limites identifiées

- **Recette sur émulateur seulement.** L’émulateur s’est arrêté trois fois sur des erreurs graphiques de l’ordinateur hôte, deux fois pendant une compilation en parallèle ; Eier n’a enregistré aucune erreur. Les temps mesurés pendant une compilation ont été écartés.
- **Contrôle de taille de sauvegarde** : chaque écriture de stock relit l’historique complet pour vérifier qu’il reste exportable (comme les saisies de suivi depuis M1). Mesuré à 89 ms sur Node et 417 à 445 ms sur l’émulateur à 10 050 mouvements. Une estimation incrémentale serait possible plus tard, avec ses propres risques de divergence.
- **Capacité** : la marge mesurée après l’objectif (1 009 vagues, 10 050 mouvements) est d’environ 6 000 à 7 000 mouvements. Au-delà, les ajouts sont refusés avec un message, jamais tronqués ; il faudra alors étudier un format de sauvegarde par fichiers multiples ou une limite plus haute, mesures mémoire à l’appui.
- **Nom des lots de production** : « Incubation du JJ/MM/AAAA » (date d’entrée). Le libellé est modifiable dans le détail du lot.
- **Correction de la fin réelle** : l’entrée de production garde sa date d’origine ; seul l’ajustement éventuel est daté de la nouvelle fin. C’est voulu (aucun déplacement silencieux) ; le journal montre les deux dates.
- **Inventaire d’espèce** : la quantité théorique est figée au moment de la saisie ; un mouvement rétroactif enregistré ensuite ne la recalcule pas (l’écart reste celui constaté ce jour-là).
- **Écarts d’inventaire et rapprochements nombreux** : l’onglet Stock en affiche 5, puis 30 au plus une fois dépliés.
- **Journal** : après toute relecture des données (saisie, restauration, retour au premier plan), il repart des mouvements les plus récents ; les pages lues avant ne sont jamais présentées comme à jour. La liste des lots, elle, garde sa position.
- **Écriture à très gros volume** : 417 à 445 ms par saisie de stock à 1 009 vagues et 10 050 mouvements sur l’émulateur, à cause du contrôle de taille de sauvegarde. Acceptable pour une saisie ponctuelle (bouton en attente), mais à surveiller sur téléphone.

## Décisions et justifications

| Décision | Justification |
| --- | --- |
| Journal immuable + soldes calculés, sans cache | Une seule vérité ; requêtes indexées de 15 à 40 ms à 10 050 mouvements. |
| Rapprochement dans la transaction de `hatching.change` | Clôture, lot, mouvement et liaison cohérents par construction ; pas de file de rattrapage à surveiller. |
| Quantité reprise du bilan figé `snapshot.alive` | Contrat M3R/M4 existant ; aucune formule concurrente. |
| Solde contrôlé en fin de journée | Les heures réelles sont inconnues : refuser une vente saisie avant l’achat du même jour serait arbitraire. |
| Stock « non initialisé » distinct de zéro | Exigence produit : jamais de stock fictif à partir d’anciennes vagues. |
| Fin réelle antérieure à l’activation → décision explicite | Évite le double comptage avec l’inventaire initial sans perdre la possibilité d’intégrer. |
| Décès d’incubation refusé à partir du premier décès de stock du lot | Garantit qu’un même décès n’est jamais compté deux fois, tout en gardant la frontière M3R de la fin réelle. |
| Limite de 4 Mio conservée, stock en lignes compactes | Objectif tenu avec une marge mesurée ; pas d’augmentation mémoire non mesurée. |
| Entrée manuelle = nouveau lot | Pas de fusion automatique ; la provenance reste traçable. |
| Choix des lots borné à 12 avec recherche | Même règle que M4R : pas de centaines de lignes montées dans une page. |
| Aucune dépendance ajoutée | Tout repose sur expo-sqlite, Expo Router et les composants existants. |

## Points à vérifier sur téléphone physique

- Mise à jour signée depuis l’APK M4UXR installé avec les vraies données : migration, conservation des vagues, des réglages et des rappels, stock « non initialisé ».
- Initialisation réelle du stock (lots, rattachements), puis une clôture et son entrée automatique.
- Durée d’une écriture de stock et de l’ouverture de l’onglet Stock sur l’appareil, avec l’historique réel.
- Sélecteur de fichiers (export et restauration) et passage en arrière-plan, sans `TransactionTooLargeException`.
- Lisibilité en thème clair et sombre en extérieur, et bouton Retour.


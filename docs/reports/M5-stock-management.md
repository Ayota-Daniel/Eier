# Eier M5 · Gestion du stock de poussins

- Branche `feat/m5-stock-management`, PR en brouillon vers `main`, non fusionnée.
- Point de départ : `main` à jour après la fusion par squash de M4UX + M4UXR (PR #7, `a42576c`), fusion autorisée explicitement par le propriétaire.
- Version visible **1.4.3**, `versionCode` Android **21**, même certificat de signature.
- Schéma SQLite **6 → 7** ; modèle de sauvegarde **5 → 6** (les modèles 1 à 5 restent lisibles).
- M6 n’est pas commencé. Aucun prix, aucune facture, aucun client, aucun serveur.

<!-- RESUME -->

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

<!-- MESURES-SAUVEGARDE -->

### Format portable (modèle 6)

Décrit dans [format-sauvegarde.md](../format-sauvegarde.md). `data.stock` vaut `null` (stock non initialisé, ou fichier des modèles 1 à 5) ou contient l’activation, les colonnes attendues et les lignes des lots (avec leur solde), mouvements, liaisons et inventaires.

### Garanties

- Lecture des modèles 1 à 5 (avec `stock: null`), marquages `legacyTiming`, bilans figés et corrections de fin réelle conservés (les tests M3R et M4 existants passent).
- Validation complète avant écriture : colonnes, types, unicité, références, sens, motifs, soldes de fin de journée, quantités intégrées et soldes enregistrés. Un fichier incohérent est refusé en entier.
- Restauration transactionnelle : point de récupération (version 5, stock compris) écrit dans la même transaction, puis stock vidé, vagues, suivis et clôtures remplacés, stock réinséré et relu pour vérification. Une panne simulée pendant l’insertion du stock laisse le stock d’origine intact.
- Anciens points de récupération (versions 1 à 4) toujours lisibles et exportables.
- **Ancienne sauvegarde sans stock** : l’aperçu avertit que le stock actuel (lots et mouvements comptés) sera retiré et remis à l’état non initialisé. Le point de récupération conserve le stock ; l’exporter puis le restaurer le rétablit intégralement (test « M5-23/27 »).
- Pas d’export partiel par période : la sauvegarde reste complète.

<!-- SUITE -->

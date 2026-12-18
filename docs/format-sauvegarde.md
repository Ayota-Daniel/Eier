# Format de sauvegarde Eier

Eier exporte un fichier `Eier-sauvegarde-<date>.json`, encodé en UTF-8 et de type `application/json`. Le fichier contient les données en clair. Il se transfère hors connexion avec MTP, une clé USB ou tout autre moyen de copie de fichiers. Le sélecteur système permet de choisir un dossier accessible à l’écriture. L’export est confirmé après relecture du fichier complet.

## En-tête

| Champ | Valeur ou rôle |
|---|---|
| `format` | Identifiant fixe `app.eier.backup` |
| `backupVersion` | Version du format de fichier. La version actuelle est `2`. Eier lit les versions `1` et `2`. |
| `dataModelVersion` | Version du modèle métier transporté. La version actuelle est `8` (M5R). Eier lit les modèles `1` à `8`. |
| `appVersion` | Version d’Eier qui a produit le fichier, par exemple `1.4.3` |
| `createdAt` | Horodatage UTC ISO 8601 de la capture des données |
| `data` | Objet avec `waves`, `preferences` et, depuis le modèle 6, `stock` |

Le modèle portable est indépendant du stockage SQLite. Le schéma de la base évolue selon ses propres versions.

## Données métier

| Champ de `waves[]` | Valeur ou rôle |
|---|---|
| `id` | Identifiant unique de vague, de 1 à 128 caractères ASCII parmi les lettres, chiffres et `._:+-` |
| `j0` | Jour civil sous la forme `{ "year": 2028, "month": 2, "day": 29 }`, sans fuseau horaire |
| `speciesId` | Identifiant stable de l’espèce du catalogue Eier |
| `days` | Jours historiques `mirage1`, `mirage2`, `eclosoir`, `eclosion`, en jours à compter de J0 |
| `until` | Fins de fenêtres historiques facultatives, avec les mêmes noms d’étapes |
| `reminderMinutes` | Minute locale après minuit, de `0` à `1439` |
| `addedAt` | Date d’enregistrement de la vague en UTC ISO 8601 |
| `exportedAt` | Date du dernier export agenda `.ics`, si présente |
| `initialEggCount` | Quantité initiale strictement positive ou `null` lorsqu’elle est inconnue |
| `assessments` | Résultats des mirages. Une entrée par étape, ou une liste vide. |
| `discards` | Exclusions d’œufs, ou une liste vide. |
| `observations` | Journal des observations, ou une liste vide. |
| `hatching` | Mise en éclosoir, événements d’éclosion, mortalités et historique des clôtures. |

Les quatre débuts d’étapes sont entiers, compris entre 0 et 366 et placés dans l’ordre des étapes. Chaque fin doit atteindre ou dépasser son propre début et rester dans cette même limite. Les fenêtres peuvent se recouper, comme dans le calendrier historique de l’oie. Plusieurs vagues de même date et espèce sont acceptées si leurs identifiants sont distincts.

Les entrées de suivi ont un `id` unique par liste dans le fichier, ainsi que `createdAt` et `updatedAt` en UTC ISO 8601 avec millisecondes. `occurredAt` est un jour civil `AAAA-MM-JJ` pour les mirages et exclusions, et un horodatage UTC ISO 8601 avec millisecondes pour les observations. Les quatre champs de suivi sont obligatoires depuis le modèle 2. Le champ facultatif `legacyTiming: true` identifie une date de mirage ou d’exclusion issue des règles M2. Une incohérence entre dates historiques les laisse consultables, avec les calculs concernés suspendus.

| Liste | Champs propres à l’entrée |
|---|---|
| `assessments` | `stage` vaut `mirage1` ou `mirage2`, `qualifyingCount` est un entier positif ou nul, `note` est un texte ou `null`. |
| `discards` | `stage` décrit le moment, `category` décrit le motif, `quantity` est un entier strictement positif, `note` peut être `null` sauf pour la catégorie `other`. Dans le modèle 3, `qualifiedDiscardCount` indique combien de ces œufs sont également comptés dans le résultat du même mirage. Il vaut `null` si la valeur est inconnue ou sans objet. |
| `observations` | `stage` décrit le moment ou vaut `null`, `content` contient le texte. |

Les clés utilisables pour les moments et catégories et les règles de contrôle sont détaillées dans le modèle métier. [Règles M2R](reports/M2R-consolidation.md)

## Données d’éclosion

Dans le modèle 4, une exclusion peut contenir `hatchAllocation` avec `before`, `inside` ou `outside`. Ce champ indique si le retrait précède le transfert physique ou s’il concerne les œufs transférés ou ceux restés à part. Son absence conserve l’incertitude si la date et le stade ne suffisent pas.

| Champ de `hatching` | Données |
| --- | --- |
| `transfer` | `null` ou un constat daté en mode `physical` avec `count` positif ou `same_equipment` avec `count: null`. |
| `events` | Relevés par identifiant avec `alive` et `dead` comme incréments. `minute` est une heure locale en minutes après minuit ou `null`. `afterTransfer` indique l’ordre confirmé le même jour. |
| `mortalities` | Décès après un constat vivant, avec `count` positif. `afterSameDayHatches` indique l’ordre confirmé le même jour. |
| `closures` | Clôtures successives par identifiant avec la fin réelle, les horodatages de clôture et de réouverture, le motif de réouverture, la note et la complétude. `zeroConfirmed` est une déclaration explicite. `nonHatched` vaut `null` si la classification manque, ou contient les catégories, quantités et notes. Une liste vide représente une classification à zéro. Depuis le modèle 5, `snapshot` contient le bilan figé lors de la clôture et `endCorrection` la correction motivée de sa fin réelle. Les deux valent `null` lorsqu’ils sont absents. |

Les transferts, éclosions et mortalités utilisent un jour civil `occurredAt`, des horodatages UTC `createdAt` et `updatedAt`, et une `note` facultative. Une clôture est active lorsque `reopenedAt` vaut `null`. Les sauvegardes des modèles 1 à 3 initialisent le suivi d’éclosion sans transfert, événements ni clôture. [Modèle M3](reports/M3-hatching-tracking.md)

Dans le modèle 5, `snapshot` comporte `version` (1), `kind` (`production` pour la première clôture d’une vague, `correction` ensuite), `replaces` (identifiant de la clôture précédente ou `null`), `initial`, `excluded`, `transferMode`, `transferred`, `hatched`, `alive`, `dead`, `nonHatched` et `completeness`. Les quantités de résultat valent `null` si aucune éclosion n’a été observée ni confirmée nulle. Ce bilan sert à la traçabilité : le bilan courant reste calculé à partir des événements. Pour la clôture active, il doit correspondre au calcul. `endCorrection` comporte `actualEnd`, `reason` et `correctedAt`. Elle n’existe que sur une clôture rouverte. Une sauvegarde du modèle 4 se lit avec `snapshot` et `endCorrection` à `null` : le bilan historique n’est pas reconstruit. Dans une sauvegarde du modèle 4, un mirage ou un retrait rattaché aux mirages daté après la première éclosion reçoit `legacyTiming: true` : M3 acceptait cette contradiction, qui reste signalée jusqu’à correction. Au modèle 5, la même contradiction sans ce marquage est refusée. [Rapport M3R](reports/M3R-consolidation.md)

## Stock de poussins (modèles 6 à 8)

`data.stock` vaut `null` lorsque le stock n’est pas initialisé. Les sauvegardes des modèles 1 à 5 se lisent avec `stock: null` : aucun stock n’est déduit des anciennes vagues. Sinon, l’objet contient :

| Champ de `stock` | Valeur ou rôle |
|---|---|
| `activatedAt`, `activationDay` | Horodatage UTC et jour civil de l’initialisation du suivi du stock |
| `columns` | Noms des colonnes de chaque table, dans l’ordre. Ils doivent être exactement ceux attendus. |
| `lots` | Lignes `id`, `speciesId`, `origin` (`incubation`, `purchase`, `donation`, `opening`, `other`), `waveId`, `originDate`, `hatchDate`, `label`, `note`, `createdAt`, `archivedAt`, `balance` |
| `movements` | Journal : `id`, `seq` (ordre d’enregistrement), `lotId`, `type`, `direction` (`1` ou `-1`), `quantity` (entier de 1 à 1 000 000), `effectiveDate`, `recordedAt`, `note`, `waveId`, `closureId`, `correctsId`, `inventoryId` |
| `links` | Liaisons production-stock : `waveId`, `lotId`, `state` (`integrated`, `pending`, `opening`, `historical`, `decision`), `closureId`, `quantity` (total intégré), `updatedAt` |
| `inventories` | Inventaires physiques : `id`, `speciesId`, `lotId` (ou `null` pour toute l’espèce), `countedOn`, `recordedAt`, `theoretical`, `observed`, `note`, puis depuis le modèle 7 `voidedAt` et `voidReason` (annulation motivée d’un constat erroné, sinon `null`) |
| `notices` | Modèle 7 : signalements d’écritures héritées de M5 que les règles M5R refuseraient : `id`, `kind` (`production_before_origin`, `movement_before_end`, `archived_with_stock`, `inventory_excess`, et depuis le modèle 8 `adjustment_date`), `lotId`, `movementId`, `inventoryId`, `detail`, `acknowledgedAt` (vérification par le propriétaire, ou date de la régularisation). `adjustment_date` désigne l’ajustement, son lot et son inventaire ; `detail` est le jour de l’inventaire |

Chaque table est une liste de lignes (tableaux) dans l’ordre de `columns`, pour limiter la taille : 10 050 mouvements occupent environ 1,3 Mo avec leurs lots. Avant toute écriture, Eier vérifie les types, l’unicité des identifiants et des numéros d’ordre, les références (lot, vague, clôture, mouvement corrigé, inventaire), le sens imposé par chaque type, les motifs obligatoires, l’absence de solde négatif en fin de journée pour chaque lot, la quantité intégrée de chaque liaison et le solde `balance` enregistré de chaque lot. Un fichier incohérent est refusé entièrement. [Rapport M5](reports/M5-stock-management.md)

Depuis M5R, la lecture vérifie aussi la concordance avec la production source : chaque mouvement de production reprend exactement le nombre de vivants figé par sa clôture, dans l’ordre des clôtures ; une liaison intégrée ou en attente suit le dernier bilan de la vague (connu ou inconnu) ; toute vague clôturée a une liaison ; aucun mouvement de production n’est corrigé à la main. Une entrée fondatrice (ouverture, achat, don) n’est remplacée que par une correction suivie immédiatement de son remplacement. Seuls les ajustements actifs (non annulés) d’un inventaire comptent, sans dépasser l’écart constaté ; un constat annulé n’a plus d’ajustement actif. Depuis le modèle 8, un ajustement actif est daté du jour de son inventaire (`countedOn`), sauf ajustement hérité signalé par `adjustment_date`. Un lot archivé est vide. Dans un lot de production, aucun mouvement actif hors production ne précède la fin réelle de l’incubation, sauf écriture héritée signalée. Une sauvegarde M5 (modèle 6) ou M5R antérieure (modèle 7, mêmes colonnes que le modèle 8) est reprise comme une base de même âge : ses écritures que ces règles refuseraient reçoivent un signalement, sans être réécrites ; un lot archivé qui contient encore des poussins est réactivé et sa date d’archivage reste dans le signalement. [Rapport M5R](reports/M5R-consolidation.md)

## Préférences portables

| Champ de `preferences` | Valeur ou rôle |
|---|---|
| `appearance` | `system`, `light` ou `dark` |
| `defaultReminderMinutes` | Minute locale proposée pour les nouvelles vagues, de `0` à `1439` |
| `lastSpeciesId` | Dernière espèce sélectionnée ou `null` |

Les comptes, calendriers, événements, notifications, permissions et options de veille propres au téléphone sont exclus du fichier. La restauration remplace les vagues, le stock et les trois préférences portables. Restaurer un fichier sans stock remet le stock à l’état non initialisé, après avertissement. Eier conserve la destination configurée sur le téléphone. Les vagues importées commencent en mode local, avec leurs propres rappels. Après le bilan ou depuis les réglages, un transfert facultatif peut relier leurs étapes du jour et des jours suivants au calendrier sélectionné. Les événements déjà présents dans le calendrier restent en place.

## Versions, validation et limites

La version pilote `1` acceptait une vague sans `reminderMinutes`. Son import applique alors `defaultReminderMinutes` de ce même fichier. Les heures individuelles présentes, les jours et les fenêtres restent inchangés. Le format `2` exige une heure explicite pour chaque vague. La version `1` est un contrat de test de migration. La version publique 1.4.2 ne produisait aucun fichier de sauvegarde Eier.

Pour un modèle 1, Eier ajoute une quantité initiale `null` et trois listes vides. Pour un modèle 2, les dates historiques de mirage et d’exclusion sont signalées, les chevauchements restent `null` et la catégorie historique `unfertilized` est conservée. Les vagues, identifiants, dates et réglages portables conservent leurs valeurs. Les exports M3 utilisent le format 2 et le modèle 4. Les exports M3R à M4UXR utilisent le format 2 et le modèle 5. Les exports M5 utilisent le format 2 et le modèle 6. Les exports M5R du versionCode 22 utilisent le format 2 et le modèle 7 ; à partir du versionCode 23, le modèle 8.

La taille maximale est de **4 Mio (4 194 304 octets)**. L’application vérifie la taille annoncée et lit par blocs, jusqu’à un octet au-delà de la limite pour détecter les fichiers excessifs. Les réglages avertissent à partir de **3 Mio**. Les ajouts sont contrôlés avec une marge générale de 64 Kio et une réserve de 8 Kio par suivi d’éclosion ouvert. La clôture peut utiliser cette réserve et la marge générale, en gardant 1 Kio disponible. Les dates, espèces, fenêtres, heures, identifiants et champs obligatoires sont vérifiés avant l’aperçu. Les versions inconnues, champs étrangers, structures incorrectes et identifiants dupliqués sont rejetés. Le fichier est une sauvegarde de données en clair sans signature ni chiffrement. Un fichier syntaxiquement et sémantiquement valable peut contenir des données qui ont été modifiées hors d’Eier.

Consulter l’[exemple fictif au modèle 1](exemple-sauvegarde.eier.json) et le [rapport M0R](reports/M0R-consolidation.md).

# Eier 1.4.3 · M4UXR : corrections de la revue M4UX

Ces corrections ciblées répondent à la revue de M4UX. Expo Router, la navigation, le design et les règles métier existantes sont conservés. Le schéma SQLite reste en version 6, le modèle de sauvegarde en version 5. Google Agenda et les notifications ne changent pas.

- Branche : `feat/m4ux-daily-operations`, même PR [#7](https://github.com/Ayota-Daniel/Eier/pull/7), non fusionnée
- Point de départ : `bcd227b` (88 tests, versionCode 19)
- Version visible : **1.4.3**, versionCode **20**
- APK : `dist/Eier-1.4.3-M4UXR-798a754.apk`, commit `798a754`

![Règle des sept jours, réouverture, quantité 100 → 120, recherche](m4uxr-regles-donnees.png)
![Mise à jour, erreur de l’accueil, erreur puis nouvelle tentative sur une vague](m4uxr-erreurs.png)

## A. Règle des sept jours

**Défaut corrigé.** Dans `dailyActions.ts`, `summary.state === 'to_close'` était traité avant le dépassement de la fenêtre d’éclosion. Une ancienne vague dont tous les œufs étaient comptés restait donc indéfiniment dans *Aujourd’hui*.

**Règle appliquée.**

- Un bilan de clôture manquant reste prioritaire jusqu’à **J+7 inclus**. À **J+8**, il devient une vérification historique.
- Le décompte part de la fin de la fenêtre d’éclosion, ou de la **dernière réouverture** si elle est plus récente.
- La même règle s’applique que tous les œufs soient comptés (`to_close`) ou non (des œufs restent à classer).
- Tant que la vague reste prioritaire :
  - si tous les œufs sont comptés, le bilan apparaît dans *Aujourd’hui* ;
  - sinon, il apparaît en retard dans *À vérifier*.
- Le délai ne concerne que la priorité d’affichage :
  - la tâche n’est jamais supprimée ;
  - la vague n’est jamais clôturée automatiquement ;
  - aucun résultat n’est inventé.
- Le texte du cas historique le dit : « bilan jamais confirmé, rien n’a été clôturé automatiquement ».

**Réouverture récente.** `WaveOps.reopenedOn` donne la date locale de la dernière réouverture. La priorité repart de cette date. La tâche porte alors la raison `reopened`, affichée comme « Vague rouverte pour correction · confirmez à nouveau le bilan ». Une vague rouverte il y a longtemps et jamais reclôturée reste un cas historique.

**Vérifié.** Les cas suivants sont couverts par les tests et ont été vus sur Android :

- J+7 ;
- J+8 ;
- ancienne vague entièrement comptabilisée (01/03/2025) ;
- vague de 2025 rouverte le jour même, avec œufs restant à classer ;
- vague à J+7 clôturée puis rouverte ;
- vague reclôturée, sans tâche.

## B. Cohérence des données partagées

**Défaut corrigé.** `dataChanged` incrémentait la révision sans recharger l’historique. Après une modification de quantité, les cartes, la recherche et l’en-tête gardaient l’ancienne valeur.

**Correction.**

- Une seule lecture groupée relit vagues, suivi et éclosions : `readProductionData`, via `loadDailyActions`. Elle fournit à la fois l’historique partagé et les tâches.
- Chaque écriture passe par `replaceHistory` ou `dataChanged`, qui incrémente la révision :
  - saisie ;
  - quantité ;
  - clôture et réouverture ;
  - suppression ;
  - export ;
  - transfert d’agenda ;
  - synchronisation ;
  - restauration.
- La lecture qui suit remplace l’historique par les données SQLite.

**Lectures évitées.**

- Au lancement : l’événement Android « active » ne relit plus les données. Il y a 1 lecture au lieu de 2.
- Au retour au premier plan : rappels et synchronisation sont regroupés en une seule relecture, au lieu de 2.

**Vérifié sur Android.** Une vague de 100 œufs passe à 120. Moins d’une seconde après l’enregistrement :

- l’en-tête du détail affiche « J7 sur 21 · 120 œufs » ;
- la carte de la liste affiche 120 ;
- la recherche « 120 » la trouve et « 100 » ne la trouve plus ;
- l’accueil est recalculé.

Le même parcours a été refait sur l’APK final.

## C. Cache de recherche

**Défaut corrigé.** Le cache était indexé par le seul identifiant de vague. Une vague modifiée, ou restaurée avec le même identifiant, gardait son ancien texte.

**Correction.**

- Le cache (`SearchCache`) garde pour chaque vague une empreinte (`searchKey`) des champs cherchables :
  - espèce ;
  - J0 ;
  - quantité ;
  - clôture ;
  - agenda (titre, compte).
- Toute différence recalcule le texte, y compris pour un objet modifié en place par la synchronisation.
- `pruneSearchCache` retire les vagues disparues après une suppression ou une restauration.

**Vérifié sur Android.**

| Situation | Recherche |
| --- | --- |
| Après la modification | « 100 » : 0 résultat ; « 120 » : 1 résultat |
| Après la clôture | « cloturee » trouve la vague |
| Après la réouverture | « cloturee » : 0 résultat ; « en cours » la trouve |
| Après la restauration du fichier de 1 009 vagues (même identifiant, revenu à 100 œufs) | « 120 » : 0 résultat ; « 100 oeufs » : 1 résultat |

## D. États de chargement et erreurs

**Défaut corrigé.** Les erreurs de `loadDailyActions` étaient ignorées et les anciennes tâches restaient affichées comme actuelles.

**Règle commune.** `dataStatus` est une fonction pure et testée. Un résultat n’est « actuel » que s’il a été calculé pour la révision des données et le jour en cours.

| État | Accueil |
| --- | --- |
| Premier chargement | Indicateur « Calcul des actions du jour… » |
| Mise à jour (modification, restauration, changement de date, retour au premier plan) | Bandeau « Mise à jour des actions du jour… ». Seules les anciennes lignes et les compteurs sont grisés et inactifs. La pastille de l’onglet est masquée. |
| Données actuelles | Tâches, compteurs, pastille |
| Aucune action | Message calme et prochaine étape |
| Erreur | Carte « Actions du jour indisponibles » et bouton **Réessayer**. Aucune tâche ni pastille n’est affichée. |

**Page d’une vague.** Les erreurs de lecture du résumé et de l’historique sont affichées, avec **Réessayer**. Un résumé calculé sur d’anciennes données n’est pas présenté comme actuel. L’action prioritaire n’est montrée que si les tâches sont actuelles.

**Statistiques.**

- Le cache est indexé par révision et par jour. Un passage à minuit, ou à un nouveau mois, appli ouverte, relance donc le calcul au prochain affichage. « Ce mois » ne reste jamais sur le mois précédent.
- Une erreur affiche « Statistiques indisponibles » et **Réessayer**.

**Recette des erreurs.** `recetteFaults.ts` simule une erreur de lecture, uniquement dans un build de diagnostic construit avec `EXPO_PUBLIC_EIER_FAULTS`. Par exemple, `actions:2` fait échouer la 2ᵉ lecture et `slow:2500` ralentit la lecture. La variable est absente de l’APK livré.

Vérifié sur Android, pour chaque cas : l’erreur s’affiche, puis **Réessayer** réussit.

- accueil, au retour au premier plan ;
- statistiques ;
- résumé d’une vague de 2024.

L’état « Mise à jour » a été capturé avec un délai de 2,5 s.

## E. Statistiques bornées

**Défaut corrigé.** La pagination cumulative montait toutes les lignes affichées : 4 196 vues après les 33 pages.

**Correction.**

- L’écran est une `FlatList` virtualisée : le tableau de bord en est l’en-tête et chaque vague une ligne. Les réglages sont `windowSize` 5 et `removeClippedSubviews`.
- Le bouton « Afficher plus » disparaît. Toute la sélection défile directement et seules les lignes proches de l’écran sont montées.
- L’onglet reste monté sous la page d’une vague : la position est retrouvée au retour.
- Formules et filtres sont inchangés.

**Mesures avec 1 009 vagues, même méthode** (`dumpsys activity top` et `dumpsys meminfo`) :

| Liste des statistiques entièrement parcourue | M4UX (vc 19) | M4UXR (vc 20) |
| --- | --- | --- |
| Vues natives montées | 4 195 | **72 à 80** |
| Mémoire PSS | 337 Mo | **210 à 227 Mo** |
| Défilement (10 gestes) | — | 6,5 % d’images lentes, p90 10 ms, p99 19 ms |

Avec l’APK final, l’ancienne vague du 13/03/2024 a été ouverte depuis le bas de la liste, puis l’appli est passée 3 fois en arrière-plan. Au retour, la liste est à la même position et aucune erreur n’est relevée.

## F. Tests

- **94 tests passent** : les 88 existants et 6 nouveaux.
- `npx tsc --noEmit` et `npx eslint . --max-warnings 0` ne signalent rien.
- La CI est verte sur la PR #7.

| Test | Couvre |
| --- | --- |
| Bilan de clôture J+7 / J+8 | Tous œufs comptés et œufs restant à classer, ancienne vague, tâche jamais supprimée, aucune clôture créée |
| Vague rouverte | Priorité depuis la réouverture, J+7/J+8 après réouverture, ancienne réouverture oubliée, vague reclôturée |
| Cache de recherche | Quantité, clôture/réouverture, agenda, restauration avec même identifiant, suppression, modification en place |
| État des données | Chargement, modification, changement de date, erreur, ancienne erreur ignorée, nouvelle tentative réussie |
| SQLite : quantité 100 → 120 | Historique, recherche et tâches relus ensemble par `readDailyActions` |
| SQLite : restauration | Même identifiant, autres données, recherche à jour |

## G. Recette Android

Émulateur Pixel 4 XL, Android 11. Les données sont fictives et générées avec le code d’Eier (dépôt SQLite et sauvegarde) :

- 6 cas ciblés ;
- un historique de 1 009 vagues.

| Vérification | Résultat |
| --- | --- |
| Mise à jour signée de M4UX (vc 19) vers M4UXR (vc 20), sans désinstallation | ✅ 1 009 vagues, 108 en cours, tâches calculées |
| Tâche prioritaire (J+7, réouverture) et tâche historique (J+8, 2025) | ✅ |
| Quantité 100 → 120, actualisation immédiate | ✅ en-tête, carte, recherche, accueil (diagnostic et APK final) |
| Recherche après clôture, réouverture et restauration | ✅ |
| Chargement, mise à jour, erreur puis nouvelle tentative | ✅ accueil, statistiques, page d’une vague |
| Statistiques avec 1 009 vagues, ancienne vague ouverte puis retour | ✅ 72 à 80 vues, même position |
| Arrière-plan, 3 cycles | ✅ état sauvegardé de 3,6 Ko, 0 `TransactionTooLargeException`, 0 plantage |
| Export de 1 009 vagues, puis restauration du fichier exporté | ✅ 1 103 091 octets, vérifié, 1 009 vagues restaurées, tâches et statistiques recalculées |
| Fichier identique | ✅ « Sauvegarde identique », rien n’est remplacé |

**Incidents de recette, sans lien avec Eier.**

- L’émulateur a planté une fois sur une erreur graphique de l’ordinateur hôte, comme en M4UX. Il a été redémarré.
- Le sélecteur de fichiers Android de l’émulateur ignorait les touchers sur les dossiers. Il a été piloté au clavier.
- Deux appuis de trop sur « retour » ont fait sortir de l’appli. Le texte saisi est allé dans la recherche du lanceur, sans être envoyé.

## Mesures comparatives (1 009 vagues)

Les lectures et calculs viennent du journal `[EierPerf]` : lecture SQLite et calcul des tâches sont mesurés séparément.

| Mesure | M4UX | M4UXR |
| --- | --- | --- |
| Démarrage à froid (TotalTime) | 300 / 408 / 476 ms | 318 / 329 / 400 ms (diagnostic) ; 376 à 1 221 ms (APK final, juste après installation, émulateur variable) |
| Lectures groupées au lancement | 2 (M4UXR avant correctif) | **1** |
| Lectures au retour au premier plan | 2 (M4UXR avant correctif) | **1** |
| Lecture SQLite | 102 à 105 ms | 51 à 78 ms |
| Calcul des tâches | 49 ms | 52 à 96 ms (415 vérifications historiques dans ce jeu, contre 205) |
| Vues montées à l’accueil | 282 | 213 |
| Mémoire au démarrage | 108 Mo | 108 à 109 Mo |
| État Android sauvegardé | 5,2 Ko | 3,6 Ko |
| Liste des vagues (10 gestes) | 68 à 73 % d’images lentes, p90 20 ms, p99 25 ms | 58 %, p90 20 ms, p99 31 ms |
| Accueil (10 gestes) | 0 % | 0 % |

Les gains M4R sont maintenus :

- listes virtualisées ;
- état sauvegardé de quelques Ko ;
- aucune `TransactionTooLargeException` ;
- sauvegarde de l’état Android ni masquée ni désactivée.

## Livraison

| Élément | Valeur |
| --- | --- |
| APK | `dist/Eier-1.4.3-M4UXR-798a754.apk` (non versionné dans Git) |
| Taille | 111 515 525 octets |
| SHA-256 | `675ea1f89d4be4a6d28bcd402bc54040197b7be0076b7e1bb48d022eeb43128d` |
| Certificat (SHA-256) | `ee021c8961e1116d71b0f20fecdce8dcb382ab8ba3cb28636ea447a4d9c6e55f`, inchangé |
| Version | 1.4.3, versionCode 20 |
| Diagnostic | Aucun code `EierState` dans le dex, aucune erreur simulée dans le bundle |

## Limites

- La recette a été faite sur émulateur uniquement, pas sur un téléphone physique.
- Pendant une mise à jour, les anciennes tâches restent visibles, grisées et inactives, sous un bandeau. Elles ne sont pas remplacées par un indicateur : sinon la liste et sa position disparaîtraient à chaque retour au premier plan. Ce n’est jamais le cas après une erreur.
- La page d’une vague relit encore son propre suivi (une petite lecture par vague) en plus de la lecture groupée.
- Les écrans d’erreur ne sont observables qu’avec un build de diagnostic, qui simule l’erreur.
- M5 n’est pas commencé.

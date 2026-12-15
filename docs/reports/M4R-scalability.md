# Eier M4R · Stabilité Android et historiques volumineux

- Branche `feat/m4-production-analytics`, PR [#5](https://github.com/Ayota-Daniel/Eier/pull/5), non fusionnée.
- Version visible **1.4.3**, `versionCode` Android **18**.
- SQLite reste au schéma 6 et le modèle portable au modèle 5 : aucune migration.
- Les formules statistiques de M4 ne changent pas. M5 n’est pas commencé.

## Diagnostic

Plugin de diagnostic [withStateDiagnostics.js](../../plugins/withStateDiagnostics.js) :
- inactif par défaut ; il s’active avec `EIER_STATE_DIAG=1` au prebuild ;
- il journalise dans logcat la taille de l’état sauvegardé, par clé et par classe d’état de vue, ainsi que le nombre de vues montées ;
- il ne modifie ni ne supprime rien.

Mesures prises sur l’APK de référence M4 (`3eac92d`) :

| Vagues | Vues montées | État sauvegardé | dont `android:viewHierarchyState` | Arrière-plan / sélecteur de fichiers |
| --- | --- | --- | --- | --- |
| 100 | 4 464 | 340 848 o | 339 320 o (4 460 entrées) | OK |
| 300 | 13 224 | 1 006 608 o | 1 005 080 o (13 220 entrées) | OK, à la limite |
| 400 | 17 604 | 1 339 488 o | 1 337 960 o (17 600 entrées) | **plantage** `TransactionTooLargeException` |
| 1 000 | 43 884 | 3 336 768 o | 3 335 240 o (43 880 entrées) | **plantage** |

**Cause.**
- Android enregistre, à la mise en arrière-plan, une entrée d’état par vue native portant un identifiant. React Native en donne un à chaque vue.
- Presque toutes ces entrées sont des états vides (`AbsSavedState`, environ 76 octets chacune), pas des données de l’appli.
- L’écran principal montait les ~44 vues de chaque carte de vague dans un `ScrollView`, d’où un état proportionnel au nombre de vagues.
- Au-delà d’environ 1 Mo, l’envoi à Android (`activityStopped`) échoue. Cela se produit à la touche Accueil comme à l’ouverture du sélecteur de fichiers, qui met l’appli en arrière-plan.

**Ce qui n’a pas été fait.** L’exception n’est pas masquée et la sauvegarde de l’état Android n’est pas désactivée : la correction réduit le nombre de vues montées.

## Correction

### Écran principal virtualisé

- **Liste.** Une `FlatList` remplace le `ScrollView`. Le formulaire de création de vague est l’en-tête de la liste, et chaque carte a pour clé l’identifiant stable de sa vague. Seules les cartes proches de l’écran sont montées (`windowSize` 5, rendu par lots de 4).
- **Conservé :** l’apparence, l’ordre, les cartes dépliables, les actions de suivi, d’édition et de suppression, les rappels et l’agenda, les thèmes. L’état « déplié » reste dans l’écran principal et survit au démontage d’une carte.
- **Saisies en cours.** Les éditeurs des cartes utilisent `useDraft` ([drafts.ts](../../src/lib/drafts.ts)) : une saisie non validée est gardée en mémoire et retrouvée quand la carte est remontée. Elle est abandonnée à l’annulation, à la validation, à la suppression de la vague ou après une restauration. Elle n’est pas persistée : un arrêt de l’appli l’abandonne, comme avant.

### Navigation vers une vague non montée

Sans `getItemLayout`, `VirtualizedList` plafonne l’espace de fin de liste aux cartes déjà mesurées. Un premier essai (`scrollToIndex` puis reprise par position estimée) restait donc bloqué vers la 50ᵉ vague.

[waveList.ts](../../src/lib/waveList.ts) conserve les hauteurs mesurées par identifiant de vague et fournit `getItemLayout`, avec la hauteur médiane pour les cartes jamais affichées. La mesure réelle d’une carte reste prioritaire dans `VirtualizedList`. `scrollToWave` vise d’abord la position estimée, puis, 300 ms plus tard, la position exacte une fois la zone mesurée. Ce mécanisme sert après la création d’une vague et depuis le tableau de bord.

### Tableau de bord

- La liste des vagues est **paginée** : 30 par 30, avec « Afficher 30 vague(s) de plus · n sur N ».
- Les résultats sont oubliés à la fermeture : une réouverture affiche le chargement, jamais d’anciens chiffres.
- Chaque ligne distingue l’état du bilan (« bilan complet ou incomplet ») de la fécondation (« connue, incomplète ou inconnue »).

## Mesures avant et après

Conditions de mesure :
- Émulateur Pixel 4 XL, Android 11 x86_64, 4 cœurs et 2 Go de RAM, rendu GPU de l’hôte (AMD Ryzen 5 5600G).
- APK release avec le plugin de diagnostic.
- Installation propre, historique fictif restauré, démarrage à froid (`am start -W`).

Indicateurs :
- **Liste prête** : délai depuis le démarrage du processus jusqu’à ce que le nombre de vues montées ne change plus (relevé toutes les 200 ms).
- **Défilement** : 10 balayages rapides, mesurés par `dumpsys gfxinfo`.
- **État** : mesuré à la mise en arrière-plan qui suit.

| Vagues | Version | Vues montées (démarrage → après défilement) | Liste prête | Mémoire (PSS) | Images saccadées · 90ᵉ / 99ᵉ centile | État sauvegardé | Arrière-plan |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 100 | avant | 4 464 | 1 333 ms | 229 Mo | 86,6 % · 20 / 20 ms | 340 848 o | OK |
| 100 | après | 85 → 287 | 729 ms | 80 Mo | 63,8 % · 20 / 27 ms | 23 204 o | OK |
| 300 | avant | 13 224 | 2 936 ms | 479 Mo | 90,4 % · 24 / 30 ms | 1 006 608 o | OK, à la limite |
| 300 | après | 85 → 287 | 877 ms | 80 Mo | 67,1 % · 20 / 22 ms | 23 204 o | OK |
| 400 | avant | 17 604 | 3 705 ms | 604 Mo | 100 % · 36 / 44 ms | 1 339 488 o | **plantage** |
| 400 | après | 77 → 287 | 725 ms | 80 Mo | 51,7 % · 20 / 25 ms | 23 204 o | OK |
| 1 000 | avant | 43 884 | 9 343 ms | 1 354 Mo | 100 % · 97 / 300 ms | 3 336 768 o | **plantage** |
| 1 000 | après | 85 → 238 | 722 ms | 81 Mo | 71,1 % · 22 / 34 ms | 19 480 o | OK |
| 1 300 | après | 85 → 287 | 722 ms | 83 Mo | 70,4 % · 20 / 34 ms | 23 204 o | OK |

Lecture des résultats :
- Le nombre de vues montées reste **borné, entre 238 et 287 environ**, quelle que soit la taille de l’historique, et l’état sauvegardé reste sous **24 Ko**.
- Au démarrage, l’en-tête occupe l’écran : les cartes rendues hors écran sont détachées (`removeClippedSubviews`), d’où 77 à 85 vues.
- Le premier affichage (`TotalTime`) reste de 270 à 580 ms avant comme après : c’est l’écran de démarrage, pas la liste.
- Le taux d’images saccadées de l’émulateur est élevé dans tous les cas. La comparaison utile est le 90ᵉ centile : de 97 ms à 22 ms à 1 000 vagues.
- 1 300 vagues est le plus gros historique accepté par l’appli : au-delà, la réserve de 8 Kio par vague ouverte dépasse la limite de 4 Mio, et la génération de 1 500 vagues a été refusée par cette garde.

**Statistiques : calcul et rendu sont distincts.** Le pied d’écran affiche la lecture SQLite et le calcul analytique, pas le rendu : 172 ms pour 1 000 vagues et 183 à 198 ms pour 1 300, sur trois ouvertures. M4 mesurait 143 à 166 ms pour 1 000 vagues ; la couche analytique n’a pas changé. Le rendu de la liste paginée est borné à 30 lignes par page.

## Tests

- `npm test` : **77 tests réussis**. Les 73 tests M4 sont inchangés, et `tests/lists.test.cjs` en ajoute 4 :
  - index d’une vague par identifiant stable ;
  - positions de 1 000 cartes à hauteurs variables, avec estimation médiane robuste ;
  - cache des hauteurs (mesure, carte dépliée, suppression, nouvel historique) ;
  - brouillons retrouvés au remontage et abandonnés à la validation, à la suppression ou à la restauration.
- `tsc --noEmit` et `eslint . --max-warnings 0` passent.
- Le comportement natif (cycle de vie Android, vues montées, `FlatList`) ne peut pas être couvert par des tests Node : il est vérifié dans la recette ci-dessous.

## Recette Android

**Mise à jour.** La recette de cycle de vie a été faite avec l’APK final `Eier-1.4.3-M4R-3896132.apk`.
- Point de départ : installation propre de l’APK M4 (`versionCode` 17) avec le jeu de recette M4.
- Mise à jour vers le `versionCode` 18 **sans désinstallation**.
- Statistiques identiques après la mise à jour : 4 clôturées, 150 œufs, 109 éclosions, 104 vivants.

**Avec 1 000 vagues, sans aucun plantage** (journal `crash` vide) :

| Opération | Résultat |
| --- | --- |
| Restauration de 1 000 vagues | OK |
| Arrière-plan puis reprise, 3 cycles | Appli vivante |
| Ouverture puis annulation du sélecteur de fichiers, 2 cycles | Appli vivante |
| Export d’une sauvegarde dans un nouveau dossier | « Sauvegarde enregistrée et vérifiée », 2 051 828 octets, modèle 5, 1 000 vagues |
| Restauration de 400 vagues depuis 1 000, puis du fichier exporté (retour à 1 000) | Remplacements effectifs |
| Restauration du même fichier | « Sauvegarde identique », point de récupération conservé |
| Arrêt forcé et redémarrage | 900 clôturées et 100 en cours retrouvées ; point de récupération présent |
| Ouverture des statistiques | OK |
| Navigation vers la vague la plus ancienne (J0 03/01/2024, 1 000ᵉ de la liste) | Atteinte et dépliée en haut de l’écran |
| Fichier de 8,45 Mo | Refusé proprement : « Cette sauvegarde dépasse la limite de 4 Mio. » |

**Modification et clôture sur cette vague ancienne**, faites avec l’APK de diagnostic, au même code que l’APK final :
- Réouverture motivée.
- Saisie d’une observation sans validation, puis défilement lointain : la carte est démontée et l’appli passe en arrière-plan, avec un état de 35 Ko.
- Au retour, la saisie est retrouvée.
- L’annulation abandonne la saisie, et rien n’est enregistré.
- Nouvelle clôture : bilan figé « Bilan corrigé · initial 60 · éclos 32 · vivants 30 · non éclos 21 · complet ».

**Remarque sur ce test.** Pendant le retour vers la carte, le clavier était resté affiché : mes balayages de test, commencés sur le clavier, ont ajouté des « by » au texte (saisie gestuelle Gboard). Ce n’est pas un défaut d’Eier, mais l’affichage du clavier après la reprise n’a pas été analysé davantage.

![Navigation vers la vague la plus ancienne](m4r-navigation-clair.png) ![Liste en thème sombre, 1 000 vagues](m4r-liste-sombre.png) ![Liste paginée des statistiques](m4r-statistiques-sombre.png)

## APK signé

- Fichier : `dist/Eier-1.4.3-M4R-3896132.apk`, construit au commit `3896132`, sans plugin de diagnostic.
- Version visible **1.4.3**, `versionCode` **18**.
- SHA-256 de l’APK : `0feb4ca93d5041282a2163b63324e4622b1caf5b212beffc467d2200e1ae6b17`
- Certificat inchangé, SHA-256 : `ee021c8961e1116d71b0f20fecdce8dcb382ab8ba3cb28636ea447a4d9c6e55f`

## Limites résiduelles

- Pas de test sur un appareil physique. Toutes les mesures viennent d’un émulateur, dont le rendu graphique a planté côté hôte à plusieurs reprises sous forte charge. Ces arrêts de l’émulateur ne sont pas des plantages d’Eier.
- Hauteurs estimées : une carte jamais affichée reçoit la hauteur médiane. En remontant vers des cartes non encore mesurées, la liste peut se réajuster de quelques pixels.
- Les saisies en cours sont gardées en mémoire, pas sur disque : un arrêt du processus les abandonne, comme avant M4R.
- Le plugin de diagnostic reste dans le dépôt, mais il est inactif sans `EIER_STATE_DIAG=1`.

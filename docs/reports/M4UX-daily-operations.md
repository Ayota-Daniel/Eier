# Eier 1.4.3 · M4UX : navigation et opérations quotidiennes

Eier n’est plus organisé autour d’un formulaire suivi d’une longue liste de cartes dépliables. Il s’ouvre sur les actions du jour et propose trois écrans principaux : **Accueil**, **Vagues** et **Statistiques**. Chaque vague a sa propre page détaillée. Les règles métier de M2R, M3R et M4 sont inchangées. Le schéma SQLite reste en version 6, le modèle de sauvegarde en version 5, et il n’y a aucune migration.

- Branche : `feat/m4ux-daily-operations`, partie de `main` à `e0e8375`
- Version visible : **1.4.3**, versionCode **19**
- APK : `dist/Eier-1.4.3-M4UX-2f28d3d.apk`, commit `2f28d3d`

![Écrans principaux, thème clair](m4ux-ecrans-clair.png)
![Écrans principaux, thème sombre](m4ux-ecrans-sombre.png)

## 1. Point de départ et transition vers `main`

- **Renommage de la branche.** `master` a été renommée `main` par l’API GitHub et définie comme branche par défaut. L’historique est conservé et aucun force-push n’a eu lieu. Les PR ouvertes ont été reciblées automatiquement. En local, la branche, `origin/HEAD` et le suivi ont été actualisés. Aucune protection de branche, règle, page ou environnement ne dépendait de `master`.
- **CI et documentation.** La CI se déclenchait déjà sur `main` et sur chaque pull request. La mention périmée de `master` a été retirée du workflow et du README par la [PR #6](https://github.com/Ayota-Daniel/Eier/pull/6). Les rapports historiques sont restés tels quels.
- **Fusions.** Après confirmation du propriétaire que M4R était validé, la [PR #5](https://github.com/Ayota-Daniel/Eier/pull/5) (M4 et M4R) a été fusionnée par squash. Sa CI était verte et aucune revue n’était en attente. La PR #6 a suivi, également par squash. `main` pointe sur `e0e8375`. La branche M4UX en part, avec 77 tests au vert.

## 2. Navigation

**Choix d’Expo Router.** Le propriétaire a choisi Expo Router, conformément à AGENTS.md. Les routes sont dans `src/app/` :

| Route | Écran |
| --- | --- |
| `_layout.tsx` | Pile native : onglets, page d’une vague, nouvelle incubation |
| `(tabs)/index.tsx` | Accueil |
| `(tabs)/waves.tsx` | Mes vagues |
| `(tabs)/stats.tsx` | Statistiques |
| `wave/[id].tsx` | Page d’une vague, par identifiant stable |
| `new.tsx` | Nouvelle incubation |

- **Barre inférieure.** Elle est persistante et dessinée aux couleurs d’Eier (palette, Nunito, icônes Material Community déjà utilisées). Il n’y a pas d’onglet Stock.
- **Réglages.** Ils restent accessibles par l’icône ⚙ de l’en-tête et gardent la feuille existante, sans modification.
- **Retour Android.** Une page secondaire est refermée (vague, création). Sur un onglet, le retour revient à l’Accueil (`backBehavior="firstRoute"`). Depuis l’Accueil, il quitte l’appli.
- **Point d’entrée.** `index.ts` charge la tâche de fond de synchronisation, puis `expo-router/entry`.
- **Logique d’App.tsx.** Elle est reprise sans changement de règles dans `AppProvider` : agenda, notifications, synchronisation, rappels, création, suppression, export et restauration. `App.tsx` et l’ancien accordéon `WaveCard.tsx` sont supprimés.

**Dépendances ajoutées**, installées avec `npx expo install` en versions SDK 58 :

| Paquet | Rôle |
| --- | --- |
| `expo-router` | Routes |
| `react-native-screens` | Écrans natifs |
| `expo-linking`, `expo-constants` | Pairs requis par Expo Router |
| `react-native-reanimated`, `react-native-gesture-handler`, `react-native-worklets` | Pairs imposés par Expo Router 58, installés automatiquement par npm |

Coût mesuré : l’APK passe de 86,7 Mo (M4R) à **111,5 Mo**, soit +24,8 Mo de bibliothèques natives pour quatre architectures.

`react-dom` est aligné sur la version de React fixée par le SDK (`19.3.0`, via `npx expo install`). Sans cela, `npm ci` échouait en CI sur un conflit de dépendances paires : Expo Router le déclare pour le web, où npm avait installé la 19.3.1, qui exige React 19.3.1. Il n’entre pas dans le bundle Android, qui ne contient qu’un message d’erreur le citant. L’APK construit au commit `2f28d3d` reste donc représentatif.

**État Android.** `react-native-screens` ne sérialise pas la hiérarchie de ses écrans : `Screen.dispatchSaveInstanceState` ne fait rien. L’état sauvegardé en arrière-plan passe ainsi de 19 à 23 Ko (M4R) à environ **5,2 Ko**, même avec 4 196 vues montées. Le correctif M4R n’est ni masqué ni contourné : les listes restent virtualisées.

## 3. Moteur des actions quotidiennes

`src/lib/dailyActions.ts` est une couche pure et testée, sans seconde source de vérité : les tâches ne sont jamais stockées. `loadDailyActions()` lit vagues, suivi et éclosions en une seule opération de stockage (`readProductionData`), sans écriture, puis calcule le tableau de bord de tout l’historique en une passe. Le calcul réutilise :

- le calendrier propre à chaque vague (`days` et `until` enregistrés à la création) ;
- les résultats des mirages, la mise en éclosoir, les éclosions et les clôtures ;
- `hatchSummary` (état `incubating`, `hatching`, `to_close` ou `closed`), `activeClosure` et `hatchChronologyConflicts`.

**États d’une étape**

| État | Sens |
| --- | --- |
| `upcoming` | À venir |
| `today` | Premier jour de la fenêtre, aujourd’hui |
| `window` | Dans la fenêtre prévue |
| `overdue` | Date dépassée sans résultat, l’opération reste possible |
| `recorded` | Résultat enregistré |
| `in_progress` | Éclosions commencées et non clôturées |
| `missed` | Impossible physiquement : l’étape suivante est engagée ou la période est passée. Seul un résultat historique peut être saisi. |
| `closed` | Vague clôturée sans ce résultat |

**Règles appliquées**

- **Une date passée ne vaut pas résultat.** Une tâche disparaît uniquement quand l’opération réelle est enregistrée.
- **Mirage dépassé.** Un mirage non renseigné passe en *À vérifier* comme information historique, et non comme mirage à effectuer, dans deux cas : les éclosions ont commencé, ou la mise en éclosoir ou le Mirage 2 sont enregistrés. Un mirage en retard reste possible jusqu’au début de l’étape suivante.
- **Éclosion.** Un premier relevé ne termine pas l’éclosion : la surveillance continue. Quand tous les œufs sont comptés (`to_close`), la tâche devient *Bilan de clôture à renseigner*. Fenêtre dépassée sans relevé : *Éclosions non renseignées* (enregistrer ou confirmer zéro à la clôture).
- **Clôture ancienne.** Une clôture manquante reste urgente 7 jours après la fin de la fenêtre (`CLOSE_GRACE_DAYS`). Au-delà, c’est une vérification historique. Cela évite que 100 vagues de 2024 jamais clôturées apparaissent comme « en retard ».
- **Zéro éclosion et clôture.** Leurs règles sont inchangées : la tâche ouvre seulement le formulaire de clôture existant.
- **Vagues clôturées et rouvertes.** Une vague clôturée n’a plus de tâche. Une réouverture réévalue les actions sans réintroduire les mirages ni la mise en éclosoir dépassés.
- **Identifiants stables.** Chaque tâche est identifiée par `vague:étape`. Deux lots d’une même espèce et d’une même date restent deux tâches distinctes (vérifié sur Android).
- **Actualisation.** Les actions sont recalculées :
  - après chaque saisie de suivi ou d’éclosion, et après une clôture ou une réouverture ;
  - après une suppression ou une restauration ;
  - au retour au premier plan, et à minuit si l’appli reste ouverte (changement de date locale).
- **Hors connexion.** Le moteur n’utilise ni réseau, ni Google Agenda, ni les permissions de notifications.

## 4. Écrans

**Accueil**
- La date du jour est dans l’en-tête. Viennent ensuite le nombre de vagues en cours, celui des actions du jour et des retards, puis le bouton **Nouvelle incubation**.
- Trois sections dépliables, dans une liste virtualisée :
  - **À vérifier** : les retards sont affichés d’emblée (5 au plus) ; les cas historiques sont regroupés derrière une seule ligne dépliable. Rien ne s’affiche quand aucune donnée ne le justifie.
  - **Aujourd’hui** : visible sans défilement. S’il n’y a rien, un état positif et sobre l’indique : « Aucune action prévue aujourd’hui · Prochaine étape : … ».
  - **Prochains jours** : les 7 jours suivants.
- Une action urgente (fond orange, icône d’alerte) se distingue d’une information (icône ⓘ, texte atténué).
- Les cartes existantes « Eier a été fermé par le téléphone » et « Notifications désactivées » sont conservées.

**Interaction avec les tâches.** Toucher une tâche ouvre la vague sur la bonne section, avec l’éditeur concerné déjà ouvert et visible :

| Tâche | Ce qui s’ouvre |
| --- | --- |
| Mirage 1 ou 2 | Éditeur du mirage |
| Mise en éclosoir | Formulaire de transfert |
| Éclosion | Formulaire « nouvelles éclosions » |
| Bilan | Formulaire de clôture |

L’ouverture d’un éditeur ne se fait qu’une fois et n’écrase jamais une saisie déjà en cours. Il n’y a aucune case à cocher « fait ».

**Mes vagues**
- **Liste.** `FlatList` virtualisée (M4R) de cartes compactes : lot et J0, espèce, quantité initiale, état, prochaine étape, pastille *À faire* ou *À vérifier*. Toucher une carte ouvre sa page, pas un accordéon.
- **Filtres.** En cours (par défaut), Clôturées, Toutes. Une feuille **Filtres** permet de choisir l’espèce, l’année, le mois, une période ou une date J0 précise, le tri croissant ou décroissant, et les seules vagues à traiter.
- **Recherche.** Elle porte sur les informations réellement présentes : espèce, date (« 03/01/2024 », « janvier 2024 »), quantité, état, agenda. Elle ignore accents et casse. Chaque mot doit commencer un mot de la vague, et un nombre seul doit être un mot entier : « 3 janvier » ne trouve pas le 31.
- **Navigation.** Les boutons **Aller à 2026 / 2025 / 2024** sautent directement à une année. **Haut** remonte en tête de liste.
- **États vides.** Ils proposent de réinitialiser les filtres ou de voir toutes les vagues.

**Page d’une vague**
- **En-tête.** Espèce, J0, état, avancement (J sur durée théorique, ou « fin théorique dépassée »), quantité initiale, et un menu ⋮ : heure du rappel, export `.ics`, suppression.
- **Résumé.** Action prioritaire, étapes prévues et résultats réels, indicateurs (`eggBalance`, `hatchIndicators` et `mirageRateText` existants), rappels et agenda, export et suppression.
- **Incubation.** Le panneau M2R inchangé : quantité initiale, Mirage 1 et 2, exclusions, observations.
- **Éclosion.** Le panneau M3R inchangé : mise en éclosoir avec ou sans transfert physique, éclosions, mortalité, classification, clôture, réouverture, correction de la fin réelle.
- **Historique.** Une chronologie des résultats, observations, exclusions et corrections, mise en éclosoir, éclosions et mortalité, clôtures, réouvertures, corrections de fin et bilans figés successifs. Le bilan d’une clôture antérieure à M3R est indiqué comme indisponible, il n’est pas reconstruit.
- **Vague disparue.** Si la vague n’existe plus (suppression, restauration), la page l’indique et propose de revenir à la liste.

**Nouvelle incubation.** Le formulaire est déplacé dans sa propre page, avec les mêmes éléments :
- date J0, choix de l’espèce, quantité facultative, aperçu des quatre étapes, heure du rappel ;
- destination agenda, protection contre les doublons, repli dans l’appli si l’agenda échoue.

La confirmation propose **Ouvrir la vague** et **Retour à l’accueil**, plus l’export `.ics` en mode sans agenda. La date J0 choisie ne change pas la date du tableau de bord.

**Statistiques.** C’est désormais un onglet. Formules, filtres, graphiques et distinction entre résultats définitifs, partiels et inconnus sont inchangés. Un résultat calculé sur d’anciennes données n’est jamais affiché : le calcul est lié à la révision des données. Les lignes de vagues ouvrent la nouvelle page détaillée.

| Accueil sans action | Accueil à 1 009 vagues | Filtres | Aucun résultat |
| --- | --- | --- | --- |
| ![Accueil calme](m4ux-accueil-calme-clair.png) | ![Accueil 1 009 vagues](m4ux-accueil-1000-clair.png) | ![Filtres](m4ux-filtres-clair.png) | ![État vide](m4ux-vide-sombre.png) |

**Inchangés.** Permissions, Google Agenda et agenda du téléphone facultatif, synchronisation, rappels et notifications, sauvegarde, restauration, points de récupération, thèmes clair et sombre.

## 5. Conservation de l’état et brouillons

- **Retour sur une liste.** En revenant d’une vague, l’onglet Vagues (ou Statistiques) est resté monté : filtres, tri et position sont intacts. Les filtres et la position sont aussi gardés en mémoire, sur le modèle des brouillons M4R, si la liste devait être remontée.
- **Saisies non validées.** Elles suivent les conventions M4R, avec des clés propres à chaque vague (`<vague>/tracking/…`, `<vague>/hatching/…`). Elles sont retrouvées au retour sur la même vague et abandonnées par **Annuler**, à la validation ou à la suppression de la vague. Une restauration les efface toutes et referme les pages ouvertes. Une saisie ne peut donc jamais passer d’une vague à une autre.
- **Ouverture d’une vague.** Statistiques, tâches du jour, liste et confirmation de création ouvrent le même écran par identifiant stable.

## 6. Tests

- **88 tests passent :** les 77 existants, inchangés, et 11 nouveaux.
- **9 tests purs** (`tests/daily.test.cjs`) couvrent :
  - les tâches du jour et deux lots identiques jamais fusionnés ;
  - les fenêtres d’incubation (premier jour, fenêtre, retard, étape suivante engagée) ;
  - les étapes déjà enregistrées ;
  - le mirage impossible rétroactivement après des éclosions, même précoces ;
  - les éclosions en cours, le premier relevé non terminal, le bilan à clôturer, la fenêtre dépassée et le passage en historique après 7 jours ;
  - la clôture et la réouverture ;
  - le changement de date locale, y compris le passage d’année ;
  - 1 000 vagues en une passe ;
  - les filtres combinés, la recherche d’une vague de 2024 et le saut d’année.
- **2 tests sur SQLite réel** (`tests/sqlite.test.cjs`) :
  - une tâche ne disparaît qu’après la saisie réelle, et la clôture retire toutes les tâches de la vague ;
  - après une restauration qui remplace les données, les tâches sont recalculées et les vagues disparues oubliées.
- **Contrôles statiques :** `npx tsc --noEmit` passe et `npx eslint . --max-warnings 0` ne signale rien.

## 7. Recette Android

La recette a été faite sur un émulateur Pixel 4 XL (Android 11), avec des données fictives. Deux APK de même code ont servi :
- un APK de diagnostic, qui ajoute seulement le journal d’état `EIER_STATE_DIAG=1` ;
- l’APK final, signé avec le même certificat.

| Scénario | Résultat |
| --- | --- |
| Mise à jour signée de M4R (vc 18) vers M4UX (vc 19) sans désinstallation, avec 1 009 vagues | ✅ 1 009 vagues conservées, 108 en cours, tâches calculées |
| Accueil avec plusieurs tâches du jour | ✅ 5 tâches, 1 retard, cas historiques regroupés |
| Accueil sans aucune tâche | ✅ État « Aucune action prévue aujourd’hui », pas de section *À vérifier* |
| Ouverture directe d’une tâche et saisie du résultat | ✅ L’éditeur du Mirage 1 s’ouvre, le résultat est enregistré |
| Disparition de la tâche après validation | ✅ Recalcul immédiat. Sur deux lots identiques, seul celui saisi disparaît. |
| Tâche « Clôture » | ✅ Le formulaire de clôture s’ouvre et défile jusqu’à lui |
| Ancienne vague (12/01/2024) ouverte depuis les statistiques, puis retour | ✅ Même position dans la liste. Les 33 pages ont été chargées, 4 196 vues montées. |
| Retour à la position dans *Mes vagues* | ✅ Après le saut à 2024 et l’ouverture d’une vague |
| Recherche et filtres parmi 1 009 vagues | ✅ « 03/01/2024 » donne 1 résultat. Clôturées, pintade et mars 2024 donnent 3 résultats. |
| Arrière-plan et reprise | ✅ 3 cycles avec la liste des statistiques entièrement chargée. État sauvegardé de 5 196 octets, aucune exception. |
| Export de 1 009 vagues | ✅ 2 056 833 octets, « Sauvegarde créée », aucune exception |
| Restauration | ✅ 1 009 vagues restaurées. Restauration de 3 vagues puis du fichier exporté de 1 009 vagues. |
| Sélecteur ouvert puis annulé (APK final) | ✅ Processus vivant, aucune exception |
| Mode avion | ✅ Démarrage, Accueil, Vagues, Statistiques et saisie d’un mirage fonctionnent hors connexion |
| Thèmes clair et sombre | ✅ Captures de chaque écran principal ci-dessus |
| Absence de `TransactionTooLargeException` | ✅ 0 occurrence dans les journaux sur toute la recette |

## 8. Mesures (1 009 vagues, APK de diagnostic)

Elles ont été prises après l’arrêt de toute compilation sur la machine.

| Mesure | M4UX | M4R (1 000 vagues) |
| --- | --- | --- |
| Premier affichage (`am start -W`, 3 démarrages à froid) | 300 · 408 · 476 ms | 270–580 ms |
| Lecture SQLite groupée (vagues, suivi, éclosions) | 102–105 ms | — |
| Calcul des actions quotidiennes | 49 ms | — |
| Accueil rendu, liste peuplée | ≈ 910 ms, 206 vues | Liste prête en 722 ms |
| Vues montées à l’Accueil | 287 | 85 → 238 |
| Vues montées après défilement complet de *Mes vagues* | 345 | — |
| Vues montées, liste des statistiques entièrement chargée | 4 196 | — |
| État Android sauvegardé en arrière-plan | 5 196–5 236 octets | 19 480 octets |
| Mémoire (PSS) après démarrage | 108 Mo | 81 Mo |
| Mémoire (PSS) après défilement complet et statistiques | 199 Mo | — |
| Défilement de *Mes vagues*, 10 balayages | 68–73 % d’images en retard, p90 20 ms, p99 25 ms | 71,1 %, 22/34 ms |
| Défilement de l’Accueil | 0 % d’images en retard, p90 6 ms | — |
| Calcul des statistiques (lecture et analyse) | 146 ms | 172 ms |
| Taille de l’APK | 111,5 Mo | 86,7 Mo |

- **Images en retard.** Le pourcentage élevé dans les listes vient de l’émulateur, qui rend sans accélération graphique. Il est identique à celui de M4R ; l’Accueil n’en a aucune.
- **Mémoire.** Le surcoût au démarrage (+27 Mo) correspond aux bibliothèques natives d’Expo Router et aux onglets montés.
- **Lecture séparée du rendu.** La lecture SQLite et le calcul des actions sont journalisés à part (`[EierPerf]`), indépendamment du rendu (`EierState: mounted views`).

## 9. Limite de sauvegarde et M5

- **Limite actuelle.** Elle reste à **4 Mio**, et la réserve est inchangée. 1 009 vagues complètes font environ 2,06 Mo.
- **Effet attendu en M5.** Les mouvements de stock ajouteront des enregistrements datés en continu, contrairement aux vagues dont le volume se stabilise à la clôture. La marge actuelle couvrirait environ 2 000 vagues de cette densité, mais un journal de stock quotidien pourrait l’épuiser plus vite.
- **À décider en M5.** Mesurer la taille par mouvement, puis choisir entre une réserve dédiée, un relèvement motivé de la limite ou un export par période. Aucune modification n’est faite dans M4UX.

## 10. Livraison

| Élément | Valeur |
| --- | --- |
| APK | `dist/Eier-1.4.3-M4UX-2f28d3d.apk` (non versionné dans Git) |
| Taille | 111 507 325 octets |
| SHA-256 de l’APK | `465da5d8230c98729526e54fb91d435fcc8464b0a249e0d66c6f45d9e367a4e8` |
| Certificat (SHA-256) | `ee021c8961e1116d71b0f20fecdce8dcb382ab8ba3cb28636ea447a4d9c6e55f`, inchangé |
| Paquet | `app.eier.incubation`, versionName 1.4.3, versionCode 19 |
| Diagnostic | Absent de l’APK final (plugin inactif hors `EIER_STATE_DIAG=1`) |

## 11. Limites connues

- **Appareil.** La recette a été faite sur émulateur uniquement, pas sur un téléphone physique. L’émulateur a planté deux fois sous charge (erreur graphique de l’hôte `eglMakeCurrent failed`). Les tests ont été repris après redémarrage, sans rapport avec Eier.
- **Taille de l’APK et mémoire.** Elles augmentent avec Expo Router (+24,8 Mo, +27 Mo au démarrage). Des APK séparés par architecture réduiraient la taille téléchargée : c’est à décider avec le propriétaire.
- **Réglages.** Ils restent une feuille modale ouverte depuis l’en-tête, et non une page. Ils se ferment avec le retour Android.
- **Page d’une vague.** Elle n’est pas virtualisée : son contenu est borné à une vague, mais un très long journal d’observations allongerait la page.
- **Historique volumineux.** Avec un historique de démonstration (100 vagues de 2024 à 2026 jamais clôturées), la ligne regroupée affiche 205 vérifications historiques. Elles restent repliées, mais leur nombre signale des données à régulariser.
- **Brouillons.** Ils restent en mémoire, comme en M4R : un arrêt de l’appli les abandonne.
- **Recalcul en double.** Au retour au premier plan, les actions peuvent être recalculées deux fois de suite (environ 150 ms chacune à 1 000 vagues). C’est sans effet visible.
- **Outillage de recette.** `adb input text` a parfois mal saisi dans le champ de recherche (« ., » au lieu de « 25/11 ») selon le mode du clavier de l’émulateur. La saisie a été refaite. Ce n’est pas un défaut de l’appli.

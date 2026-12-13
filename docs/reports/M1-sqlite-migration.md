# Eier M1 · Fondations SQLite

La version visible reste **1.4.3**. Le paquet Android `app.eier.incubation` utilise le `versionCode` **11**. Le build cible conserve les écrans, dialogues et comportements M0R.

## Base Git

M0 et M0R ont été réunis par squash dans `master` au commit `37d6840873cda2c9c7bd6c4f0a30936f61141ecf`. Le résultat contient exactement l’arbre de la PR #1 validé au commit `adba108a7614317f8920caa4caffcf938c1db27b`. La CI de ce commit était verte, la PR fusionnable et aucun commentaire ni demande de modification ne bloquait la fusion. Le nouveau `master` portait la version visible `1.4.3` et le `versionCode` 10. C’est le point de départ de `feat/m1-sqlite-migration`. [PR #1](https://github.com/Ayota-Daniel/Eier/pull/1)

## Données et architecture

M0R stockait l’historique sous forme de liste JSON dans AsyncStorage. Les réglages, métadonnées et journaux utilisaient des clés séparées, avec une file d’attente JavaScript pour coordonner l’interface et la tâche de fond. M1 ouvre une base `eier.sqlite`. Les fonctions publiques de stockage et de réglages gardent leurs points d’entrée. L’adaptateur interne réutilise la représentation M0 des instantanés et du journal de transfert pour préserver leurs règles métier. Les opérations sur les vagues utilisent le repository typé et la base stocke une ligne par vague.

| Source héritée | Destination SQLite | Contenu |
| --- | --- | --- |
| `eier.history.v1` | `incubation_waves` | Identifiant métier, J0, espèce, jours, fenêtres, ordre, date d’ajout, destination, calendrier, événements, notifications, heures de rappel, état de synchronisation et dates, provenance d’une restauration et date d’export ICS. |
| `eier.calendar.v1` | `app_settings.calendar_destination` | Choix local ou calendrier du téléphone avec son identifiant, son compte, son nom et éventuellement sa couleur. |
| `eier.species.v1` | `app_settings.species_id` | Dernière espèce choisie. |
| `eier.reminder.v1` | `app_settings.reminder_minutes` | Heure de rappel par défaut, en minutes après minuit. |
| `eier.theme.v1` | `app_settings.theme` | Thème système, clair ou sombre. |
| `eier.keepalive.v1` | `app_settings.keep_alive` | Préférence de veille Eier. |
| `eier.lastexit.v1` | `app_metadata.last_exit` | Dernière sortie Android déjà prise en compte. |
| `eier.backup.exported.v1` | `app_metadata.last_backup` | Date du dernier export de sauvegarde vérifié. |
| `eier.backup.recovery.v1` | `recovery_checkpoint` | Dernier point de récupération, état et image des données précédentes. |
| `eier.calendar.transfer.v1` | `calendar_transfer_intents` | Intentions de création d’événements, par vague et étape, avec destination et jour. |

Le schéma SQL démarre à la version 1 dans `PRAGMA user_version`. Les migrations SQL s’appliquent en ordre dans une transaction. La clé primaire de `incubation_waves` est l’identifiant métier. Un index couvre le tri par J0, date d’ajout et position. Les jours et fenêtres historiques, ainsi que les listes d’identifiants natifs, utilisent des champs JSON structurés. Les paramètres SQL lient les valeurs, et les contraintes protègent notamment les catégories, les heures et les identifiants. Le point de récupération conserve une image JSON. Une intention calendrier peut survivre au retrait de sa vague de l’historique, ce qui empêche une création aveugle lors d’une restauration ultérieure.

Les seules lectures directes d’AsyncStorage sont l’énumération des clés Eier et la lecture initiale depuis le point d’entrée commun. Le module Kotlin `eier-sync` conserve ses propres données dans les préférences Android `eier.veille` et accède à CalendarContract et aux informations système. Les alarmes d’Expo Notifications, l’agenda Android, les permissions et l’enregistrement de tâche de fond restent gérés par leurs composants natifs. Ils restent sur le même appareil lors d’une mise à jour.

## Migration et récupération

1. L’interface ou la tâche de fond ouvre SQLite et applique les migrations de schéma sous le verrou commun.
2. En l’absence du marqueur `app_metadata.legacy_imported`, Eier lit le point de récupération M0/M0R. S’il correspond à une restauration interrompue, l’image `before` fournit les valeurs à importer. Le point copié dans SQLite prend alors l’état `rolledBack`.
3. Eier valide les données et applique les conversions historiques existantes. Les entrées au format `method` utilisent leur date d’ajout comme identifiant déterministe. Les vagues antérieures au choix d’espèce reprennent l’espèce poule et les jours historiques. Le rappel entier en heures reste représenté et la destination sans champ `kind` reste lisible.
4. Dans la même transaction, Eier relit chaque donnée, compare sa représentation métier et exécute `PRAGMA quick_check`. Le marqueur est validé à la fin de cette transaction. Une interruption avant commit laisse le marqueur à zéro. L’ouverture suivante peut reprendre l’import.
5. Après commit, les lectures et écritures applicatives utilisent SQLite. AsyncStorage conserve les données brutes au moment de la mise à jour, y compris le journal d’origine. Les écritures effectuées après M1 existent uniquement dans SQLite.

Une clé Eier inconnue, une lecture en erreur, un point de récupération illisible, une incohérence structurelle ou une équivalence invérifiable bloque le basculement. Pour un incident au démarrage, rouvrir l’application relance une tentative si l’import n’a pas été validé. En cas d’échec persistant, préserver l’installation et la base d’origine pour le diagnostic. Pour récupérer des données sur un autre appareil, utiliser un export portable ou exporter le point de récupération si l’application est accessible. L’ancien contenu AsyncStorage ne contient pas les changements saisis après le basculement.

Les sauvegardes JSON `app.eier.backup` restent au format 2, modèle 1, avec la lecture du format 1 introduit en M0. Une restauration revérifie la révision portable sous le verrou, puis écrit le point et les données de remplacement dans une seule transaction. Une restauration identique conserve le point existant. La destination du téléphone et les intentions de transfert restent en place. La réconciliation des notifications intervient après commit et reste relançable depuis les réglages. [Format portable](../format-sauvegarde.md)

## Tâches de fond et effets natifs

`index.ts` charge toujours la définition de `eier-sync-check`. L’interface, la tâche Expo et les services de sauvegarde et de transfert passent par `withStorage` et peuvent chacun déclencher l’initialisation. Chaque runtime utilise des connexions Expo dédiées, mises en cache pour sa durée de vie. `eier-coordination.sqlite` fournit un verrou SQLite `BEGIN IMMEDIATE` pendant les opérations de lecture-modification-écriture, y compris entre runtimes. La file JavaScript évite les accès simultanés à une même paire de connexions.

Le verrou et les données utilisent deux fichiers pour permettre à une intention de transfert d’être validée dans `eier.sqlite` avant de solliciter l’agenda Android. Les enregistrements métiers restent dans `eier.sqlite` avec WAL et synchronisation durable `FULL`. Si le processus s’interrompt après la création native, le journal reste disponible pour la recherche de la référence Eier. Sans résultat certain, M0R conserve son parcours de confirmation manuelle. L’import ne déclenche aucune création ni suppression d’événements ou d’alarmes.

Expo SDK **58.1.0** utilise ici **expo-sqlite 58.0.19**, installé via Expo. Le code suit les API de connexion dédiées d’Expo et utilise des transactions explicites dont les opérations restent sur la même connexion. [SDK 58](https://docs.expo.dev/versions/v58.0.0/), [Expo SQLite](https://docs.expo.dev/versions/v58.0.0/sdk/sqlite/), [Expo Background Task](https://docs.expo.dev/versions/v58.0.0/sdk/background-task/)

## Vérifications

Les **31 tests automatisés** sont passés. Les 20 tests métier M0/M0R conservent leurs simulations existantes. Les 11 tests d’intégration M1 utilisent de vrais fichiers SQLite via `node:sqlite`. Ils couvrent l’installation neuve, la migration des anciennes données, les métadonnées locales, les cas bloquants, le rollback, la reprise, deux runtimes indépendants, la réouverture des fichiers, la restauration M0/M0R et la reprise d’un transfert avec un calendrier simulé. TypeScript, ESLint et les icônes sont verts localement et dans la CI du commit de l’APK. [Exécution GitHub Actions](https://github.com/Ayota-Daniel/Eier/actions/runs/49125637627)

## Recette Android

Sur un émulateur Android 11 x86_64 isolé, l’APK M0R signé `5dbcfd3` a reçu deux vagues fictives par restauration. Les deux vagues ont ensuite été reliées au calendrier local de test via le parcours M0R. Avant la mise à jour, les deux vagues totalisaient huit événements et huit identifiants de rappel.

À la première tentative de mise à jour, un calendrier Android sans couleur renvoyait `color: null`. Le validateur a refusé la valeur et SQLite a conservé le marqueur d’import à zéro. Les données AsyncStorage et les événements Android sont restés identiques. Le correctif et son test ont permis de reprendre la migration sur la même installation sans désinstaller.

La mise à jour signée vers M1 a conservé les deux vagues, leurs dates et fenêtres, les rappels à 6 h 30 et 8 h 15, le thème sombre et le calendrier choisi. La comparaison des fichiers confirme que les lignes AsyncStorage, le point de récupération et les huit événements Android ont été préservés. SQLite indiquait le schéma 1 et l’import réussi. Le Wi-Fi et les données mobiles étaient coupés.

Pour vérifier la tâche de fond, les identifiants de rappel des deux vagues ont été vidés dans la base de l’émulateur, puis WorkManager a lancé `eier-sync-check` avec Eier en arrière-plan. Le journal Android confirme le succès de la tâche et SQLite contient de nouveau les huit identifiants. Le déclenchement a été forcé pour la recette. Le respect du délai de planification et le déclenchement sonore à l’heure prévue n’ont pas été mesurés.

L’export via le sélecteur Android a produit un fichier format 2, modèle 1, avec les deux vagues et leurs horaires. La restauration d’un fichier fictif au format M0 a rétabli les vagues localement avec le thème clair et laissé le calendrier sélectionné en place. Après confirmation explicite, le transfert a retrouvé les huit événements déjà présents et en a créé zéro. L’import du même fichier a ensuite affiché « Sauvegarde identique » et le point de récupération a été relu à l’identique.

Dans un profil Android séparé, Eier a créé une base SQLite vide et validé son import initial sans historique. Avec l’accès à l’agenda refusé, un fichier M0R au format 2 a restauré les deux vagues en mode local avec leurs heures individuelles. La recette a utilisé un calendrier local fictif. La synchronisation sur un compte Google réel reste à vérifier, ainsi que l’autorisation des notifications sur Android 13 et ultérieur.

## APK de test

L’APK local `dist/Eier-1.4.3-M1-de9da4a.apk` correspond au commit `de9da4a`. Son manifeste indique `app.eier.incubation`, `versionName 1.4.3` et `versionCode 11`. La signature correspond à celle de l’APK M0R testé. L’installation Android par-dessus M0R a réussi.

- SHA-256 APK `5f0c3c44a98c0d52439da62acb35291f8097fb6a62b9e2bee0d37b5ffc36cb85`
- SHA-256 du certificat `ee021c8961e1116d71b0f20fecdce8dcb382ab8ba3cb28636ea447a4d9c6e55f`

## Risques résiduels et préparation de M2

Une saisie ou un transfert qui tient le verrou pendant une longue opération native peut amener l’autre runtime à dépasser son délai d’attente de dix secondes. La tâche de fond signale alors un échec au planificateur et peut reprendre lors d’un prochain passage. Les cas d’ancienne clé inconnue ou de ligne illisible nécessitent un diagnostic avec les données d’origine préservées. Une perte physique des données locales reste couverte par les exports portables conservés par l’utilisateur.

Pour M2, associer les nouvelles données aux identifiants stables de `incubation_waves`, protéger leurs relations par des contraintes SQL et ajouter les évolutions à la suite des migrations versionnées. Évaluer alors la migration du format portable uniquement pour les nouveaux champs réellement introduits.

# M0 — Sauvegarde et restauration

## Périmètre et état de départ

Eier 1.4.3 ajoute la sauvegarde et le remplacement des données hors connexion. Le package `app.eier.incubation` est conservé et le `versionCode` passe de `8` à `9`. Le `master` local et distant pointait sur `19ea00eb78da47f865f9cabe9c57774801294cab` (1.4.2). L’arbre de travail initial était propre. Le lint, TypeScript et la vérification des icônes générées passaient avant modification. Expo installé est `58.1.0` et les dépendances résolues sont les mêmes pour 1.4.3.

La 1.4.2 utilise `App.tsx` comme écran principal, un écran de réglages modal, AsyncStorage et le module Kotlin `EierSync`. Le module lit les identifiants serveur et l’état `DIRTY` dans le fournisseur d’agenda Android, et demande la synchronisation via Android. Les rappels passent par Expo Notifications. L’ouverture, le retour au premier plan et la tâche de fond les réarment. Avant M0, un réarmement pouvait réécrire un historique plus ancien qu’un ajout effectué pendant son exécution. Une erreur de lecture de l’historique pouvait être convertie en liste vide et écrasée au prochain réarmement.

| Clé ou stockage existant | Rôle | Traitement dans M0 |
|---|---|---|
| `eier.history.v1` | Historique, espèces, dates, fenêtres, alarmes, liens agenda, marques de synchro et d’export `.ics` | Données métier sauvegardées. Les liens natifs sont conservés dans le journal privé pour un rollback local uniquement. |
| `eier.calendar.v1` | Agenda utilisé pour les prochains ajouts | Remplacé par **Sans agenda** lors d’une restauration explicite |
| `eier.species.v1` | Dernière espèce | Portable |
| `eier.reminder.v1` | Heure proposée pour les nouvelles vagues | Portable, y compris minuit |
| `eier.theme.v1` | Apparence | Portable |
| `eier.keepalive.v1`, `eier.lastexit.v1` | Veille et dernier arrêt signalé | Conservés sur l’appareil |
| SharedPreferences nativement (`eier.veille`) | Préférences du service de veille Android | Conservées sur l’appareil |
| Planification Expo/Android et événements du fournisseur d’agenda | Identifiants et état du système | Conservés sur l’appareil ou reconstruits à partir des données restaurées selon leur rôle |

Les migrations locales continuent à lire les entrées 1.0 (`method` et identifiant dérivé de `addedAt`), à attribuer l’espèce poule aux vagues antérieures à la 1.2, à retrouver les jours d’avant 1.2.1, et à convertir les anciens rappels en heures par vague avec la règle existante. Les jours et fenêtres déjà mémorisés restent ceux de la vague. Le modèle M0 ne comporte aucun nombre d’œufs ou de poussins.

## Architecture et récupération

Le [format JSON](../format-sauvegarde.md) identifie séparément le format (`2`), le modèle métier (`1`) et l’application source. La version pilote du format `1` est lisible. `backupFormat.ts` gère les migrations et la validation. `backupData.ts` traduit le modèle de transport et les données de l’application. `backupService.ts` orchestre la sélection de fichiers, la vérification de l’export et la restauration confirmée. L’accès aux fichiers utilise les API de sélection d’Expo FileSystem SDK 58 et le sélecteur système Android. La taille est limitée à 512 Kio avant la désérialisation. [Exemple fictif](../exemple-sauvegarde.eier.json) · [Expo FileSystem 58](https://docs.expo.dev/versions/v58.0.0/sdk/filesystem/)

La file d’accès `withStorage` sérialise les écritures UI et TaskManager et protège les lectures utilisées pour créer une sauvegarde. Sur Android, le TaskManager d’Expo utilise le même `ReactHost` et WorkManager tourne dans le processus de l’application. La file s’applique à cette architecture. Un futur processus séparé ou un second runtime de stockage nécessitera un verrou interprocessus ou une vraie transaction. Les opérations d’historique relisent les données à l’intérieur de la file et propagent les erreurs de lecture.

Avant tout remplacement confirmé, Eier capture les cinq clés concernées et écrit un journal vérifié dans `eier.backup.recovery.v1`. La taille maximale du journal est de 1,5 Mio, sous la limite usuelle de lecture d’une ligne sur Android. Si la capture échoue, le remplacement ne démarre pas. Après vérification des valeurs réécrites, Eier écrit un marqueur de commit. Si l’opération s’interrompt avant le marqueur, le premier accès rétablit les anciennes valeurs, les relit puis clôt le journal. Ce rollback est réexécutable. Si le rollback échoue, la file réessaie la récupération avant de permettre d’autres opérations. AsyncStorage conserve un point local pour la dernière tentative qui a écrit le journal. Celui-ci peut être exporté en JSON portable depuis les réglages. Le journal est privé à l’installation et peut contenir des identifiants natifs nécessaires au rollback.

## Agenda et rappels

La restauration traduit chaque vague en vague locale et retire du modèle restauré tous les identifiants et statuts d’agenda. Le chemin de restauration ne fait aucun appel au fournisseur d’agenda. Les événements existants et leurs rappels restent dans l’agenda. L’aperçu indique ce comportement ainsi que le remplacement des données. Rechoisir un agenda ne s’applique qu’aux prochains ajouts.

La réconciliation des notifications commence après le commit. Les anciens rappels Eier sont reconnus par leurs métadonnées et les nouveaux ont un identifiant déterministe par vague et étape. Les rappels d’essai sont préservés. Seules les dates futures sont reprogrammées, à l’heure locale de chaque vague. La tâche de fond et le retour dans l’application retentent le réarmement. Un refus ou un échec est visible à la fin de la restauration et l’action **Relancer les rappels** évite de relancer le remplacement des données. Un arrêt exactement entre le commit et la réconciliation peut laisser temporairement d’anciens rappels jusqu’au prochain passage de l’application. Le service natif et la configuration des alarmes exactes restent ceux de la 1.4.2. [Expo Notifications 58](https://docs.expo.dev/versions/v58.0.0/sdk/notifications/) · [Expo Background Task 58](https://docs.expo.dev/versions/v58.0.0/sdk/background-task/)

## Vérifications et APK

- **Automatisé.** Tests Node du format, des migrations historiques et de la limite de taille. Les tests simulent séparément les fournisseurs de fichiers, le stockage et les notifications. Les onze tests passent. Ils couvrent l’annulation, des erreurs d’E/S, le journal, la restauration répétée, la concurrence et les rappels après restauration.
- **Vérifications locales.** `npm test`, `npm run typecheck`, `npm run lint -- --no-cache`, vérification des icônes générées et `git diff --check`.
- **CI.** `npm test` a été ajouté au workflow GitHub Actions. L’installation propre, TypeScript, ESLint et la vérification des icônes restent dans le workflow. Le premier passage a signalé une option du lanceur de tests incompatible avec Node 22. Le passage sur le dernier correctif de l’application `9e8a3a6` est vert. [Résultat GitHub Actions](https://github.com/Ayota-Daniel/Eier/actions/runs/48970513520) · [Pull request #1](https://github.com/Ayota-Daniel/Eier/pull/1)

- **APK local de test.** `dist/Eier-1.4.3.apk`, SHA-256 `2a366de32228de13772c6ebccb1e9d4366a6e2bbe740611eb8ccd41eb8e308cb`. Compilation CNG Android et `assembleRelease` dans une copie isolée, avec JDK 17 et les dépendances résolues du dépôt. `apksigner` a validé le fichier et confirmé que son certificat est identique à celui de l’APK 1.4.2 local.
- **Android 11, émulateur isolé.** Deux vagues fictives ont été créées en 1.4.2, poule à 6 h et caille du Japon à 8 h 30. L’installation `adb install -r` a conservé les deux vagues. L’agenda est resté refusé. L’export en mode hors connexion a produit un fichier vérifié dans un dossier choisi via Android. La relecture a confirmé les deux heures et les jours et fenêtres historiques. Après l’ajout d’une troisième vague, un fichier corrompu a été rejeté et une annulation a laissé trois vagues en place. Le remplacement confirmé a restauré deux vagues. La répétition du même import a laissé le nombre et les dates des huit alarmes `RTC_WAKEUP` identiques, vérifiés via `dumpsys alarm`. Le point de récupération était visible dans les réglages.

- **Android 13, émulateur isolé.** Installation neuve sans aucune vague, hors connexion, avec les permissions d’agenda et de notifications refusées. Le premier APK minifié avait affiché une erreur en fermant le sélecteur. L’APK final affiche correctement l’annulation de l’export et de l’import. La restauration de l’exemple fictif a créé deux vagues locales, appliqué l’apparence sombre et signalé le refus de notification. Le système avait zéro alarme Eier avant autorisation. Après autorisation, **Relancer les rappels** a créé huit alarmes futures sans nouvelle restauration.
- **Périmètre des essais natifs.** Les essais ont utilisé deux émulateurs et des données fictives. Les alarmes futures inscrites dans Android ont été contrôlées. La sonnerie à échéance sur le téléphone du propriétaire et la synchronisation avec son compte Google restent à vérifier.

| Réglages après restauration | Aperçu et confirmation | Mode sombre et notifications refusées |
|---|---|---|
| <img src="m0-reglages-android.png" width="260" alt="Sauvegarde et restauration en mode clair"> | <img src="m0-apercu-android.png" width="260" alt="Confirmation du remplacement de trois vagues par deux"> | <img src="m0-sombre-android.png" width="260" alt="Retour de restauration en mode sombre avec notifications refusées"> |

## Risques résiduels et suite

- Les notifications d’Android restent soumises aux permissions et au système, notamment à l’arrêt forcé et aux surcouches constructeur. Le comportement avec un véritable compte Google et une tâche de fond résolue naturellement mérite un essai du propriétaire.
- Les fournisseurs de fichiers qui ne permettent pas une lecture bornée peuvent échouer. Un fichier copié dans un dossier local reste utilisable. Le format protège contre les erreurs de structure, sans chiffrement ni mécanisme d’authentification.
- Une restauration importante peut dépasser le plafond de la sauvegarde ou de la récupération locale. Dans ce cas Eier refuse l’opération avant le remplacement et conserve l’historique.
- Pour M1, conserver les identifiants et jours historiques comme références métier. Ajouter les nouveaux champs et leurs migrations au modèle, vérifier le contrat en lecture/écriture avec des sauvegardes M0 avant de remplacer le stockage, et utiliser une transaction SQLite pour le remplacement des données.

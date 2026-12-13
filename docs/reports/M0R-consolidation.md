# M0R — Consolidation, calendrier et dialogues

## Périmètre

La branche locale, la branche distante et la PR #1 pointaient sur `a8ccc7ceb355aae1f909c7136b27bf4443f173e7` au début du travail. Le dépôt local était propre. Les tests existants, TypeScript et ESLint passaient. La version visible reste `1.4.3`. Le `versionCode` Android passe de `9` à `10`. Les APK intermédiaires portent le milestone et le commit dans leur nom. Les décisions du propriétaire sont inscrites dans `AGENTS.md`. [Pull request #1](https://github.com/Ayota-Daniel/Eier/pull/1)

## Persistance et récupération

L’aperçu capture, sous le verrou AsyncStorage, une représentation JSON déterministe des données portables. L’ordre des propriétés et des vagues est normalisé. Les identifiants métier, dates, jours, fenêtres, heures, préférences et la date d’export `.ics` sont comparés. Les statuts d’agenda, identifiants natifs et métadonnées de notification sont exclus. Au moment du remplacement, Eier relit l’état sous le même verrou. Toute divergence invalide l’aperçu et demande une nouvelle lecture du fichier.

Si la sauvegarde est identique à l’état courant, l’import se termine sans écriture métier, sans réarmement et sans remplacement du point de récupération. Si les données diffèrent, le journal M0 conserve et vérifie l’état précédent avant l’écriture et permet toujours le retour arrière après interruption. La destination du téléphone est recopiée à l’identique dans le nouvel état. Les vagues restaurées sont locales et sans identifiants natifs. Le format portable reste compatible avec M0.

## Transfert facultatif au calendrier

Le bilan de restauration affiche le calendrier sélectionné ou son indisponibilité. L’action reste accessible dans les réglages. L’aperçu affiche le calendrier, le nombre de vagues et le maximum d’événements à créer. Les événements déjà identifiés dans Eier sont déduits. Des étapes peuvent être retrouvées au moment de vérifier l’agenda. La confirmation avertit que les événements d’une ancienne installation peuvent être présents.

Après confirmation, Eier vérifie de nouveau le calendrier sélectionné, les permissions et la révision du plan sous le verrou. Il réemploie le calendrier, les jours et fenêtres historiques et l’heure de rappel de chaque vague. Il utilise `planWave`, `eventDescription` et `addWaveToCalendar` pour les étapes du jour et à venir. Les étapes passées peuvent uniquement être vérifiées dans le cas d’un transfert interrompu.

Avant une création, le journal local `eier.calendar.transfer.v1` enregistre l’intention. Un marqueur par vague et étape est écrit dans les notes avec l’événement. Eier vérifie l’identifiant, le calendrier et l’alarme avant d’inscrire le résultat dans la vague. Le journal est indépendant du fichier portable et survit aux restaurations. Après une interruption, Eier tente de retrouver un marqueur unique. En l’absence de preuve, il exige une vérification manuelle et une confirmation explicite avant un nouvel essai. Les événements déjà créés sont conservés. Les transferts partiels restent associés au calendrier d’origine. Un autre calendrier peut être utilisé pour les vagues sans transfert engagé.

La vague rejoint ensuite le suivi existant. Un agenda local utilise `device`. Un compte en ligne reste `pending` jusqu’à ce que le suivi détecte la synchronisation de tous les événements liés. Le message de confirmation indique le nombre d’étapes effectivement liées. [Expo Calendar SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/calendar/)

## Dialogues

`AppDialog` reprend les surfaces arrondies, Nunito et les couleurs d’état d’Eier dans les deux thèmes. Les variantes information, succès, avertissement, erreur, confirmation et destructive partagent le même composant. Le contrôleur résout une seule fois les actions explicites. Le fond et le bouton Retour annulent le dialogue, y compris les actions destructives. La sélection de fichiers, les autorisations et les interactions système Android utilisent leurs interfaces natives. [React Native Modal](https://reactnative.dev/docs/modal)

## Vérifications

- **Automatisé.** Vingt tests passent. Ils contrôlent le format, la révision, le point de récupération, les migrations, les variantes et le contrôleur de dialogue. Les cas de persistance et de fournisseur d’agenda utilisent des adaptateurs simulés pour reproduire des erreurs d’écriture et des interruptions après création. Les tests couvrent les annulations, les changements de permission, les reprises, les étapes du jour, les heures individuelles et les écritures répétées.
- **Contrôles locaux.** `npm test`, `npm run typecheck`, `npm run lint -- --no-cache`, vérification des icônes générées et `git diff --check`.

- **CI.** Le workflow de la PR exécute les tests, TypeScript, ESLint et le contrôle des icônes sous Node 22. Le commit de l’application `5dbcfd3` a passé les contrôles. [GitHub Actions](https://github.com/Ayota-Daniel/Eier/actions/runs/49114326780)
- **APK.** `dist/Eier-1.4.3-M0R-5dbcfd3.apk`, SHA-256 `b96f2293a8f746d87c7ad288a93c7e0d13bbdb2a2a6003195be3e1d55e12716c`. Compilation Android isolée avec JDK 17. `apksigner` a vérifié la signature et son équivalence avec l’APK M0 local. `aapt` confirme `app.eier.incubation`, `versionName 1.4.3` et `versionCode 10`.
- **Android 11, émulateur isolé.** Mise à jour signée sur M0 avec un calendrier Android local déjà sélectionné et un événement témoin. Appareil hors connexion. Retour Android sur le dialogue de remplacement, puis restauration de deux vagues fictives. Le calendrier sélectionné est resté disponible et l’événement témoin était le seul événement après restauration, puis après annulation du transfert. Le transfert lancé ultérieurement depuis les réglages a créé sept événements sur le calendrier choisi. Deux étapes du jour ont été créées et une étape passée a été exclue. Le fournisseur Android a enregistré quatre rappels à 6 h 30 et trois à 8 h 15. L’événement témoin est resté présent. Relancer le transfert et réimporter la même sauvegarde ont conservé les huit événements, le statut `device` des deux vagues et le point de récupération d’avant leur import. Les essais de reprise après arrêt et de compte Google `pending` reposent sur les simulations automatisées.

| Confirmation destructive en mode clair | Bilan de restauration en mode sombre |
|---|---|
| <img src="m0r-dialogue-clair.png" width="290" alt="Dialogue Eier clair demandant de remplacer les données"> | <img src="m0r-dialogue-sombre.png" width="290" alt="Bilan Eier sombre avec le calendrier local et le transfert facultatif"> |

## Risques résiduels

- Un événement qui provient d’une ancienne installation ou dont les notes ont été modifiées peut être impossible à reconnaître. La vérification manuelle reste nécessaire. La recherche concerne le calendrier sélectionné autour du jour attendu.
- Les vagues déjà restaurées dans un ancien build M0 ne portent pas le marqueur d’éligibilité de M0R. Eier ne peut pas les distinguer de vagues volontairement locales. Un import qui remplace réellement les données identifie les vagues de cette sauvegarde.
- La présence et le comportement des rappels Google sur le téléphone du propriétaire et sur ses autres appareils restent à valider avec son compte. Les tests Chrome, iOS et les surcouches Android ne font pas partie de cette recette.

# Eier M3 · Suivi des éclosions et clôture

M3 part de `33ae4e0`, le commit du squash M2/M2R sur `master`. Le commit M2/M2R examiné était `15c972d` et sa CI était verte. La version visible reste **1.4.3**. Le build Android M3 utilise le `versionCode` **14**. [PR M2/M2R](https://github.com/Ayota-Daniel/Eier/pull/3)

## Architecture

Le schéma SQLite 4 ajoute `wave_hatch_transfers`, `wave_hatch_events`, `wave_hatch_mortalities`, `wave_closures` et `wave_closure_eggs` dans une transaction. Il ajoute un groupe facultatif d’affectation aux exclusions M2R. Les clés étrangères et les index associent les entrées à leur vague et permettent la suppression en cascade après confirmation. Chaque vague peut avoir une seule clôture active. Les dates de clôture, de réouverture et le motif de correction restent consultables après une nouvelle clôture. Les vagues historiques restent ouvertes et leur suivi d’éclosion est vide.

Le repository lit le suivi et valide le changement dans une transaction SQLite, sous le verrou commun. Les totaux et l’état sont dérivés. Les corrections M2R qui affectent le bilan sont vérifiées avec les données M3. Modifier un résultat clôturé nécessite de rouvrir explicitement la vague.

## Règles des populations

- Un transfert physique indique une quantité réelle transférée. Le mode **Sans transfert physique** ne demande aucune quantité fictive. Avec un transfert partiel, la différence reste visible dans la population non transférée.
- Les exclusions antérieures réduisent la population disponible avant transfert. Les retraits parmi les œufs transférés réduisent leur solde. Les retraits hors transfert peuvent expliquer ce qui n’a pas été transféré. Si la date et le moment ne suffisent pas, l’éleveur peut préciser le groupe dans l’exclusion. Le bilan conserve l’incertitude jusqu’à cette précision.
- Les nouvelles éclosions sont des incréments. Un poussin entièrement éclos et trouvé mort compte dans le total éclos et dans les décès. Un décès après constat vivant réduit uniquement le nombre de poussins vivants. Les embryons qui ne sont pas entièrement sortis de leur coquille relèvent des exclusions ou des œufs non éclos.
- Les dates réelles vont de J0 à aujourd’hui. Pour un transfert et une éclosion le même jour, l’ordre doit être confirmé. Les décès qui utilisent les constats vivants du même jour nécessitent également une confirmation d’ordre.
- Seule la clôture explicite arrête le suivi. L’aperçu signale la fin anticipée et les données manquantes. La classification finale porte sur les œufs qui n’ont pas déjà été retirés. Un bilan inéquilibré est refusé. Un résultat nul et un bilan incomplet demandent une confirmation explicite.

## Agenda et rappels

La fermeture est validée avant la réconciliation native. Les rappels locaux futurs de cette vague sortent de la liste à programmer. Les événements existants du calendrier restent en place et une vague clôturée est écartée du transfert de sauvegarde. La réouverture réévalue les alarmes locales avec les identifiants stables utilisés auparavant. En cas d’échec natif, les réglages et le détail de la vague permettent de relancer la réconciliation.

## Sauvegarde

L’enveloppe reste au format 2 et le modèle portable passe à 4. Les archives M0 à M2R restent lisibles. La révision d’aperçu, la transaction de restauration, les points de récupération et le contrôle de restauration identique incluent les éclosions et les clôtures. La destination du calendrier du téléphone reste locale.

La limite reste à **4 Mio** et l’avertissement à **3 Mio**. La marge habituelle de 64 Kio est complétée par une réserve calculée de 8 Kio par suivi ouvert. Une clôture peut utiliser la marge générale en conservant 1 Kio. Les imports restent bornés à 4 Mio. Un historique importé exceptionnellement près du plafond peut demander d’abréger une note avant de l’agrandir. [Format de sauvegarde](../format-sauvegarde.md)

## Vérifications

Les 42 tests précédents sont conservés. Les 10 scénarios M3 supplémentaires couvrent les calculs, les transferts partiels, la chronologie, les corrections, la clôture et la réouverture, les sauvegardes, la réserve et la migration. Les tests de persistance emploient de vrais fichiers SQLite. Les notifications et le transfert calendrier utilisent des ports simulés dans les tests automatisés.

Les **52 tests** passent. TypeScript, ESLint et la vérification des 25 icônes passent localement et dans GitHub Actions pour le commit de construction. [CI du code M3](https://github.com/Ayota-Daniel/Eier/actions/runs/49178356439) · [PR M3](https://github.com/Ayota-Daniel/Eier/pull/4)

## Recette Android

La recette utilise un émulateur Android 11 x86_64 et des données fictives. La mise à jour signée sur M2R s’installe sans désinstallation. Le fichier SQLite passe du schéma 3 au schéma 4. La comparaison avant/après confirme la conservation des deux anciennes vagues, des 905 observations, des exclusions, du point de récupération et des huit événements du calendrier local.

Hors connexion, le lot de test a reçu un transfert de 85 œufs, deux constats de 12 et 60 éclosions, puis deux décès après constat vivant. L’aperçu indique 72 éclosions, 70 poussins vivants, deux décès et 13 œufs non éclos classés. Le dialogue de clôture avertit que la fin réelle précède la date prévue. La clôture, la réouverture motivée et la nouvelle clôture ont été effectuées depuis l’interface.

Le service des alarmes Android présentait quatre rappels du lot, puis zéro après clôture, puis quatre aux mêmes échéances après réouverture. Le fournisseur d’agenda Android conservait exactement les mêmes douze événements aux trois relevés, dont les quatre du nouveau lot. Les échéances étant futures, la recette vérifie leur présence dans le service d’alarmes.

Le sélecteur de fichiers Android a écrit et relu une sauvegarde de **4 011 433 octets** (3,83 Mio). Après modification du thème, la restauration a rétabli le thème sombre et les trois vagues. Le relevé SQLite, répété après arrêt forcé et redémarrage, a retrouvé les mêmes données M3, y compris les identifiants des constats, les deux clôtures, leur classification et le motif de réouverture. Le calendrier du téléphone est resté sélectionné, ses douze événements sont inchangés et le point de récupération est présent.

[Éclosions en thème clair](m3-eclosions-clair.png) · [Clôture et historique en thème sombre](m3-cloture-sombre.png)

## Limites de validation

La recette utilise le calendrier local Android et un émulateur. La livraison des alarmes à échéance et la synchronisation avec un compte Google sur un téléphone physique restent à vérifier. Les constats du même jour peuvent demander à l’éleveur de préciser leur ordre ou le groupe d’un retrait. Le bilan conserve l’incertitude si ces informations manquent.

## APK signé

- Fichier local `dist/Eier-1.4.3-M3-f698d53.apk`, construit depuis le commit `f698d53`.
- Identifiant Android `app.eier.incubation`, version visible `1.4.3`, `versionCode` 14.
- SHA-256 de l’APK `57d1151ce6ba473fd003d9d17263a2d5e2bc49d4249c35c49985d51ccd81fc14`.
- SHA-256 du certificat `ee021c8961e1116d71b0f20fecdce8dcb382ab8ba3cb28636ea447a4d9c6e55f`, identique au certificat de l’APK M2R installé.

## Préparation de M4 et M5

Les fonctions métier exposent des ratios par vague avec dénominateurs explicites. Les taux définitifs demandent une clôture complète et des populations comparables. L’identifiant stable de vague et sa clôture active permettent à un prochain module de distinguer la production définitive de son historique de corrections.

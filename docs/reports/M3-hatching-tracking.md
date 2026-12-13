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

## Préparation de M4 et M5

Les fonctions métier exposent des ratios par vague avec dénominateurs explicites. Les taux définitifs demandent une clôture complète et des populations comparables. L’identifiant stable de vague et sa clôture active permettent à un prochain module de distinguer la production définitive de son historique de corrections.

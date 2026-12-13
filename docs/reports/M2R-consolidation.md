# Eier M2R · Consolidation des règles d’incubation

M2R poursuit la revue du commit `c2fe20f497e0478ec73e875ae91b7242eb413802` sur la branche M2. La version visible reste **1.4.3**. L’APK Android utilise le `versionCode` **13**. [PR #3](https://github.com/Ayota-Daniel/Eier/pull/3)

## Mirage, exclusions et classement

Le résultat d’un mirage décrit ce qui a été observé parmi les œufs disponibles. Une exclusion décrit un retrait physique. Si des œufs retirés au mirage figurent aussi dans le résultat, on peut renseigner leur nombre dans la fiche d’exclusion. Le champ vide laisse le chevauchement inconnu. La catégorie `unfertilized_confirmed` exclut par définition un chevauchement avec un résultat positif. La catégorie `clear_undetermined` conserve l’incertitude. L’ancien identifiant `unfertilized` reste en place avec un libellé historique qui signale cette incertitude.

La quantité restante est la quantité initiale moins tous les retraits. À un mirage, le restant à classer est la population disponible moins l’union des œufs qualifiés et retirés à cette étape. L’union vaut résultat + retraits à l’étape − chevauchement connu. Quand une valeur manque, Eier vérifie qu’un classement cohérent reste possible et laisse le restant à classer inconnu. Le taux de fécondation ou la proportion bien développée utilisent le nombre observé et la population disponible. Ils restent distincts de la quantité poursuivant l’incubation.

Dans le cas de référence, 100 œufs donnent 90 fécondés. Les 5 arrêts embryonnaires parmi les fécondés et les 10 non fécondés confirmés retirent 15 œufs du stock. Le bilan affiche 85 œufs restants, 90 % de fécondation et aucun œuf restant à classer au Mirage 1. Une correction qui rend le résultat de ce mirage ou du suivant impossible est refusée dans la transaction.

## Dates réelles et historique

Les dates réelles d’exclusion et de mirage doivent être comprises entre J0 et aujourd’hui. Avec deux résultats, le Mirage 2 peut avoir lieu le même jour ou après le premier. Un retrait déclaré **Au Mirage** doit partager sa date réelle si elle est connue. Les moments déclarés avant et après acceptent une date égale lorsque le moment précise l’ordre. Le jour théorique reste une information de planification.

Un retrait **Autre moment** daté avant un mirage diminue sa population disponible. Après le mirage, il affecte seulement les étapes ultérieures et le stock. Une date identique sans précision, ou l’absence de repère suffisant, laisse la population et les résultats calculés à ce stade inconnus. La saisie après le jour de réalisation reste possible. Dans la carte de vague, une coche indique un résultat présent. Pour l’éclosoir et l’éclosion, la carte décrit les dates prévues.

## Migration et sauvegardes

Le schéma SQLite 3 conserve les identifiants, dates, catégories et textes M2. Les chevauchements historiques commencent à `NULL`. Les actualisations de la date ou du moment retirent le marquage historique de l’entrée. Un ancien conflit chronologique reste visible, avec les calculs concernés masqués. Si dater une ancienne exclusion **Autre moment** rendrait un résultat M2 impossible, la population reste incertaine jusqu’à correction. Une modification ultérieure ne peut pas aggraver cette incohérence.

Le modèle portable passe à **3** et l’enveloppe reste au format **2**. Les sauvegardes M0, M0R, M1 et M2 restent lisibles. Les points de récupération M2 sont convertis à l’export en conservant leurs données. Les nouveaux points incluent le chevauchement et la provenance des dates. La révision utilisée pour l’aperçu de restauration inclut ces champs. [Format de sauvegarde](../format-sauvegarde.md)

La limite est de **4 Mio**, avec un avertissement à **3 Mio**. Les lectures sont bornées et les fichiers excessifs sont rejetés. Les ajouts qui feraient dépasser le budget d’écriture, déduction faite de 64 Kio de marge, sont annulés. Les corrections qui réduisent la taille restent possibles.

## Tests

Les 37 tests existants sont conservés. Les 5 scénarios supplémentaires incluent le cas à 90 % de fécondation, la validation des dates et du même jour, les retraits **Autre moment**, la conservation d’un point de récupération M2 et le refus transactionnel d’un ajout qui dépasserait le budget. Les tests d’intégration utilisent de vrais fichiers SQLite.

TypeScript, ESLint, la vérification des icônes et les **42 tests** passent sur le commit du code M2R. [Exécution GitHub Actions](https://github.com/Ayota-Daniel/Eier/actions/runs/49164138383)

## Recette Android

La recette utilise une copie isolée du profil Android 11 x86_64 de M2 et des données fictives, hors connexion. L’installation signée de M2R par-dessus M2 a fait passer SQLite du schéma 2 au schéma 3. La comparaison des lignes confirme la conservation des vagues, des dates, des rappels, des résultats, des exclusions, de l’observation et du point de récupération existant. L’exclusion historique `unfertilized` conserve son identifiant et sa catégorie, avec un chevauchement `NULL`. Un fichier de **4 194 305 octets** a été refusé par le sélecteur d’Eier, avec le message de limite à 4 Mio.

L’application a affiché **90 % de fécondation, 85 œufs restants et 0 restant à classer** pour le scénario de référence. En vidant le chevauchement via la correction d’exclusion, le restant à classer est devenu inconnu et les deux premiers chiffres sont restés identiques. Elle a distingué le premier mirage enregistré du deuxième mirage dont la date prévue était passée sans résultat. La mise en éclosoir et l’éclosion utilisaient le libellé de planification « Date prévue passée ».

<img src="m2r-bilan-85.png" width="290" alt="Bilan M2R avec 90 % de fécondation, 15 œufs écartés et 85 restants">

Le fichier de charge contenait **4 009 625 octets (3,82 Mio)**, deux vagues, un mirage, deux exclusions et 905 observations. Le réglage affichait l’avertissement de taille. L’export après restauration contenait le même suivi, avec les 905 observations comparées à leur source. La mesure part d’une action Android et se termine au premier relevé de l’écran attendu par UI Automator. Elle inclut cette latence d’observation. La mémoire est le RSS du processus Eier échantillonné toutes les 100 ms environ.

| Opération sur Android | Temps observé | RSS au départ | RSS maximal relevé |
| --- | ---: | ---: | ---: |
| Sélection du fichier → aperçu de restauration | 2,62 s | 207,6 Mio | 234,6 Mio |
| Confirmation du remplacement → bilan | 4,54 s | 232,6 Mio | 250,2 Mio |
| Demande d’export → sélecteur de dossiers | 2,65 s | 245,8 Mio | 262,1 Mio |
| Autorisation du dossier → export écrit et relu | 2,57 s | 235,6 Mio | 264,0 Mio |

Ces mesures caractérisent cette recette sur émulateur. Le coût peut varier avec l’appareil, le fournisseur de fichiers et le nombre d’entrées. Un historique hérité déjà au-delà de 4 Mio reste sur l’appareil et les réglages signalent qu’il dépasse la limite d’export.

## APK signé

L’APK `dist/Eier-1.4.3-M2R-7015cbe.apk` correspond au commit `7015cbe`. Son manifeste indique `app.eier.incubation`, `versionName 1.4.3` et `versionCode 13`. Le certificat correspond à celui du build M2 testé et la mise à jour par-dessus M2 a réussi.

- SHA-256 APK `507f2063ea3e6e9f3938bc221b128ec8e6d6aba22a9e0e232267be324db7d974`
- SHA-256 du certificat `ee021c8961e1116d71b0f20fecdce8dcb382ab8ba3cb28636ea447a4d9c6e55f`

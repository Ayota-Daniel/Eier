# 🥚 Eier — rappels d'incubation

Application mobile Android (React Native + Expo + TypeScript), en français, qui enregistre
**en un seul clic** les 4 étapes d'une vague d'incubation — calculées **selon l'espèce**
(poule, caille, canard, oie, dinde, faisan, autruche… 25 espèces) —, vous **prévient le matin de chaque
étape** (même sans Internet), et peut les écrire directement dans votre **Google Agenda**.

- Aucun compte à créer, aucune connexion Google dans l'appli, aucune clé API.
- Fonctionne **avec** un compte Google sur le téléphone (écriture directe + confirmation de synchro)
  **ou sans** (vagues gardées dans l'appli, exportables en fichier `.ics`).
- Eier conserve vos vagues sur votre téléphone. Vous pouvez les sauvegarder et les restaurer hors connexion. Android gère la synchronisation de l’agenda choisi.

<p align="center">
  <img src="docs/ecran-principal.png" width="200" alt="Écran principal">
  <img src="docs/choix-espece.png" width="200" alt="Choix de l'espèce">
  <img src="docs/vague-accordeon.png" width="200" alt="Vague dépliée">
  <img src="docs/menu-agenda.png" width="200" alt="Réglages : agenda">
  <img src="docs/notif-synchro.png" width="200" alt="Notification de synchro">
</p>

---

## Sommaire

1. [Ce que fait l'appli](#1-ce-que-fait-lappli)
2. [Installer / mettre à jour l'APK](#2-installer--mettre-à-jour-lapk)
3. [Utilisation pas à pas](#3-utilisation-pas-à-pas)
4. [Les Réglages (en haut à droite)](#4-les-réglages-en-haut-à-droite) et [Sauvegarde et restauration](#sauvegarde-et-restauration)
5. [Utiliser l'appli sans compte Google](#5-utiliser-lappli-sans-compte-google)
6. [Notifications](#6-notifications)
7. [Mes vagues (accordéons) et doublons](#7-mes-vagues-accordéons-et-doublons)
8. [Dépannage](#8-dépannage)
9. [Pour les développeurs](#9-pour-les-développeurs)
10. [Recompiler l'APK release](#10-recompiler-lapk-release)
11. [Personnaliser](#11-personnaliser)
12. [Structure du projet et détails techniques](#12-structure-du-projet-et-détails-techniques)
13. [Historique des versions](#13-historique-des-versions)

---

## 1. Ce que fait l'appli

Vous choisissez la date de mise en incubateur (**J0**, par défaut aujourd'hui) et
**l'espèce** incubée, puis appuyez sur **« Ajouter une vague d'incubation »**. L'appli
planifie les 4 étapes **selon l'espèce** : Mirage 1, Mirage 2, Mise en éclosoir, Éclosion.

Exemple pour une poule avec J0 = 29/11/2026 : Mirage 1 le dim. 6 déc. (J7), Mirage 2 le
dim. 13 déc. (J14), mise en éclosoir le jeu. 17 déc. (J18), éclosion le dim. 20 déc. (J21).

### Espèces prises en charge (25)

Les **12 espèces les plus incubées** (en gras ci-dessous) suivent le calendrier fourni par
l'éleveur. Quand une étape s'étale sur plusieurs jours (ex. « J5–7 »), **l'événement et le
rappel sont posés le premier jour de la fenêtre** ; la fenêtre complète est affichée dans
l'appli, dans la description de l'événement et dans la notification.

| Espèce | Mirage 1 | Mirage 2 | Éclosoir | Éclosion |
|---|---|---|---|---|
| **Poules et cailles** | | | | |
| 🐔 **Poule** | J7 | J14 | J18 | **J21** |
| 🐦 **Caille du Japon** (Coturnix) | J5–7 | J11 | J14–15 | **J17–18** |
| 🐦 Caille de Chine | J5 | J11 | J13 | **J16** (16–17) |
| 🐦 **Colin de Virginie** | J7 | J14 | J20 | **J23–24** |
| **Gibier et volailles de parc** | | | | |
| 🐦 **Faisan commun** (de Colchide) | J8 | J16 | J21 | **J23–25** |
| 🐦 Faisan doré / Lady Amherst | J8 | J15 | J20 | **J23** (22–23) |
| 🐦 **Perdrix choukar** | J7 | J14 | J20–21 | **J23–24** |
| 🐦 Perdrix rouge | J8 | J15 | J20 | **J23** (23–24) |
| 🐦 Perdrix grise | J8 | J16 | J21 | **J24** (23–25) |
| 🐦 **Pintade** | J8 | J18 | J24–25 | **J26–28** |
| 🦃 **Dinde** | J7 | J14 | J25 | **J28** |
| 🦚 **Paon** | J7 | J14 | J25 | **J28–30** |
| **Palmipèdes** | | | | |
| 🦆 **Canard commun** (Pékin, Rouen…) | J7 | J14 | J25 | **J28** |
| 🦆 Canard Call (appelant) | J9 | J18 | J24 | **J27** (26–28) |
| 🦆 Canard mandarin / carolin | J10 | J20 | J27 | **J30** (28–31) |
| 🦆 **Canard de Barbarie** | J10 | J21 | J31–32 | **J35–37** |
| 🦆 **Oie** | J10 | J20 | J25–30 | **J28–34** |
| 🦢 Cygne | J12 | J24 | J33 | **J36** (35–38) |
| **Ratites** | | | | |
| 🥚 Autruche | J14 | J28 | J39 | **J42** (41–43) |
| 🥚 Nandou | J12 | J25 | J34 | **J37** (35–42) |
| 🥚 Émeu | J17 | J33 | J47 | **J50** (48–56) |
| **Pigeons et oiseaux de cage** | | | | |
| 🕊️ **Pigeon** | J5 | J10 | J15 | **J17–18** |
| 🦜 Perruche ondulée | J5 | J12 | J15 | **J18** (17–20) |
| 🦜 Calopsitte | J5 | J13 | J17 | **J20** (18–21) |
| 🦜 Inséparable | J8 | J15 | J20 | **J23** (22–25) |

**Espèces hors calendrier éleveur** (non grasses) : la durée d'éclosion est la valeur typique
en incubateur, recoupée entre plusieurs tableaux de référence
([Mississippi State University Extension](https://extension.msstate.edu/agriculture/livestock/poultry/incubation-duration-periods),
[MSU – gibier et petites volailles](https://extension.msstate.edu/agriculture/livestock/poultry/hatchery-management-guide-for-game-bird-and-small-poultry-flock-owners),
[MSD Veterinary Manual](https://www.msdvetmanual.com/multimedia/table/approximate-incubation-periods),
[Penn State Extension](https://abe.psu.edu/programs/4-h/get-involved/teachers/embryology/teacher-resources/supporting-subject-matter/incubation/incubation-period-of-other-species)) ;
la fourchette observée est entre parenthèses. Leurs autres étapes suivent la règle de la poule :
**Mirage 1 ≈ ⅓**, **Mirage 2 ≈ ⅔**, **éclosoir 3 jours avant l'éclosion**. Adaptez-les à
votre expérience (voir §11).

> **Vagues créées avant la 1.2.1** : elles gardent les dates avec lesquelles elles ont été
> créées (ce sont celles de leurs événements d'agenda et de leurs rappels). Seules les
> nouvelles vagues utilisent le calendrier ci-dessus. Pour qu'un ancien lot suive le nouveau
> calendrier, supprimez-le (en supprimant aussi ses événements) et ajoutez-le à nouveau.

Selon l'**agenda de destination** choisi dans le Réglages ⚙ :

- **Un agenda Google** → 4 événements « journée entière » sont écrits dans l'agenda du
  téléphone, avec un rappel à 6h00 le jour même. Android les envoie vers Google Agenda et
  **l'appli vous notifie quand la synchronisation est confirmée**.
- **Sans agenda** → la vague est enregistrée dans l'appli uniquement ; vous l'exportez en
  `.ics` quand vous voulez pour l'importer vous-même dans Google Agenda.

Dans les deux cas, **l'appli vous envoie sa propre notification à 6h00 le jour de chaque
étape**, même sans Internet.

Titres des événements (espèce + date J0 comme numéro de lot) :

```
Mirage 1 · Poule (Lot 29/11/2026)
Mirage 2 · Poule (Lot 29/11/2026)
Mise en éclosoir · Poule (Lot 29/11/2026)
Éclosion · Poule (Lot 29/11/2026)
```

L'espèce est dans le titre pour distinguer deux lots démarrés le même jour (ex. poules et
cailles mises en incubateur ensemble).

---

## 2. Installer / mettre à jour l'APK

Utilisez l’APK de la version que vous souhaitez installer (Android 7.0 ou plus récent). Le nom du build M0R signé indique le milestone et le commit. Consultez le [rapport M0R](docs/reports/M0R-consolidation.md) pour retrouver le fichier de test.

1. Copiez l'APK sur le téléphone (câble USB, Google Drive, e-mail à vous-même…).
2. Ouvrez-le depuis l'application **Fichiers** (ou la notification de téléchargement).
3. Si Android le demande, **autorisez l'installation d'applications inconnues** pour l'appli
   qui ouvre le fichier. Si Play Protect avertit (« appli inconnue »), choisissez
   **Installer quand même**.
4. Appuyez sur **Installer** (ou **Mettre à jour** si une version précédente est installée).

**Mise à jour depuis une version précédente.** Installez l’APK signé avec la même clé par-dessus l’application existante. **Vos vagues sont conservées.** Les vagues créées avant la 1.2 sont considérées comme des vagues de
**poule** (seule espèce gérée jusque-là) ; celles de la 1.0 reçoivent aussi leurs notifications
du jour J au premier lancement.

> Depuis un ordinateur, avec le débogage USB, installez l’APK de test avec `adb install -r chemin/vers/Eier-1.4.3-M0R-<commit>.apk`.

---

## 3. Utilisation pas à pas

### Premier lancement

1. Android demande **l'accès à votre agenda** → *Autoriser* (ou refuser si vous voulez
   utiliser l'appli sans compte Google — voir §5).
2. Sur Android 13 et plus, Android demande l'autorisation d'**envoyer des notifications** →
   *Autoriser* (indispensable pour être prévenu le jour J).
3. Si des agendas existent, les **Réglages ⚙** s'ouvrent : choisissez votre agenda Google
   (votre adresse Gmail) ou **Sans agenda**. Ce choix est mémorisé.

### Navigation

Une barre en bas de l’écran mène aux quatre écrans principaux : **Accueil** (les actions du jour), **Vagues** (toutes vos vagues), **Stock** (les poussins disponibles) et **Statistiques**. Les **Réglages ⚙** restent en haut à droite. La touche retour d’Android ferme la page ouverte, puis revient à l’Accueil, puis quitte l’appli.

### Accueil : les actions du jour

L’Accueil affiche la date du jour, le nombre de vagues en cours et le bouton **Nouvelle incubation**. Les actions sont calculées hors connexion à partir de vos vagues et de leurs résultats enregistrés :

- **À vérifier** : une étape en retard qui reste possible (en orange), ou une information historique (mirage non renseigné alors que les éclosions ont commencé, clôture jamais faite…). Les 5 premiers retards sont affichés ; les vérifications historiques sont regroupées derrière une seule ligne à déplier. La section n’apparaît pas s’il n’y a rien à vérifier.
- **Aujourd’hui** : mirage, mise en éclosoir, surveillance des éclosions, bilan de clôture. S’il n’y a rien, un message le confirme.
- **Prochains jours** : les étapes des 7 jours suivants.

Touchez une action pour ouvrir la vague directement sur le bon formulaire. Une action disparaît seulement quand le résultat réel est enregistré : une date passée ne vaut jamais résultat. Un premier relevé d’éclosion ne termine pas l’éclosion : la surveillance continue jusqu’à la clôture. Une vague clôturée n’a plus d’action ; une vague rouverte retrouve celles qui ont encore un sens. [Rapport M4UX](docs/reports/M4UX-daily-operations.md)

**Bilan de clôture : sept jours de priorité.** Un bilan de clôture non confirmé reste prioritaire jusqu’au 7ᵉ jour après la fin de la fenêtre d’éclosion, ou après la dernière réouverture si elle est plus récente. À partir du 8ᵉ jour, il passe dans les vérifications historiques. Ce délai ne règle que l’affichage : la tâche n’est jamais supprimée, la vague n’est jamais clôturée automatiquement et aucun résultat n’est inventé.

**Mise à jour et erreurs.** Après chaque saisie, restauration ou changement de date, Eier relit vos données en une seule fois. Pendant ce court calcul, les anciennes actions restent grisées et inactives sous la mention *Mise à jour des actions du jour…*. Si la lecture échoue, l’Accueil l’indique et propose **Réessayer** ; les Statistiques et la page d’une vague font de même. [Rapport M4UXR](docs/reports/M4UXR-corrections.md)

### Ajouter une vague

Touchez **Nouvelle incubation** sur l’Accueil (ou **+** dans *Mes vagues*).

1. La date affichée en grand est **J0**. Touchez-la pour la changer ;
   « ↺ Revenir à aujourd'hui » remet la date du jour.
2. Dans la carte **Espèce**, touchez **Changer** pour choisir l'espèce. Une feuille s'ouvre
   avec les espèces **en tuiles** (l'oiseau qui sort de son œuf, et la date d'éclosion) :
   *Les plus incubées* d'abord, puis les autres. Un champ **Rechercher** (« caille », « oie »,
   accents facultatifs) et des **filtres par famille** (Poules et cailles, Gibier,
   Palmipèdes, Ratites, Pigeons et cage) aident à trouver la bonne. L'appli retient la
   dernière espèce choisie ; la carte affiche aussitôt les 4 dates prévues.
3. Sous la carte, **Heure du rappel** : l'heure à laquelle vous serez prévenu le jour de chaque
   étape **de cette vague** (6h00 par défaut, ou l'heure par défaut choisie dans les Réglages).
   Touchez-la pour en choisir une autre. Chaque vague garde son heure.
4. Indiquez le **Nombre d’œufs** si vous le connaissez, puis appuyez sur **« Ajouter la vague »**. Vous pourrez compléter la quantité plus tard.
5. Sous le bouton, une petite ligne rappelle où la vague sera enregistrée
   (ex. *Google Agenda · vous@gmail.com* ou *Sur ce téléphone uniquement*).
6. Une **feuille de confirmation** remonte du bas : les 4 dates, l'agenda utilisé, l'heure du
   rappel. **Ouvrir la vague** affiche sa page, **Retour à l’accueil** referme la création ;
   en mode sans agenda, **Exporter en .ics** est proposé directement.

### Mode sombre

Dans les **Réglages ⚙** → *Apparence* : **Automatique** (suit le réglage clair/sombre du
téléphone, par défaut), **Clair** ou **Sombre** (bruns chauds, pratique pour mirer la nuit
sans être ébloui). Le choix est mémorisé.

---

## 4. Les Réglages (en haut à droite)

Le bouton **⚙** en haut à droite ouvre les Réglages :

| Section | Élément | Rôle |
|---|---|---|
| **Agenda de destination** | Liste des agendas | Tous les agendas modifiables du téléphone, comptes **Google** en premier. Touchez-en un pour **changer de compte** ; une coche ✓ marque l'agenda actif. |
| | **Sans agenda** | Garder les vagues dans l'appli uniquement (voir §5). |
| | **Ajouter un compte Google** | Ouvre l'écran Android *Ajouter un compte*. En revenant dans Eier, le nouveau compte apparaît dans la liste. |
| | **Autoriser l'accès à l'agenda** | Affiché si l'accès a été refusé. Si vous aviez coché « Ne plus demander », l'appli propose d'ouvrir les Paramètres. |
| **Rappels** | **Heure par défaut** | L'heure proposée pour les **nouvelles** vagues (**6h00** par défaut). Les vagues existantes gardent la leur : pour en changer une, dépliez-la dans *Mes vagues* → **Modifier**. |
| | **Activer les notifications** | Affiché si les notifications sont refusées. |
| **Si les rappels n'arrivent pas** | **Tester une notification** | Une notification d'essai arrive 1 minute plus tard : fermez l'appli comme d'habitude pour vérifier qu'elle arrive. |
| | **Ne pas restreindre la batterie** | Ouvre la demande Android « Laisser l'appli toujours fonctionner en arrière-plan ? », seulement si vous touchez la ligne. Une fois accepté, la ligne affiche *Batterie : Eier n'est pas restreint*. |
| | **Démarrage automatique** | Seulement sur les téléphones qui ont cet écran (Tecno/Infinix/itel, Xiaomi, Oppo/Realme, Vivo, Huawei/Honor, OnePlus, Asus, Samsung) : autorisez-y Eier. |
| | **Garder Eier actif** | **Désactivé par défaut.** Ajoute une notification permanente (repliée, sans son) qui empêche le téléphone de fermer Eier. Voir §6. |
| **Apparence** | Automatique / Clair / Sombre | Voir « Mode sombre » ci-dessus. |
| **Sauvegarde et restauration** | **Créer une sauvegarde** et **Restaurer une sauvegarde** | Enregistre ou recharge vos données Eier dans un fichier JSON. |
| **Export agenda** | **Exporter mes vagues (.ics)** | Crée **un seul fichier** avec toutes vos vagues et ouvre le menu de partage Android. |

Changer d'agenda n'affecte que les **prochaines** vagues ; les vagues déjà ajoutées restent
dans l'agenda où elles ont été écrites.


### Sauvegarde et restauration

1. Dans **Réglages** → **Sauvegarde et restauration**, touchez **Créer une sauvegarde**. Choisissez un dossier sur le téléphone. Si Android refuse l’accès au dossier téléchargements, choisissez **Documents** ou créez un sous-dossier. Attendez la confirmation et la mise à jour de la date du dernier export.
2. Copiez le fichier `.json` en lieu sûr. Il contient vos vagues et les réglages portables **en clair**. Vous pouvez le transférer par câble ou avec une clé USB. Le fichier `.ics` reste destiné à l’agenda.
3. Pour recharger le fichier, touchez **Restaurer une sauvegarde**. Lisez la date, la version d’Eier, le nombre de vagues et celui des lots et mouvements du stock. Touchez ensuite **Remplacer** pour remplacer les vagues et le stock actuels et restaurer l’apparence, la dernière espèce et l’heure de rappel par défaut. Une sauvegarde antérieure au stock (M5) ne contient pas de stock : l’aperçu avertit alors que le stock actuel sera retiré et remis à l’état non initialisé ; le point de récupération le conserve.
4. **Exporter le point de récupération** permet de sauvegarder séparément l’état datant d’avant le dernier remplacement. Réimporter un fichier identique conserve ce point de récupération. Vous pouvez ensuite restaurer ce fichier comme une sauvegarde normale. Le point local suit l’installation d’Eier, donc exportez-le avant de désinstaller l’application.

Les vagues restaurées apparaissent **Dans l’appli**. Eier conserve le calendrier choisi dans les réglages et reprogramme ses rappels futurs avec l’heure de chaque vague. En cas d’erreur ou d’autorisation refusée, utilisez **Relancer les rappels** dans cette même section. Si les vagues ou les préférences ont changé pendant l’aperçu, rouvrez la sauvegarde pour voir un aperçu à jour.

Après la restauration ou plus tard dans **Sauvegarde et restauration**, touchez **Synchroniser avec mon calendrier** pour transférer les étapes du jour et des jours suivants. L’aperçu affiche le calendrier sélectionné, le nombre de vagues et le nombre maximal d’événements à créer. Des événements issus d’une ancienne installation peuvent encore exister. Vérifiez le calendrier avant de confirmer en cas de doute. Si un transfert est interrompu, relancez-le depuis la même section pour retrouver les événements déjà créés. Pour une étape incertaine, Eier demande une vérification manuelle avant d’autoriser une nouvelle création. Une vague dont le transfert est engagé reste liée au calendrier choisi pour cette opération.

Le fichier peut contenir jusqu’à **4 Mio**. Depuis M5, le stock y est écrit en lignes compactes : un historique de 1 009 vagues et 10 050 mouvements occupe 2,4 Mo. Les réglages affichent un avertissement à partir de **3 Mio**. Les ajouts qui laisseraient trop peu de place pour exporter sont bloqués. Consultez le [format de sauvegarde](docs/format-sauvegarde.md) et un [exemple fictif](docs/exemple-sauvegarde.eier.json).

Après l’installation du build **M1**, la première ouverture transfère automatiquement les données locales vers SQLite. Les vagues, le calendrier choisi et les réglages restent disponibles. Si Eier affiche une erreur de stockage, fermez puis rouvrez l’application. Si elle persiste, gardez l’application installée pour préserver les données de récupération. Les fichiers de sauvegarde des versions précédentes restent utilisables. [Rapport technique M1](docs/reports/M1-sqlite-migration.md)

---

## 5. Utiliser l'appli sans compte Google

Choisissez **Sans agenda** dans le Réglages ⚙ (c'est aussi le mode automatique si vous refusez
l'accès à l'agenda). Alors :

- les vagues sont enregistrées **dans l'appli** (pastille « Dans l'appli ») ;
- vous recevez quand même les **notifications du jour J** ;
- pour les mettre dans Google Agenda vous-même :
  - **une vague** : dépliez-la → **Exporter .ics** ;
  - **toutes les vagues** : Réglages ⚙ → **Exporter mes vagues (.ics)**.

Le fichier `.ics` contient des événements journée entière avec une alarme à 6h00. Ensuite :

- ouvrez-le avec **Google Agenda** s'il est proposé dans le menu de partage ;
- ou envoyez-le vers **Drive / e-mail**, puis sur ordinateur : Google Agenda → ⚙️
  **Paramètres** → **Importation et exportation** → **Importer**.

Une fois exportée, la vague affiche « · exporté .ics ».

> ⚠️ Limite de Google : à l'**import d'un .ics**, Google Agenda ignore souvent les alarmes du
> fichier et applique ses notifications par défaut pour les événements « journée entière ».
> Ce n'est pas grave : **les notifications d'Eier fonctionnent de toute façon**.

---

## 6. Notifications

Eier envoie deux types de notifications (réglables séparément dans Paramètres Android →
Applis → Eier → Notifications) :

| Canal | Quand | Exemple |
|---|---|---|
| **Rappels d'incubation** | Le jour de chaque étape, à **6h00** ou à l'heure choisie dans les Réglages | « 🔦 Mirage 1 aujourd'hui — Lot 29/11/2026 — J7 de l'incubation. » |
| **Synchronisation agenda** | Quand Google a confirmé la réception des 4 événements | « ✅ Vague synchronisée — Lot 29/11/2026 : les 4 étapes sont dans « vous@gmail.com ». » |

**Rappels du jour J (hors connexion).** Ils sont programmés dans le téléphone lui-même
(AlarmManager d'Android) au moment où vous ajoutez la vague : **aucune connexion Internet
n'est nécessaire**, l'appli n'a pas besoin d'être ouverte, et ils sont reprogrammés
automatiquement après un redémarrage. Les étapes déjà passées ne sont pas programmées.
Supprimer une vague annule ses rappels.

**Heure exacte.** Depuis la 1.3.0, Eier déclare la permission « alarmes et rappels »
(`USE_EXACT_ALARM` / `SCHEDULE_EXACT_ALARM`, accordée automatiquement à l'installation) :
Android déclenche le rappel à l'heure pile au lieu de le décaler pour économiser la batterie.
Les rappels ne sont **pas** programmés en mode « réveil » (`setAlarmClock`) : ce mode
afficherait en permanence une icône ⏰ dans la barre d'état, pour un gain faible.

**Appli fermée : pourquoi un rappel peut manquer.** Les rappels sonnent normalement appli
fermée. Mais Android **efface toutes les alarmes d'une appli « arrêtée de force »**, et
certains téléphones (Tecno/Infinix, Xiaomi, Oppo, Huawei…) le font quand on balaie l'appli
des applis récentes ou via leur « nettoyeur ». Tant que l'appli n'est pas rouverte, ses
notifications ne peuvent plus sonner. WhatsApp ou Instagram n'ont pas ce problème parce que
les constructeurs les mettent sur liste blanche, pas grâce à une technique particulière.

Eier ne demande rien d'intrusif par défaut. Il s'appuie sur ce qui marche déjà :

1. **L'agenda d'abord.** Pour une vague écrite dans l'agenda, le rappel est sonné par l'appli
   Agenda du téléphone (Google Agenda…), que les constructeurs ne ferment pas : il arrive
   **même si Eier a été fermé de force**. Les notifications d'Eier sont un complément. Pour une
   vague « dans l'appli uniquement », la confirmation conseille de l'exporter vers l'agenda.
2. **Réarmement automatique** : Eier reprogramme **tous** ses rappels à chaque ouverture et à
   chaque passage de sa tâche de fond.
3. **Détection des arrêts forcés** (Android 11+) : seulement si le téléphone a vraiment fermé
   Eier de force, un encadré « Eier a été fermé par le téléphone » s'affiche à l'ouverture
   suivante, avec un bouton **Régler**. Sur les téléphones qui ne ferment pas Eier, on ne voit
   jamais rien.
4. **Options, si besoin** (Réglages ⚙ → *Si les rappels n'arrivent pas*) : ne pas restreindre
   la batterie, démarrage automatique du constructeur, et **Garder Eier actif** (désactivé par
   défaut). Cette dernière option lance un service au premier plan qui ne fait rien d'autre
   qu'exister, avec une notification repliée « Rappels d'incubation actifs — Prochain rappel :
   Mirage 1 · Poule — dim. 13 déc. à 6h00 ». Une appli qui a un tel service n'est en général pas
   fermée par les nettoyeurs. Aucun calcul, aucun réseau, aucun réveil périodique. Une fois
   activée, elle redémarre seule après un redémarrage du téléphone ou une mise à jour d'Eier.
   Astuce complémentaire : dans les applis récentes, **verrouillez Eier** (cadenas).

**Une heure par vague.** Chaque vague a sa propre heure de rappel, choisie à l'ajout (ligne
*Heure du rappel* sous la carte Espèce). Pour la changer ensuite : ouvrez la vague → *Résumé* →
**Rappels et agenda** → **Modifier** (ou le menu ⋮ en haut à droite de la vague). Seule cette vague change : ses
notifications et le rappel de ses événements d'agenda (si l'accès à l'agenda est refusé à ce
moment-là, l'agenda est mis à jour à la prochaine ouverture qui l'autorise). L'export `.ics`
utilise l'heure de chaque vague. L'heure des Réglages n'est que la valeur proposée pour les
nouvelles vagues.

Dans le résumé de chaque vague, une ligne indique l'état : *🔔 Notification Eier à 6h00 le jour de
chaque étape à venir*, ou *🔕 Pas de notification Eier programmée* si les notifications sont
refusées (elles sont reprogrammées automatiquement dès que vous les autorisez).

**Passage de 8h à 6h (1.3.0).** À la première ouverture après la mise à jour, Eier reprogramme
les notifications des lots existants à 6h00 et met aussi à 6h00 le rappel de leurs événements
d'agenda (y compris dans Google Agenda, après synchronisation).

**Confirmation de synchro.** Quand vous ajoutez une vague dans un agenda Google, l'appli :
1. demande à Android de synchroniser **immédiatement** ce compte ;
2. surveille l'état des 4 événements : un événement est confirmé quand Google lui a attribué
   son identifiant serveur ;
3. affiche la notification « ✅ Vague synchronisée » et la pastille passe de
   « Synchro en attente » à « Synchronisé ».

La vérification se fait toutes les 5 s tant que l'appli est ouverte, à chaque retour dans
l'appli, et **en tâche de fond environ toutes les 15 minutes** quand elle est fermée (au
rythme décidé par Android). Si vous ajoutez une vague hors connexion, vous serez donc notifié
peu après le retour du réseau.

> **Double rappel ?** Pour une vague écrite dans Google Agenda, vous pouvez recevoir à 6h00
> à la fois le rappel de l'appli Google Agenda et celui d'Eier. C'est voulu : le rappel de
> l'agenda sert aussi sur vos autres appareils (ordinateur…), celui d'Eier garantit l'alerte
> sur le téléphone. Vous pouvez couper l'un des deux dans les réglages de notifications.

---

## 7. Mes vagues et page d’une vague

**Mes vagues** liste les vagues en cartes compactes : « Lot JJ/MM/AAAA », espèce, quantité initiale si elle est connue, état, **prochaine étape** (ex. *🔦 Mirage 1 · dim. 6 déc. (dans 7 j)*) et une pastille **À faire** ou **À vérifier** si une intervention est attendue. Par défaut, seules les vagues **en cours** sont affichées ; choisissez **Clôturées** ou **Toutes**. **Filtres** permet de choisir l’espèce, une année, un mois, une période ou une date J0 précise, l’ordre (plus récentes ou plus anciennes d’abord) et les seules vagues à traiter. **Rechercher** trouve une vague par espèce, date (« 03/01/2024 », « janvier 2024 »), quantité ou agenda. Les boutons **Aller à 2026 / 2025 / 2024…** sautent directement à une année, et **Haut** remonte en tête de liste. Au retour d’une vague, vous retrouvez vos filtres, votre ordre et votre position.

Touchez une carte pour ouvrir la **page de la vague** : espèce, J0, état, avancement et menu ⋮ (heure du rappel, export `.ics`, suppression), puis quatre sections :

- **Résumé** : l’action prioritaire, les étapes prévues et les résultats enregistrés, les indicateurs, les rappels et l’agenda ;
- **Incubation** : quantité initiale, mirages, exclusions, observations ;
- **Éclosion** : mise en éclosoir, éclosions, mortalité, clôture et corrections ;
- **Historique** : tout ce qui a été enregistré, dans l’ordre chronologique, avec les clôtures, réouvertures et bilans figés successifs.

Dans le résumé, la ligne de l’agenda indique l’état de synchronisation :

  | Pastille | Signification |
  |---|---|
  | ☁️✓ **Synchronisé** (vert) | Confirmé dans Google Agenda |
  | ☁️↑ **Synchro en attente** (orange) | Écrit sur le téléphone, pas encore confirmé par Google (pas de réseau ?) |
  | 📅 **Agenda du téléphone** | Écrit dans un agenda local au téléphone (pas de compte en ligne) |
  | 📱 **Dans l'appli** | Mode sans agenda |
  | 📅✕ **Retiré de l'agenda** | Les événements ont été supprimés dans l'agenda |

Une saisie commencée et non validée est retrouvée si vous quittez la page puis revenez sur la même vague. Elle est abandonnée par **Annuler**, à la validation ou à la suppression de la vague.

**Supprimer** annule les notifications de la vague. Pour une vague écrite dans un agenda, vous
choisissez entre **Supprimer de l'agenda** (les 4 événements sont effacés) ou **Garder dans
l'agenda**.

**Doublons** : si un lot de la même espèce existe déjà à la date J0 choisie, l'appli demande
confirmation au moment d'appuyer sur « Ajouter la vague ».

Les vagues sont stockées sur le téléphone : elles sont effacées si vous désinstallez l'appli
ou videz ses données.

### Suivi de l’incubation

Ouvrez une vague, section **Incubation**, pour trouver son **Suivi de l’incubation**. Renseignez sa quantité initiale, puis les œufs fécondés au premier mirage et les œufs bien développés au second. Les actions apparaissent à partir de la date planifiée pour cette vague et restent disponibles ensuite. Indiquez la date réelle si vous saisissez un résultat en retard.

Utilisez **Ajouter des œufs écartés** pour les œufs effectivement retirés. Choisissez leur quantité, leur catégorie et le moment du retrait. Le bilan soustrait uniquement ces exclusions de la quantité initiale. **Consulter l’historique** affiche les résultats, les exclusions et les observations. Vous pouvez y corriger les exclusions et modifier ou supprimer les observations. Les sauvegardes JSON incluent le suivi. [Modèle et règles du suivi](docs/reports/M2-incubation-tracking.md)

Au mirage, un œuf écarté peut aussi avoir été compté dans le résultat. Si vous connaissez le chevauchement, renseignez le nombre d’œufs concernés dans l’exclusion, ou `0` si aucun. Laissez vide si vous ne savez pas. Distinguez **Non fécondé confirmé** de **Œuf clair / fécondation indéterminée**. Pour une exclusion le même jour qu’un mirage, indiquez si le retrait a eu lieu avant, pendant ou après. [Règles M2R](docs/reports/M2R-consolidation.md)

### Éclosion et clôture

Dans la vague, ouvrez la section **Éclosion**. Vous pouvez enregistrer la date et la quantité réellement mises en éclosoir, ou indiquer que vous utilisez le même équipement. Si le transfert est partiel, le bilan affiche les œufs qui n’ont pas été transférés. Précisez le groupe d’une exclusion lorsqu’un retrait pourrait concerner les œufs transférés ou ceux restés à part.

Enregistrez uniquement les **nouvelles éclosions** depuis le dernier relevé. Séparez les poussins trouvés morts au premier constat des décès constatés après un premier relevé vivant. Le journal permet de relire et corriger ces saisies.

Utilisez **Clôturer l’incubation** pour contrôler le bilan, classer les œufs non éclos qui n’ont pas déjà été retirés et confirmer la fin réelle. Si aucun poussin n’a éclos, confirmez explicitement le zéro. Une vague clôturée conserve son historique et cesse de recevoir les rappels locaux Eier. Ses événements d’agenda existants restent en place. Pour corriger le bilan, utilisez **Rouvrir l’incubation** et indiquez le motif. [Règles et recette M3](docs/reports/M3-hatching-tracking.md)

Chaque clôture fige son bilan (quantité initiale, exclusions, transfert, éclos, vivants, morts, non éclos, complétude), consultable dans l’historique de la clôture. Une réouverture ne le modifie pas et la nouvelle clôture enregistre son propre bilan. Si la fin réelle saisie était erronée, rouvrez puis touchez **Corriger la fin réelle précédente** en indiquant le motif. Un mirage ne peut pas être daté après les premières éclosions, même sans transfert renseigné. Dans le suivi, **Œufs non écartés** est un total historique qui comprend les œufs éclos. Le taux d’éclosion sur les œufs fécondés n’est définitif que si la fécondation de chaque œuf est connue au Mirage 1. [Consolidation M3R](docs/reports/M3R-consolidation.md)

---

### Statistiques

L’onglet **Statistiques** (barre du bas) a deux parties, **Production** et **Stock**. La partie Production affiche le tableau de bord de production : vagues clôturées et en cours, œufs, éclosions, poussins vivants à la clôture, puis les taux avec leur population de référence. Filtrez par mois, année, tout l’historique, période personnalisée et espèce. Une vague compte dans la production terminée à sa **date de fin réelle**. Une vague rouverte revient « en cours » jusqu’à sa nouvelle clôture. Les taux globaux additionnent numérateurs et dénominateurs : 9/10 et 50/100 donnent 59/110, soit 53,6 %. Les résultats partiels restent à part et une donnée inconnue n’est jamais comptée comme zéro. Touchez une vague de la liste pour ouvrir sa page : la liste est virtualisée, même avec un long historique, et vous la retrouvez à la même position au retour. [Rapport M4](docs/reports/M4-production-analytics.md)

### Stock de poussins

L’onglet **Stock** suit les poussins réellement disponibles, par espèce et par lot. C’est une gestion de quantités : ni prix, ni clients, ni comptabilité. [Rapport M5](docs/reports/M5-stock-management.md)

- **Production et stock restent séparés.** La production d’une vague est son bilan à la clôture (poussins vivants à la clôture). Le stock, lui, résulte des mouvements enregistrés. Exemple : 70 vivants à la clôture, puis 5 décès et 20 ventes : la production de la vague reste 70, le lot en compte 45. Les sorties et décès après la clôture ne modifient jamais les statistiques de production.
- **Initialisation.** Après la mise à jour, le stock est **non initialisé** (ce n’est pas un stock de zéro) : les anciennes incubations ne sont jamais converties en stock, car leurs poussins ont pu être vendus, donnés ou être morts. Touchez **Initialiser le stock** et déclarez les poussins présents par espèce et par lot (date d’éclosion et libellé facultatifs), ou confirmez qu’il n’y en a aucun. Un lot déclaré peut être rattaché à une ancienne vague : elle ne créera alors jamais de seconde entrée.
- **Entrée automatique à la clôture.** Une fois le stock initialisé, chaque clôture crée le lot de la vague avec ses poussins vivants à la clôture, une seule fois. Zéro vivant connu : aucun lot. Nombre inconnu : rien n’est inventé, un rapprochement est signalé. Une vague dont la fin réelle précède l’activation du stock attend votre choix : l’intégrer, ou la laisser hors stock.
- **Réouverture et correction.** Rouvrir une vague ne retire aucun poussin du stock. À la nouvelle clôture, seul l’écart est enregistré (70 → 68 : ajustement de −2). Si cet écart rendrait le lot négatif parce que des sorties sont déjà enregistrées, la clôture est refusée avec une explication : corrigez d’abord les sorties erronées. Si la fin réelle corrigée précède l’entrée du lot, l’ajustement est daté de l’entrée du lot (date de régularisation) ; la vague garde sa fin réelle corrigée.
- **Fin réelle et décès après clôture.** La fin réelle ne peut pas dépasser un mouvement déjà enregistré dans le stock pour ce lot, que ce soit en la corrigeant ou en clôturant de nouveau : un décès saisi dans le stock n’est jamais déplacé vers l’incubation. Inversement, un mouvement du lot ne peut pas précéder la fin réelle.
- **Entrée, Sortie, Mortalité, Inventaire.** Chaque saisie a sa page. Une sortie se rattache toujours à un lot choisi, avec sa quantité disponible ; le stock d’un lot ne peut pas devenir négatif. Les décès avant la clôture se saisissent dans la vague, ceux d’après la clôture dans le stock (ou depuis la vague, bouton **Décès après clôture**, qui enregistre le même mouvement).
- **Inventaire physique.** Comparez la quantité théorique et la quantité comptée. L’écart devient un ajustement motivé ; l’historique des inventaires est conservé. Si vous ne savez pas répartir un écart entre plusieurs lots, il reste signalé jusqu’à sa répartition. Un ajustement annulé ne compte plus : l’écart redevient à traiter et reste signalé. Si le comptage lui-même était faux, ouvrez le rapprochement et touchez **Le comptage était faux : annuler ce constat** : le constat reste dans l’historique, marqué annulé avec votre motif, et ses ajustements sont compensés.
- **Corrections.** Un mouvement enregistré n’est jamais modifié ni supprimé : **Corriger** ajoute une écriture inverse motivée et, si besoin, la valeur juste. Le journal complet garde tout.
- **Vague liée.** Une vague dont un lot existe ne peut pas être supprimée (le journal du lot serait perdu) et son espèce ne change plus. Un lot épuisé peut être archivé ; il reste consultable. Si une correction ou un inventaire le remplit de nouveau, il est réactivé automatiquement et Eier vous le dit.
- **Écritures héritées de M5.** Après la mise à jour M5R, les quelques écritures enregistrées par M5 que les règles actuelles refuseraient sont signalées dans les rapprochements, sans être modifiées. Corrigez-les depuis le lot, ou touchez **Marquer comme vérifiée**. Un ajustement d’inventaire daté autrement que son inventaire se régularise depuis l’inventaire : **Dater du …** ou annulation du constat. [Rapport M5R](docs/reports/M5R-consolidation.md)

## 8. Dépannage

| Problème | Solution |
|---|---|
| Pas de notification quand l'appli est fermée | Enregistrez vos vagues dans l'agenda : ses rappels sonnent même si Eier est fermé. Pour les notifications d'Eier : Réglages ⚙ → *Si les rappels n'arrivent pas* → **Ne pas restreindre la batterie**, **Démarrage automatique** s'il est proposé, et si besoin **Garder Eier actif** ; verrouillez Eier dans les applis récentes. Puis **Tester une notification** et fermez l'appli : l'essai doit arriver 1 minute plus tard. Voir §6. |
| Pas de notification du tout | Paramètres → Applis → Eier → Notifications : autorisées ? Un bandeau 🔕 dans l'appli signale si les notifications sont coupées. |
| Reste en « Synchro en attente » | Vérifiez Internet et Paramètres → Comptes → Google → *Synchroniser l'agenda*. La pastille passe au vert dès que Google a reçu les événements. |
| Mon compte Google n'apparaît pas dans le menu | Réglages ⚙ → *Ajouter un compte Google*, puis vérifiez que la synchro **Agenda** est activée pour ce compte. |
| « Accès non autorisé » | Réglages ⚙ → *Autoriser l'accès à l'agenda* (ou Paramètres → Applis → Eier → Autorisations → Agenda). |
| Les événements sont sur le téléphone mais pas sur l'ordinateur | Vous avez choisi un agenda local (« Téléphone »). Choisissez l'agenda portant votre adresse Gmail dans le Réglages ⚙. |
| Doublon dans l'agenda | Dépliez la vague en trop → Supprimer → *Supprimer de l'agenda*. |

---

## 9. Pour les développeurs

### Stack

- **Expo SDK 58** (React Native 0.88, React 19.3), **TypeScript**
- **Expo Router** : routes dans `src/app/` (onglets Accueil, Vagues, Stock, Statistiques ; pages `wave/[id]`, `new` et `stock/…`). Il apporte `react-native-screens` et, comme dépendances qu’il impose, `react-native-reanimated`, `react-native-gesture-handler` et `react-native-worklets`
- `expo-calendar` : nouvelle API objet (`getCalendars`, `ExpoCalendar.get(id).createEvent`,
  `ExpoCalendarEvent.get(id).delete`), qui écrit via `CalendarContract` d'Android
- `expo-notifications` : rappels du jour J (canal *rappels*) et notification de synchro (canal *synchro*)
- `expo-background-task` + `expo-task-manager` : vérification de la synchro appli fermée (WorkManager)
- **Module natif local `modules/eier-sync`** (Kotlin) : lit `_SYNC_ID` / `DIRTY` des
  événements et déclenche `ContentResolver.requestSync` ; fiabilité des rappels : service de
  veille au premier plan (`specialUse`), relance au démarrage, exemption de batterie, écrans
  « démarrage automatique » des constructeurs, `getHistoricalProcessExitReasons` (arrêts forcés)
- `expo-file-system` (`File` / `Paths`) + `expo-sharing` : export `.ics`
- `expo-sqlite` : vagues, suivi, réglages et journaux locaux. AsyncStorage est lu lors de la migration des anciennes installations.
- `@react-native-community/datetimepicker`, `@expo/vector-icons`, `expo-haptics`,
  `react-native-safe-area-context`, `expo-splash-screen`, `expo-system-ui`, `expo-build-properties`

### Prérequis

- Node.js 22.13 ou supérieur compatible avec Expo SDK 58 et npm
- **JDK 17** (Gradle/AGP ne supportent pas les JDK très récents)
- Android SDK (platform 36, build-tools 36), installé par exemple avec Android Studio

```bash
export JAVA_HOME=/chemin/vers/jdk-17
export ANDROID_HOME=$HOME/Android/Sdk
```

### Lancer en développement

```bash
npm install
```

```bash
npx expo run:android
```

> ⚠️ **Expo Go ne suffit pas** : l'appli contient des modules natifs (agenda, module
> `eier-sync`, tâche de fond). Il faut un build de développement (`npx expo run:android`)
> sur un téléphone en débogage USB ou un émulateur.

### Vérifications

```bash
npm test
npm run typecheck
```

```bash
npm run lint
```

```bash
npx expo-doctor
```

Les tests tournent avec Node.js 22 à jour ou une version ultérieure. Le volet SQLite utilise le moteur `node:sqlite` avec des fichiers temporaires. La recette Android vérifie le module Expo natif séparément.

**Vérification automatique (GitHub Actions).** Le workflow
[`.github/workflows/verification.yml`](.github/workflows/verification.yml) se lance à chaque
push sur `main` et à chaque pull request avec `npm ci`, tests métier et SQLite, typecheck, lint (aucun
avertissement toléré), et contrôle que `src/lib/speciesIcons.ts` correspond bien aux dessins de
`tools/species-icons/`. Il ne compile pas l'APK et n'a besoin d'aucun secret. Résultat dans
l'onglet **Actions** du dépôt ; une croix rouge sur un commit indique ce qui casse.

**Versions publiées.** Les APK signés sont joints aux
[Releases GitHub](https://github.com/Ayota-Daniel/Eier/releases) (compilés en local avec
`npm run build:apk`, la clé de signature ne quitte pas l'ordinateur).

---

## 10. Recompiler l'APK release

```bash
npm run build:apk
```

Ce script régénère `android/` depuis `app.json` (`expo prebuild --clean`), compile avec Gradle
(`assembleRelease`) et copie le résultat dans `dist/Eier-<version>.apk`.

Pour un build intermédiaire, augmentez `android.versionCode` quand une mise à jour Android le nécessite et identifiez l’APK par le milestone et le commit. La version visible reste `1.4.3` jusqu’à la fin des milestones.

### Signature

L'APK est signé avec **votre propre clé** grâce à
[`plugins/withReleaseSigning.js`](plugins/withReleaseSigning.js), qui lit `keystore.properties` :

```properties
storeFile=../../eier-release.keystore
storePassword=********
keyAlias=eier
keyPassword=********
```

- `eier-release.keystore` et `keystore.properties` sont à la racine du projet.
  **Sauvegardez-les et ne les publiez jamais** (ils sont dans `.gitignore`).
- Toutes les versions doivent être signées **avec la même clé**, sinon il faut désinstaller
  l'ancienne (et perdre l'historique des vagues) pour installer la nouvelle.
- Sans `keystore.properties`, le build release est signé avec la clé de debug.

### Minification (R8)

Expo SDK 58 active la minification du build release. Les règles ProGuard nécessaires
(WorkManager/Room pour la tâche de fond, module `eier-sync`) sont déclarées dans `app.json`
via `expo-build-properties` → `android.extraProguardRules`. Sans elles, l'appli plante au
démarrage (`WorkDatabase_Impl.<init>` supprimé par R8).

---

## 11. Personnaliser

**Espèces et délais** : [`src/lib/species.ts`](src/lib/species.ts). Chaque espèce est une
ligne. `d(m1, m2, éclosoir, éclosion)` saisit les 4 jours directement, `until` donne la fin
d'une fenêtre, et `plan(durée)` applique la règle ⅓ / ⅔ / éclosion − 3. Exemples :

```ts
// Ajouter une espèce (ici le faisan vénéré, ~25 jours)
{ id: 'faisan-venere', name: 'Faisan vénéré', emoji: '🐦', group: 'Gibier et volailles de parc',
  days: plan(25), range: '24–25' },

// Jours précis, avec fenêtres (ici la caille du Japon : mirage 1 J5–7, éclosion J17–18)
{ id: 'caille-japonaise', ..., days: d(5, 11, 14, 17), until: { mirage1: 7, eclosoir: 15, eclosion: 18 } },
```

> Ne changez pas l'`id` d'une espèce existante : il est enregistré dans les vagues. Chaque
> vague mémorise aussi ses jours : modifier le catalogue ne touche que les nouvelles vagues.

Dans [`src/lib/stages.ts`](src/lib/stages.ts) :

- **Heure des rappels par défaut** : `DEFAULT_REMINDER_MINUTES = 6 * 60` (l'utilisateur la change dans les Réglages, stockée par `src/lib/settings.ts`).
- **Noms des étapes** : tableau `STAGE_DEFS`.
- **Format du titre** : fonction `eventTitle`.

Couleurs (palettes claire `LIGHT` et sombre `DARK`) et police : [`src/theme.ts`](src/theme.ts).
L'interface est en **Nunito** (fichiers dans `assets/fonts/`, licence OFL, embarqués par le
plugin `expo-font` dans `app.json`) ; utilisez `Text` / `TextInput` de
[`src/components/ui.tsx`](src/components/ui.tsx) plutôt que ceux de `react-native`.

**Icônes d'espèces** (pack « Coquille ») : dessinées par
[`tools/species-icons/species.mjs`](tools/species-icons/species.mjs) (calques de chaque oiseau,
couleur d'œuf) et peintes par `render.mjs`. Après une modification, régénérez le fichier de
l'appli : `node tools/species-icons/gen-rn.mjs src/lib/speciesIcons.ts`. Une nouvelle espèce
sans icône affiche celle de la poule.

Textes des notifications :
[`src/lib/notifications.ts`](src/lib/notifications.ts).

---

## 12. Structure du projet et détails techniques

```
eier/
├── index.ts                      # Point d'entrée : tâche de fond, puis expo-router/entry
├── app.json                      # Config Expo : nom, package app.eier.incubation, permissions, plugins
├── plugins/withReleaseSigning.js # Signature release avec votre clé
├── modules/eier-sync/            # Module natif Kotlin : synchro agenda + fiabilité des rappels
│   ├── android/src/main/AndroidManifest.xml          # Service de veille, démarrage, permissions
│   ├── android/src/main/java/app/eier/sync/EierSyncModule.kt
│   ├── android/src/main/java/app/eier/sync/KeepAliveService.kt  # Veille (service au premier plan)
│   ├── android/src/main/java/app/eier/sync/BootReceiver.kt      # Relance après redémarrage / mise à jour
│   └── index.ts
├── src/
│   ├── app/                      # Routes Expo Router : _layout (pile), (tabs)/index|waves|stock|stats, wave/[id], new, stock/…
│   ├── theme.ts                  # Palettes clair/sombre, Nunito, choix du thème mémorisé
│   ├── components/
│   │   ├── AppProvider.tsx       # État partagé : vagues, agenda, rappels, synchro, actions du jour
│   │   ├── HomeScreen.tsx        # Accueil : actions du jour
│   │   ├── WavesScreen.tsx       # Mes vagues : filtres, recherche, liste virtualisée
│   │   ├── WaveDetailScreen.tsx  # Page d'une vague : Résumé, Incubation, Éclosion, Historique
│   │   ├── NewWaveScreen.tsx     # Nouvelle incubation
│   │   ├── StatsScreen.tsx       # Statistiques : production (M4) et stock (M5)
│   │   ├── StockScreen.tsx       # Onglet Stock (M5)
│   │   ├── stock/                # Lots, détail d'un lot, journal, saisies, inventaire, initialisation (M5)
│   │   ├── AddedSheet.tsx        # Feuille de confirmation après l'ajout d'une vague
│   │   ├── SettingsSheet.tsx     # Réglages : agenda, heure de la notification, apparence, export
│   │   ├── SpeciesIcon.tsx       # Icône SVG d'une espèce (react-native-svg)
│   │   ├── SpeciesPicker.tsx     # Carte « Espèce » + feuille de choix en tuiles
│   │   ├── WaveTrackingPanel.tsx # Suivi de l'incubation (mirages, exclusions, observations)
│   │   ├── WaveHatchingPanel.tsx # Éclosion et clôture
│   │   └── ui.tsx                # Text / TextInput en Nunito
│   └── lib/
│       ├── dailyActions.ts       # Moteur des actions quotidiennes (pur, testé)
│       ├── stock.ts              # Règles du stock : journal, soldes, rapprochement, contrôle, format portable (M5)
│       ├── sqlite/stock.ts       # Dépôt SQLite du stock, transactions, contrôle ciblé et rapprochement des clôtures (M5, M5R)
│       ├── sqlite/stockRead.ts   # Lectures du stock partagées (dépôt, contrôle des écritures, migration) (M5R)
│       ├── sqlite/stockLegacy.ts # Migration 9 : reprise d'une base M5 avec signalements (M5R)
│       ├── waveFilters.ts        # Filtres, recherche et tri de Mes vagues
│       ├── species.ts            # Catalogue des 25 espèces et de leurs jours clés
│       ├── settings.ts           # Réglages mémorisés (heure de la notification)
│       ├── speciesIcons.ts       # Icônes SVG des espèces (GÉNÉRÉ par tools/species-icons)
│       ├── stages.ts             # Étapes, calcul des dates (jours civils, sans souci de fuseau)
│       ├── calendar.ts           # Permission, liste des agendas, création/suppression d'événements
│       ├── notifications.ts      # Canaux, rappels du jour J, notification de synchro
│       ├── sync.ts               # Suivi de la synchro + tâche de fond + migration des rappels
│       ├── ics.ts                # Fichier .ics (RFC 5545, VALARM), un ou plusieurs lots
│       └── storage.ts            # Agenda choisi + vagues (AsyncStorage) + migration v1.0
├── assets/                       # Icône œuf, icône adaptative, splash, icône de notification
│   └── fonts/                    # Nunito 400 → 900 (licence OFL)
├── tools/species-icons/          # Dessins des 25 oiseaux + générateur des icônes
├── docs/                         # Captures d'écran
└── dist/Eier-1.4.3.apk           # APK de test signé (non versionné dans Git)
```

**Points techniques**

- **Événements journée entière** : `CalendarContract` exige début/fin à minuit **UTC** et le
  fuseau `UTC`. Les dates sont manipulées comme des jours civils (année/mois/jour) pour éviter
  tout décalage d'un jour.
- **Rappel de l'agenda à 6h** : pour un événement journée entière, Android compte les rappels
  depuis minuit *heure locale* ; `relativeOffset = +360` (stocké `MINUTES = -360`) = 6h00 le
  jour même.
- **Détection de la synchro** : un événement est synchronisé quand `_SYNC_ID` est renseigné
  (identifiant attribué par Google) et `DIRTY = 0`. Un agenda de type `LOCAL` ne se synchronise
  jamais : la vague passe en « Agenda du téléphone ».
- **Atomicité** : si la création d'un des 4 événements échoue, ceux déjà créés sont supprimés.
- **Migrations** : les entrées 1.0 (`method: 'calendar' | 'ics'`) sont converties au
  chargement et leurs rappels programmés au premier lancement ; les vagues sans `speciesId`
  (avant 1.2) sont des vagues de poule.
- **Doublons** : une vague est un doublon si la date J0 **et** l'espèce sont identiques.
- **Permissions** : `READ_CALENDAR`, `WRITE_CALENDAR`, `POST_NOTIFICATIONS`, plus celles des
  notifications planifiées et de WorkManager (réveil, redémarrage). Les permissions de
  stockage et de superposition sont retirées (`android.blockedPermissions`).

### Tests effectués (émulateur Android 11, APK release)

Les vérifications des builds 1.4.3 figurent dans les rapports [M0](docs/reports/M0-backup-restore.md) et [M0R](docs/reports/M0R-consolidation.md).

**1.3.0**

- Mise à jour 1.2.1 → 1.3.0 par-dessus : notifications des lots existants reprogrammées à
  06:00 (vérifié dans `dumpsys alarm`, alarmes exactes `RTC_WAKEUP`), rappel des événements
  d'agenda existants passé de 480 à 360 min.
- Nouveau lot : événements avec rappel 360 min, notification « Mirage 1 aujourd'hui » reçue à
  06:00 après avance de l'horloge.
- Plus de bandeau de doublon ; espèce affichée « Poule ».
- Alarmes effacées par un arrêt forcé (`am force-stop`) → réarmées à la réouverture de l'appli
  (18 alarmes, sans doublon après plusieurs retours dans l'appli) ; notification reçue à 06:00
  appli fermée.

**1.2.1**

- Mise à jour 1.2.0 → 1.2.1 par-dessus : le lot caille créé en 1.2.0 garde ses dates
  (J6 / J11 / J14 / J17), identiques à ses événements d'agenda.
- Nouveau lot Caille du Japon : aperçu « J5–7 · J11 · J14–15 · J17–18 », événements le 4, 10,
  13 et 16 déc. (premier jour de chaque fenêtre), description « Fenêtre de J5–7 : rappel posé
  au premier jour ».

**1.2.0**

- Mise à jour 1.1.0 → 1.2.0 par-dessus : les vagues existantes sont conservées et affichées
  comme « Poule (toutes races) ».
- Choix de la caille japonaise, ajout dans un agenda : titres
  « Mirage 1 · Caille japonaise (Lot 29/11/2026) »… aux dates J6, J11, J14, J17
  (5, 10, 13 et 16 déc.) ; rappels de 8h00 programmés à ces dates.
- Aperçu des dates mis à jour selon l'espèce ; bandeau de doublon propre à l'espèce.

**1.1.0**

- Mise à jour 1.0 → 1.1.0 par-dessus : le lot existant est conservé et migré, et ses 4 rappels
  sont programmés (vérifié dans `dumpsys alarm` : 6, 13, 17 et 20 déc. à 08:00).
- Réglages ⚙ : liste des agendas (Google en premier), changement de compte, « Sans agenda »,
  export.
- Agenda de type Google : 4 événements créés (`dirty=1`), puis synchro serveur simulée
  (`_sync_id` renseigné, `dirty=0`) → notification « ✅ Vague synchronisée » et pastille
  « Synchronisé ».
- Horloge avancée au 6/12 à 07:59:50 → notification « 🔦 Mirage 1 aujourd'hui » reçue à 08:00
  sans ouvrir l'appli.
- Mode sans agenda : vague enregistrée, rappels programmés, proposition d'export.
- Accordéon : dépliage/repliage, étapes, boutons Exporter / Supprimer.

Non testé : la synchro avec un **vrai** compte Google (l'émulateur n'en a pas), et la tâche de
fond déclenchée naturellement par Android après 15 min.

---

## 13. Historique des versions

- **1.4.3 (M5R)** : consolidation du stock après revue : corrections d’inventaire initial et d’ajustements exportables, annulation motivée d’un constat d’inventaire, ajustements de production datés au plus tôt de l’entrée du lot, concordance contrôlée avec les bilans de clôture, réactivation des lots archivés remplis, fin réelle bornée par les mouvements après clôture, contrôle de chaque écriture par le validateur de l’export, reprise des bases et sauvegardes M5 avec signalements, ajustements d’inventaire datés du jour compté (ajustements redatés par M5 signalés et régularisables). Schéma SQLite 9 et modèle de sauvegarde 8 (les modèles 1 à 7 restent lisibles). [Rapport M5R](docs/reports/M5R-consolidation.md)
- **1.4.3 (M5)** : stock de poussins par espèce et par lot, journal des mouvements (entrées, sorties, mortalité, inventaires, corrections), entrée automatique et idempotente à la clôture, rapprochement des réouvertures, initialisation explicite sans stock fictif, onglet Stock et statistiques du stock distinctes de la production. Schéma SQLite 7 et modèle de sauvegarde 6 (les modèles 1 à 5 restent lisibles). [Rapport M5](docs/reports/M5-stock-management.md)
- **1.4.3 (M4UXR)** : bilan de clôture prioritaire sept jours (y compris tous œufs comptés et vague rouverte), données partagées relues en une seule lecture après chaque modification, cache de recherche invalidé, états de chargement et d’erreur avec nouvelle tentative, liste des statistiques virtualisée. Sans migration. [Rapport M4UXR](docs/reports/M4UXR-corrections.md)
- **1.4.3 (M4UX)** : navigation en trois onglets (Accueil, Vagues, Statistiques) avec Expo Router, accueil organisé autour des actions du jour, page détaillée de chaque vague en quatre sections, liste des vagues filtrable et recherchable, création dans une page dédiée. Sans migration : schéma SQLite 6 et modèle de sauvegarde 5. [Rapport M4UX](docs/reports/M4UX-daily-operations.md)
- **1.4.3 (M4R)** : écran principal en liste virtualisée (plus de plantage `TransactionTooLargeException` en arrière-plan au-delà d’environ 300 vagues), navigation vers une vague non affichée, saisies en cours conservées, liste paginée des statistiques. [Rapport M4R](docs/reports/M4R-scalability.md)
- **1.4.3 (M4)** : tableau de bord Statistiques (production terminée par date de fin réelle, vagues en cours provisoires, taux agrégés pondérés avec populations et exclusions, cinq graphiques, filtres de période et d’espèce), sans migration : schéma SQLite 6 et modèle de sauvegarde 5.
- **1.4.3 (M3R)** : indicateurs avec nature (définitive, partielle ou inconnue) et population de référence, chronologie mirages / éclosions contrôlée même sans transfert, quantités du suivi clarifiées, bilan figé à chaque clôture, correction motivée de la fin réelle, contradictions acceptées par M3 conservées comme dates historiques, schéma SQLite 6 et modèle de sauvegarde 5.
- **1.4.3 (M0R)** : aperçu de restauration protégé, point de récupération conservé lors d’un import identique, transfert facultatif et récupérable vers le calendrier choisi, et dialogues au thème d’Eier.
- **1.4.3 (M0)** : sauvegarde JSON portable, restauration avec aperçu et point de récupération, et reconstruction des rappels locaux.
- **1.4.2** : **une heure de rappel par vague** (choisie à l'ajout, modifiable dans le lot ;
  l'heure des Réglages devient l'heure par défaut) ; **fiabilité appli fermée, sans rien
  imposer** : l'agenda reste le rappel principal, détection des arrêts forcés (encadré
  seulement si le téléphone a fermé Eier), notification d'essai, et en option : batterie sans
  restriction, écran démarrage automatique du constructeur, *Garder Eier actif* (service au
  premier plan minimal, désactivé par défaut).
- **1.4.1** : bouton **Réglages ⚙** à la place du bouton agenda : on y gère l'agenda, le mode
  sombre (Automatique / Clair / Sombre) et la nouvelle **heure de la notification** réglable
  (6h00 par défaut), appliquée aux notifications et aux rappels d'agenda de toutes les vagues.
- **1.4.0** : nouvelle police **Nunito** ; **icônes dessinées pour les 25 espèces** (l'oiseau
  sort d'un œuf de la couleur de son espèce) à la place des emoji ; choix de l'espèce **en
  tuiles** avec recherche et filtres par famille ; **feuille de confirmation** après l'ajout
  d'une vague ; **mode sombre** (bouton sous le bouton agenda) ; textes secondaires et liens
  un peu plus contrastés.
- **1.3.0** : rappels à **6h00** (notifications de l'appli et rappels de l'agenda, lots
  existants compris) ; alarmes exactes ; état des notifications affiché dans chaque lot ;
  rappels réarmés à chaque ouverture (après un arrêt forcé ou une autorisation tardive) ; bandeau de doublon retiré ;
  « Poule » au lieu de « Poule (toutes races) ».
- **1.2.1** : calendrier de l'éleveur pour les 12 espèces les plus incubées (fenêtres de
  plusieurs jours affichées, rappel au premier jour) ; perdrix choukar ajoutée ; chaque vague
  mémorise ses jours ; lint ESLint configuré.
- **1.2.0** : choix de l'**espèce** (24 espèces : poules, cailles, gibier, pintade, dinde,
  paon, canards, oie, cygne, ratites, pigeon, oiseaux de cage) ; dates des mirages, de
  l'éclosoir et de l'éclosion propres à chaque espèce ; aperçu des dates avant l'ajout ;
  espèce dans les titres, notifications et l'export .ics ; dernière espèce mémorisée.
- **1.1.0** : menu agenda en haut à droite (choix/changement de compte, ajout de compte, export) ;
  mode sans compte Google ; vagues en accordéons avec prochaine étape et état de synchro ;
  notifications locales du jour J (hors connexion) ; notification de synchro Google confirmée ;
  export .ics de toutes les vagues ; migration automatique des données 1.0.
- **1.0.0** : première version (ajout de 4 événements, export .ics, historique simple).

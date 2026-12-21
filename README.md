# Statistique Réseaux

Statistiques **YouTube** et **TikTok** sur ton ordinateur, **sans clé API, sans compte, sans abonnement**.
L’app lit les pages publiques (comme un navigateur), garde un historique local et trace l’évolution.
Chaînes **Twitch** aussi (abonnés et direct), via le service tiers [decapi.me](https://decapi.me), qui voit les chaînes suivies et ton adresse IP.

**Bluesky**, **Mastodon** et les chaînes publiques **Telegram** aussi (abonnés seulement), lus sur leurs pages et API publiques, sans clé ni connexion. Instagram, X, Facebook et Threads ne sont pas ajoutés : ils exigent une connexion.

## Lancer

1. Installer [Node.js](https://nodejs.org) (version LTS, 18 ou plus). Aucune autre dépendance.
2. Double-cliquer sur **`StatsPrivees.exe`** : pas de fenêtre noire, une icône apparaît près de l’horloge et Statistique Réseaux s’ouvre **dans sa propre fenêtre**, comme une application (Edge en mode application, sinon Chrome : ni onglets ni barre d’adresse, profil séparé de ton navigateur dans `%LOCALAPPDATA%\StatsPrivees`). Relancer l’app ramène cette fenêtre au premier plan.
   - Clic droit sur l’icône : Ouvrir, Tout actualiser, Alertes, Ouvrir dans le navigateur, **Démarrer avec Windows**, Quitter.
   - Les alertes arrivent en notifications Windows, même page fermée.
   - Si le serveur plante, l’icône le relance ; son journal est dans `data/app.log`.
3. Variante avec console : `start.bat` (garder la fenêtre noire ouverte).

`StatsPrivees.exe` se recompile avec `npm run build:exe` (compilateur C# fourni avec Windows, rien à installer).

En ligne de commande : `npm start` (ou `node server.js --open`). Autre port : variable `PORT`.

### Version à envoyer : un seul fichier (`dist\StatsPrivees.exe`)

`npm run build:onefile` crée **un seul `.exe` (~34 Mo)** à envoyer à d’autres personnes : l’app, son propre Node.js et l’app Android sont dedans. Rien à installer (Windows 10/11 64 bits).

- **Au premier lancement**, l’exe se prépare tout seul dans `%LOCALAPPDATA%\StatsPrivees\app` (quelques secondes), puis s’ouvre dans sa fenêtre. Les données de la personne vont dans `%LOCALAPPDATA%\StatsPrivees\data` : l’exe peut rester dans Téléchargements ou être déplacé.
- **Tes données ne sont jamais dedans** : la personne démarre avec une app vide.
- **Nouvelle version** : envoyer le nouvel exe ; il se prépare à côté de l’ancienne version, la remplace, et garde les données.
- **Windows non signé** : à la première ouverture, Windows peut afficher « Windows a protégé votre ordinateur » › Informations complémentaires › Exécuter quand même. Certains antivirus se méfient des exe non signés qui se décompressent : c’est le cas ici (rien de caché, le code est dans ce dossier).
- **Désinstaller** : clic droit sur l’icône › décocher « Démarrer avec Windows » si coché › Quitter, puis supprimer l’exe et le dossier `%LOCALAPPDATA%\StatsPrivees`.

### Version portable (sans rien installer)

`npm run build:portable` crée `dist\StatsPrivees\` et `dist\StatsPrivees-portable.zip` (~35 Mo) : l’app, `StatsPrivees.exe` et son propre Node.js (`runtime\node.exe`). Copier le dossier ou le zip sur une clé USB ou un autre PC Windows, puis double-cliquer sur `StatsPrivees.exe` : aucun Node.js à installer.

- Tes données ne sont **jamais** mises dans la version portable : elle démarre vide, avec son propre dossier `data\` à côté de l’exe. Pour emporter tes comptes : Réglages › Sauvegarde › Télécharger, puis Importer sur la copie portable.
- Reconstruire n’efface pas le `data\` d’une copie portable déjà utilisée dans `dist\StatsPrivees\` (la quitter avant).
- Une copie par port : deux copies sur le même PC se partagent le port 4321 (la seconde ouvre simplement la première).
- Application non signée : Windows peut afficher « Windows a protégé votre ordinateur » › Informations complémentaires › Exécuter quand même.
- La version portable contient aussi l’app Android (`apk\`) et la reconstruit d’abord si les outils sont présents.

### App Android (`apk\StatsPrivees.apk`)

L’app « Statistique Réseaux » **autonome** pour téléphone Android (7 ou plus) : aucun PC nécessaire. Elle contient les mêmes écrans que la version PC (`public/`) et le moteur réécrit en Java (`android/src/`) : elle lit elle-même les réseaux et garde ses données dans son espace privé sur le téléphone.

- **Installer** : copier `apk\StatsPrivees.apk` sur le téléphone et l’ouvrir (Android demande d’autoriser l’installation depuis l’app utilisée pour l’ouvrir). Le PC peut aussi le proposer : page de connexion de l’accès téléphone › « Installer l’app Android ».
- **Données** : séparées de celles du PC. Pour reprendre tes comptes : sur le PC, Réglages › Sauvegarde › Télécharger ; dans l’app, Réglages › Sauvegarde › Importer. Les exports et sauvegardes faits dans l’app s’enregistrent où tu choisis.
- **Relevés** : pendant que l’app est ouverte (Android met en pause les apps fermées) ; à l’ouverture, les comptes en retard sont relevés.
- **Mises à jour** : `npm run build:apk` reconstruit l’APK ; sa version augmente toute seule dès que quelque chose a changé dans l’app (interface, moteur, icône). Installer la nouvelle par-dessus l’ancienne garde les données du téléphone.
- **Fonctionnement** : les écrans s’affichent dans le navigateur intégré ; le moteur (`android/src/fr/statsprivees/app/engine/`) lit, enregistre et échange sur ses propres fils d’exécution, pour ne jamais bloquer l’écran. `android/web/phone/boot.js` et `EngineHost.java` font passer les demandes de l’un à l’autre ; `scripts/phone-web.mjs` liste ce qui va dans l’APK. Une règle changée dans `src/` doit l’être aussi en Java : `test/java-engine.test.js` compare les deux moteurs. `node scripts/phone-sim.mjs` permet de tester l’app, avec son moteur Java, dans un navigateur ordinaire, sans téléphone.
- **Construire** : `npm run build:apk` utilise les outils de `tools\` (Java 17 de Microsoft, build-tools 35 et plateforme Android 35 de Google, licence du SDK Android acceptée, texte dans `tools\android-sdk-license.txt`). Pas d’Android Studio ni de Gradle.
- **Clé de signature** : `android\signing\` est créée au premier build. **À garder** (et à sauvegarder) : Android n’installe une mise à jour que si elle est signée avec la même clé. Sans elle, il faut désinstaller l’app du téléphone avant d’installer la nouvelle.
- Seule permission demandée : Internet. Les liens vers YouTube ou TikTok s’ouvrent dans le navigateur (ou l’app) du téléphone.

## Ce que ça fait

- **Suivre un compte** : coller un lien (`youtube.com/@pseudo`, lien de vidéo, `tiktok.com/@pseudo`, lien court `vm.tiktok.com`) ou un `@pseudo`.
- **Tableau de bord** : abonnés, gains sur 24 h / 7 j / 30 j, mini-courbes, vue cartes ou tableau, tri et filtre.
- **Fiche compte** : courbe d’évolution (abonnés, vues ou likes totaux, vidéos), gain par jour, prévision à 30 jours, vidéos récentes avec vues, likes, commentaires, partages, favoris, engagement, vues par jour et gain sur 24 h.
- **Comparer** : jusqu’à 8 comptes, en % d’évolution ou en valeurs, avec classement.
- **Relevés manuels** : saisir des chiffres passés (par ex. depuis YouTube Studio) ou corriger un trou.
- **Exports** : CSV (séparateur `;`, s’ouvre dans Excel FR) et sauvegarde complète `.json` (import en fusion ou remplacement).
- **Actualisation automatique** : de toutes les 30 secondes (« en direct ») à une fois par jour, 6 h par défaut, à choisir dans Réglages. En direct, seuls les compteurs sont relus toutes les 30 s (une page par compte) et les vidéos toutes les 30 min ; une valeur inchangée n’ajoute pas de point, et l’historique est regroupé avec le temps (tout sur 6 h, 1 point par 10 min jusqu’à 7 jours, puis 1 par heure). Après une erreur, l’app attend au moins 5 min avant de réessayer.
- **Page à jour toute seule** : la page ouverte se redessine dès qu’un nouveau relevé arrive (vérification toutes les 30 s), sauf si tu es en train de saisir quelque chose.
- **Notes sur les courbes** : marquer un jour (« collab avec Léa », « vidéo sponsorisée ») ; un repère orange apparaît sur les courbes, avec le texte au survol.
- **Score de chaque vidéo** : vues ÷ vues d’une vidéo habituelle du compte (médiane des vidéos de plus de 48 h ; Shorts comparés aux Shorts). ×1 = habituel, ×2 = deux fois plus. Classement des 5 meilleures, colonne triable, export CSV.
- **Ce qui marche dans les titres** : question, chiffre, majuscules, emoji, longueur, hashtags… comparés avec et sans, à partir du score (dès 8 vidéos de plus de 48 h).
- **Comparer deux périodes** : cette semaine / la semaine dernière, ce mois / le mois dernier, 30 jours / les 30 d’avant, il y a un an. Toujours à durée égale.
- **Page Personnaliser** : couleur d’accent, style, clair / sombre, zoom, coins, chiffres, affichage compact.
- **Sauvegarde automatique** (Réglages › Sauvegarde) : une fois par jour ou par semaine dans un dossier choisi, avec la copie précédente. Sur PC comme sur Android (app ouverte). Un dossier synchronisé envoie les données sur internet.
- **Widgets Android** : compteur (compte au choix), liste (plus de comptes quand tu l’agrandis) et total, en 15 styles rangés par catégorie : Simples, Photo et fond d’écran, Rétro, Jeu et paliers, Formes et couleurs. Ils prennent les couleurs du thème ; toucher un compte ouvre sa fiche, la flèche relève tout. Styles : Réglages › Widgets. Ils se mettent à jour même app fermée : environ une fois par heure, les comptes dus (délai choisi dans Réglages) sont relevés. En veille, Android peut retarder.
- **État des lecteurs** (Réglages) : chaque relevé sert de test, et une fois par jour l’app lit un grand compte public (@YouTube, @tiktok). Après 3 pages illisibles de suite, une alerte « les chiffres ne s’actualisent plus » part (et une autre quand ça remarche) ; un bandeau s’affiche sur la vue d’ensemble.
- **Classement par groupe** : Mes comptes et Concurrents, gain sur 7 ou 30 jours.
- **Titres et miniatures** : chaque changement est noté, avec les vues par jour avant et après (un lien, pas une preuve).
- **Bilan de l’année** : abonnés gagnés, meilleur mois, meilleure vidéo.
- **Recherche rapide** : Ctrl+K ou le bouton loupe.
- **Mode écran** : grands compteurs en plein écran, pour un deuxième moniteur.
- **Anglais** : langue choisie dans Personnaliser. Les exports CSV et l’icône Windows restent en français.
- **Synchro PC et téléphone** (Réglages › Sauvegarde, à activer sur les deux) : le même dossier partagé sur les deux appareils. Un compte supprimé sur l’un l’est aussi sur l’autre ; les images ne voyagent pas.
- **Notifications Android** (Réglages) : records, paliers, direct Twitch. Android peut les retarder ; après un redémarrage, rouvre l’app ou garde un widget.
- **Image à partager** et **objectif de vidéos par semaine**, sur la fiche du compte.

## Données disponibles sans API

| | YouTube | TikTok |
|---|---|---|
| Abonnés | oui (arrondis par YouTube à 3 chiffres) | oui, exacts |
| Total | vues totales exactes | likes totaux exacts |
| Nombre de vidéos | oui | oui |
| Vidéos récentes | 15 dernières : vues, likes | ~10 dernières : vues, likes, commentaires, partages, favoris |

Impossible sans connexion au compte : durée de visionnage, revenus, démographie, sources de trafic.

## Confidentialité

- Par défaut, le serveur n’écoute que sur `127.0.0.1` : inaccessible depuis le réseau. Les requêtes d’autres sites sont refusées (contrôle Host/Origin).
- **Accès depuis le téléphone** (désactivé par défaut) : Réglages › « Accès depuis le téléphone », choisir un mot de passe (8 caractères min.), puis ouvrir sur le téléphone, connecté au même Wi-Fi, l’adresse affichée (`http://192.168.x.x:4321`). Au premier lancement, Windows demande d’autoriser Node.js : cocher « Réseaux privés » seulement. Toute requête venant du Wi-Fi demande le mot de passe (cookie de session 30 jours, 5 essais par minute). Depuis le téléphone, impossible de changer le mot de passe, de couper l’accès ou de toucher au démarrage Windows. Changer le mot de passe déconnecte tous les téléphones. La connexion n’est pas chiffrée (pas de HTTPS) : à réserver au Wi-Fi de la maison. Le mot de passe est stocké haché (scrypt) dans `data/auth.json`, jamais dans les sauvegardes.
- Tout est stocké dans `data/` (`db.json` + images en cache dans `data/media/`). Rien n’est envoyé ailleurs.
- Les avatars et miniatures sont téléchargés une fois et servis localement : la page ne contacte jamais YouTube ou TikTok.

## Tests

```
npm test            # tests hors ligne (parsers, stockage, calculs, API, sécurité)
npm run test:live   # vérifie en direct que YouTube et TikTok sont toujours lisibles
```

## Dépannage

- **« TikTok a renvoyé une page inattendue (captcha…) »** : trop de requêtes. Réessayer plus tard, ou décocher « détail de chaque vidéo » dans Réglages.
- **« Le port 4321 est déjà utilisé »** : l’app tourne déjà ; ouvrir `http://127.0.0.1:4321`.
- **Un compte ne s’actualise plus** : lancer `npm run test:live`. Si ça échoue, le site a changé sa page et le lecteur (`src/youtube.js` ou `src/tiktok.js`) doit être adapté.
- **Fichier `db.json` abîmé** : il est mis de côté (`db.corrupt-….json`) au démarrage, jamais écrasé.

## Structure

```
server.js            serveur HTTP local + API
src/youtube.js       lecture page /about + flux RSS
src/tiktok.js        lecture profil, profil embed, pages vidéo
src/store.js         base JSON (écriture atomique)
src/tracker.js       actualisation + planification
src/media.js         cache d’images local
public/              interface (HTML/CSS/JS sans dépendance, graphiques SVG maison)
test/                tests node:test
```

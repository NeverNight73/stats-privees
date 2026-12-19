// Texts written in French by the engine (server.js, src/, Android) are translated when shown:
// the stored data stays as it is. An unknown text is returned unchanged.
import { language } from './i18n.js';

const EXACT = {
  'La synchronisation n’est pas disponible sur cet appareil.': 'Sync is not available on this device.',
  'Un fichier de synchronisation de l’autre appareil est illisible (trop gros ?).': 'A sync file from the other device cannot be read (too big?).',
  'Content-Type application/json attendu.': 'Content-Type application/json expected.',
  'JSON invalide.': 'Invalid JSON.',
  'Objet JSON attendu.': 'JSON object expected.',
  'Écris l’idée.': 'Write the idea.',
  'Date invalide.': 'Invalid date.',
  'La date ne peut pas être dans le futur.': 'The date cannot be in the future.',
  'Date trop ancienne.': 'Date too old.',
  'Renseigne au moins une valeur.': 'Enter at least one value.',
  'Compte inconnu.': 'Unknown account.',
  'Adresse invalide.': 'Invalid address.',
  'Groupe inconnu.': 'Unknown group.',
  'Objectif invalide : indique un nombre d’abonnés.': 'Invalid goal: enter a number of followers.',
  'Indique un nombre de vidéos par semaine entre 0 et 50.': 'Enter a number of videos per week between 0 and 50.',
  'Écris la note.': 'Write the note.',
  'Note introuvable.': 'Note not found.',
  'Compte supprimé.': 'Account deleted.',
  'Point introuvable.': 'Reading not found.',
  'Ce réglage se change uniquement depuis l’ordinateur.': 'This setting can only be changed from the computer.',
  'Le diagnostic se crée depuis l’ordinateur.': 'The diagnostic is created from the computer.',
  'Réservé à cet ordinateur.': 'Only available on the computer itself.',
  'Trop de tentatives : réessaie dans une minute.': 'Too many attempts: try again in a minute.',
  'Mot de passe incorrect.': 'Wrong password.',
  'Vidéo inconnue.': 'Unknown video.',
  'Vidéo invalide': 'Invalid video',
  'Vidéo supprimée.': 'Video deleted.',
  'Idée introuvable.': 'Idea not found.',
  'Fichier de sauvegarde invalide.': 'Invalid backup file.',
  'Route inconnue.': 'Unknown route.',
  'Connexion requise.': 'Sign-in required.',
  'Erreur interne du serveur.': 'Internal server error.',
  'Le mot de passe doit faire au moins 8 caractères.': 'The password must be at least 8 characters.',
  'Mot de passe trop long.': 'Password too long.',
  'Choisis d’abord un mot de passe.': 'Choose a password first.',
  'Indique un dossier complet de cet ordinateur, par exemple C:\\Users\\moi\\Documents\\Sauvegardes.': 'Enter a full folder path on this computer, for example C:\\Users\\me\\Documents\\Backups.',
  'Choisis un dossier en dehors du dossier « data » de l’app.': 'Choose a folder outside the app’s “data” folder.',
  'Ce chemin est un fichier, pas un dossier.': 'This path is a file, not a folder.',
  'Ce dossier n’existe pas.': 'This folder does not exist.',
  'Le dossier de sauvegarde est introuvable.': 'The backup folder cannot be found.',
  'Fréquence inconnue.': 'Unknown frequency.',
  'Choisis d’abord un dossier.': 'Choose a folder first.',
  'Aucun compte à sauvegarder.': 'No account to back up.',
  'Choisis d’abord un dossier (l’accès à l’ancien n’est plus possible).': 'Choose a folder first (the previous one can no longer be accessed).',
  'Écriture impossible dans ce dossier.': 'Cannot write to this folder.',
  'Disponible uniquement sous Windows.': 'Only available on Windows.',
  'StatsPrivees.exe est introuvable dans le dossier de l’app.': 'StatsPrivees.exe was not found in the app folder.',
  'Windows a refusé de modifier le démarrage automatique.': 'Windows refused to change the automatic start.',
  'Indique un compte TikTok (lien ou @pseudo).': 'Enter a TikTok account (link or @handle).',
  'Pseudo TikTok invalide (lettres, chiffres, _ et . uniquement).': 'Invalid TikTok handle (letters, digits, _ and . only).',
  'Lien TikTok invalide.': 'Invalid TikTok link.',
  "Ce lien n'est pas un lien TikTok.": 'This is not a TikTok link.',
  'Lien TikTok non reconnu : colle le lien du profil (ex. tiktok.com/@pseudo).': 'TikTok link not recognized: paste the profile link (e.g. tiktok.com/@handle).',
  'Ce lien court TikTok ne mène pas à un profil.': 'This short TikTok link does not lead to a profile.',
  'Compte TikTok introuvable.': 'TikTok account not found.',
  'Vidéo TikTok illisible.': 'Unreadable TikTok video.',
  'TikTok a renvoyé une page inattendue (captcha ou limitation). Réessaie dans quelques minutes.': 'TikTok returned an unexpected page (captcha or rate limit). Try again in a few minutes.',
  'Plateforme inconnue.': 'Unknown platform.',
  'Indique un compte Twitch (lien ou @pseudo).': 'Enter a Twitch channel (link or @handle).',
  'Pseudo Twitch invalide (3 à 25 lettres, chiffres ou _).': 'Invalid Twitch handle (3 to 25 letters, digits or _).',
  'Lien Twitch invalide.': 'Invalid Twitch link.',
  "Ce lien n'est pas un lien Twitch.": 'This is not a Twitch link.',
  'Compte Twitch introuvable.': 'Twitch channel not found.',
  'Réponse de decapi.me illisible.': 'Unreadable answer from decapi.me.',
  'État du direct indisponible cette fois.': 'Stream status unavailable this time.',
  'Choisis YouTube ou TikTok.': 'Choose YouTube or TikTok.',
  'Choisis un réseau dans la liste.': 'Pick a network from the list.',
  'Indique un compte Bluesky (lien ou @pseudo).': 'Enter a Bluesky account (link or @handle).',
  'Pseudo Bluesky invalide (exemple : nom.bsky.social).': 'Invalid Bluesky handle (example: name.bsky.social).',
  'Lien Bluesky invalide.': 'Invalid Bluesky link.',
  "Ce lien n'est pas un lien Bluesky.": 'This is not a Bluesky link.',
  'Compte Bluesky introuvable.': 'Bluesky account not found.',
  'Réponse de Bluesky illisible.': 'Unreadable answer from Bluesky.',
  'Indique un compte Mastodon (@pseudo@serveur ou lien du profil).': 'Enter a Mastodon account (@handle@server or profile link).',
  'Écris le compte sous la forme @pseudo@serveur (exemple : @Gargron@mastodon.social).': 'Write the account as @handle@server (example: @Gargron@mastodon.social).',
  'Lien Mastodon invalide.': 'Invalid Mastodon link.',
  'Pseudo Mastodon invalide.': 'Invalid Mastodon handle.',
  'Serveur Mastodon invalide.': 'Invalid Mastodon server.',
  'Compte Mastodon introuvable.': 'Mastodon account not found.',
  'Indique une chaîne Telegram (lien ou @nom).': 'Enter a Telegram channel (link or @name).',
  'Lien Telegram invalide.': 'Invalid Telegram link.',
  "Ce lien n'est pas un lien Telegram.": 'This is not a Telegram link.',
  'Nom de chaîne Telegram invalide (5 à 32 lettres, chiffres ou _).': 'Invalid Telegram channel name (5 to 32 letters, digits or _).',
  'Chaîne Telegram introuvable (ou sans page publique).': 'Telegram channel not found (or no public page).',
  'Nombre d’abonnés Telegram illisible.': 'Unreadable Telegram subscriber count.',
  'Le site a redirigé vers une adresse refusée.': 'The site redirected to a refused address.',
  '50 vidéos suivies au maximum : arrête d’en suivre une avant d’en ajouter.': '50 tracked videos at most: stop tracking one before adding another.',
  'Cette vidéo est déjà suivie.': 'This video is already tracked.',
  'Colle le lien d’une vidéo YouTube ou TikTok.': 'Paste a link to a YouTube or TikTok video.',
  'Lien de vidéo invalide.': 'Invalid video link.',
  'Lien non reconnu : colle le lien d’une vidéo YouTube (youtube.com/watch?v=…, youtu.be/…, /shorts/…) ou TikTok (tiktok.com/@pseudo/video/…).': 'Link not recognized: paste a link to a YouTube video (youtube.com/watch?v=…, youtu.be/…, /shorts/…) or a TikTok video (tiktok.com/@handle/video/…).',
  'Ce lien court TikTok ne mène pas à une vidéo.': 'This short TikTok link does not lead to a video.',
  'Indique une chaîne YouTube (lien ou @pseudo).': 'Enter a YouTube channel (link or @handle).',
  'Pseudo YouTube invalide.': 'Invalid YouTube handle.',
  'Lien YouTube invalide.': 'Invalid YouTube link.',
  'Lien youtu.be incomplet.': 'Incomplete youtu.be link.',
  "Ce lien n'est pas un lien YouTube.": 'This is not a YouTube link.',
  'Lien YouTube non reconnu : colle le lien de la chaîne (ex. youtube.com/@pseudo).': 'YouTube link not recognized: paste the channel link (e.g. youtube.com/@handle).',
  'Référence de chaîne invalide.': 'Invalid channel reference.',
  'YouTube affiche une page de consentement cookies au lieu de la chaîne.': 'YouTube shows a cookie consent page instead of the channel.',
  'Page YouTube illisible (structure inattendue).': 'Unreadable YouTube page (unexpected structure).',
  'Chaîne YouTube introuvable.': 'YouTube channel not found.',
  'Identifiant de chaîne YouTube introuvable dans la page.': 'YouTube channel identifier not found in the page.',
  'YouTube affiche une page de consentement cookies au lieu de la vidéo.': 'YouTube shows a cookie consent page instead of the video.',
  'Page vidéo YouTube illisible (structure inattendue).': 'Unreadable YouTube video page (unexpected structure).',
  'Impossible de retrouver la chaîne de cette vidéo.': 'Could not find the channel of this video.',
  'Page introuvable (404)': 'Page not found (404)',
  'Trop de requêtes : le site limite temporairement (429)': 'Too many requests: the site is temporarily limiting (429)',
  'Accès refusé par le site (403)': 'Access denied by the site (403)',
  'Délai dépassé (site trop lent ou injoignable)': 'Timed out (site too slow or unreachable)',
  'nom du compte introuvable dans la page': 'account name not found in the page',
  'nombre d’abonnés illisible': 'unreadable follower count',
  'liste des vidéos vide': 'empty video list',
};

/** "12 345" and "2,5" (fr-FR, narrow spaces) → "12,345" and "2.5". */
const num = (s) => String(s).replace(/(\d),(\d)/g, '$1.$2').replace(/(\d)[\u00a0\u202f ](?=\d{3}(?!\d))/g, '$1,');

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "5 mars" → "March 5", "05/03/2026" → "3/5/2026". */
function frDate(s) {
  const slash = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (slash) return `${Number(slash[2])}/${Number(slash[1])}/${slash[3]}`;
  const long = /^(1er|\d{1,2}) (\S+)$/.exec(s);
  const month = long ? MONTHS.indexOf(long[2]) : -1;
  return month < 0 ? s : `${EN_MONTHS[month]} ${parseInt(long[1], 10)}`;
}

const N = '([\\d\\u00a0\\u202f ]+(?:,\\d+)?)';
const re = (source) => new RegExp(`^${source.replaceAll('{n}', N)}$`, 's');
const WHAT = { Compte: 'Account', Vidéo: 'Video' };

/** [pattern, (match) => English] ; {n} in a pattern is a French number. */
const PATTERNS = [
  [re('Fichier trop volumineux \\((.+) Mo max\\)\\.'), (m) => `File too large (${num(m[1])} MB max).`],
  [re('Idée trop longue \\((\\d+) caractères max\\.\\)\\.'), (m) => `Idea too long (${m[1]} characters max.).`],
  [re('Note trop longue \\((\\d+) caractères max\\.\\)\\.'), (m) => `Note too long (${m[1]} characters max.).`],
  [re('Valeur invalide pour « (.+) » \\(nombre entier positif attendu\\)\\.'), (m) => `Invalid value for “${{ abonnés: 'followers', 'vues totales': 'total views', 'likes totaux': 'total likes', vidéos: 'videos' }[m[1].toLowerCase()] ?? m[1]}” (positive whole number expected).`],
  [re('L’objectif doit dépasser le nombre actuel d’abonnés \\({n}\\)\\.'), (m) => `The goal must be higher than the current number of followers (${num(m[1])}).`],
  [re('(\\d+) notes au maximum : supprime d’anciennes notes\\.'), (m) => `${m[1]} notes at most: delete old notes.`],
  [re('(\\d+) idées au maximum : supprimes-en d’anciennes\\.'), (m) => `${m[1]} ideas at most: delete old ones.`],
  [re('Le nombre de comptes a fortement baissé \\((\\d+) → (\\d+)\\) : sauvegarde en pause\\. « Sauvegarder maintenant » la reprend\\.'), (m) => `The number of accounts dropped sharply (${m[1]} → ${m[2]}): backup paused. “Back up now” resumes it.`],
  [re('(Compte|Vidéo) introuvable ou banni sur TikTok\\.'), (m) => `${WHAT[m[1]]} not found or banned on TikTok.`],
  [re('(Compte|Vidéo) privée? : statistiques non publiques\\.'), (m) => `Private ${WHAT[m[1]].toLowerCase()}: statistics are not public.`],
  [re('(Compte|Vidéo) introuvable ou supprimée?\\.'), (m) => `${WHAT[m[1]]} not found or deleted.`],
  [re('TikTok a refusé la demande \\(code (.+)\\)\\.'), (m) => `TikTok refused the request (code ${m[1]}).`],
  [re('(.+) est déjà suivi\\.'), (m) => `${m[1]} is already tracked.`],
  [re('Le pseudo (.+) appartient maintenant à un autre compte\\. Supprime et rajoute le compte\\.'), (m) => `The handle ${m[1]} now belongs to another account. Delete the account and add it again.`],
  [re('Vidéo YouTube indisponible(?: : (.+))?\\.'), (m) => `YouTube video unavailable${m[1] ? `: ${m[1]}` : ''}.`],
  [re('(?:(.*) )?(\\d+) vidéo\\(s\\) sans détail \\(likes/commentaires\\) cette fois\\.'), (m) => `${m[1] ? `${translateServer(m[1])} ` : ''}${m[2]} video(s) without details (likes/comments) this time.`],
  [re('Vidéos récentes indisponibles : (.+)'), (m) => `Recent videos unavailable: ${translateServer(m[1])}`],
  [re('Le site a répondu HTTP (\\d+)'), (m) => `The site answered HTTP ${m[1]}`],
  [re('Erreur réseau : (.*)'), (m) => `Network error: ${m[1]}`],
  [re('Réponse de (\\S+) illisible : est-ce bien un serveur Mastodon \\?'), (m) => `Unreadable answer from ${m[1]}: is it really a Mastodon server?`],
  [re('(\\S+) ne laisse pas lire ses profils sans connexion\\.'), (m) => `${m[1]} does not let profiles be read without signing in.`],
  [re('Compte de référence (\\S+) : (.+)'), (m) => `Reference account ${m[1]}: ${translateServer(m[2])}`],
  [re('Base de données illisible \\((.+)\\) : (.+)\\. Rien n’a été modifié\\.'), (m) => `Unreadable database (${m[1]}): ${m[2]}. Nothing was changed.`],
];

/** One message: error, warning, reader or backup message. */
export function translateServer(text) {
  if (language() !== 'en' || typeof text !== 'string') return text;
  if (Object.hasOwn(EXACT, text)) return EXACT[text];
  for (const [pattern, make] of PATTERNS) {
    const m = pattern.exec(text);
    if (m) return make(m);
  }
  return text;
}

const TITLES = [
  [re('(.+) a passé {n} abonnés'), (m) => `${m[1]} passed ${num(m[2])} followers`],
  [re('(.+) perd des abonnés'), (m) => `${m[1]} is losing followers`],
  [re('Une vidéo de (.+) décolle'), (m) => `A video by ${m[1]} is taking off`],
  [re('Record pour (.+) : meilleure journée'), (m) => `Record for ${m[1]}: best day`],
  [re('Record pour (.+) : meilleure semaine'), (m) => `Record for ${m[1]}: best week`],
  [re('Record pour (.+) : démarrage le plus rapide'), (m) => `Record for ${m[1]}: fastest launch`],
  [re('Ta journée : (≈ )?([+−±]){n} abonnés'), (m) => `Your day: ${m[1] ?? ''}${m[2]}${num(m[3])} followers`],
  [re('Vidéo prévue aujourd’hui'), () => 'Video planned for today'],
  [re('Objectif de publication : (.+) est en retard'), (m) => `Publishing goal: ${m[1]} is behind`],
  [re('(.+) est en direct'), (m) => `${m[1]} is live`],
  [re('Les chiffres (YouTube|TikTok) s’actualisent de nouveau'), (m) => `${m[1]} figures are updating again`],
  [re('Les chiffres (YouTube|TikTok) ne s’actualisent plus'), (m) => `${m[1]} figures are no longer updating`],
  [re('Mise à jour (\\S+) disponible'), (m) => `Update ${m[1]} available`],
  [re('Objectif atteint : (.+) a {n} abonnés'), (m) => `Goal reached: ${m[1]} has ${num(m[2])} followers`],
  [re('« (.*) » a passé {n} vues'), (m) => `“${m[1]}” passed ${num(m[2])} views`],
];

const signedNumbers = (s) => s.replace(/([+−±])(\d[\d\u00a0\u202f ]*(?:,\d+)?)/g, (all, sign, n) => sign + num(n));

const BODIES = [
  [re('{n} abonnés \\(chiffre arrondi par (YouTube|Telegram)\\)\\.'), (m) => `${num(m[1])} followers (figure rounded by ${m[2]}).`],
  [re('{n} abonnés\\.'), (m) => `${num(m[1])} followers.`],
  [re('(\\d+) vidéo\\(s\\) publiée\\(s\\) cette semaine, objectif : (\\d+)\\.'), (m) => `${m[1]} video(s) published this week, goal: ${m[2]}.`],
  [re('{n} abonnés, objectif fixé le (\\S+)\\.'), (m) => `${num(m[1])} followers, goal set on ${frDate(m[2])}.`],
  [re('−{n} abonnés en 24 h \\(−{n} %\\)\\.'), (m) => `−${num(m[1])} followers in 24 h (−${num(m[2])}%).`],
  [
    re('« (.*) » : \\+{n} vues en (environ 1 h|\\d+ h)(?:, (\\d+) fois son rythme habituel)?\\.'),
    (m) => `“${m[1]}”: +${num(m[2])} views in ${m[3].replace('environ', 'about')}${m[4] ? `, ${m[4]} times its usual pace` : ''}.`,
  ],
  [re('\\+{n} abonnés aujourd’hui\\.'), (m) => `+${num(m[1])} followers today.`],
  [re('\\+{n} abonnés en 7 jours\\.'), (m) => `+${num(m[1])} followers in 7 days.`],
  [re('« (.*) » : {n} vues en 24 h\\.'), (m) => `“${m[1]}”: ${num(m[2])} views in 24 h.`],
  [re('{n} vues(, .*)?\\.'), (m) => `${num(m[1])} views${m[2] ?? ''}.`],
  [
    re('L’app relit (YouTube|TikTok) normalement(?: \\(en panne depuis le (.+)\\))?\\.'),
    (m) => `The app is reading ${m[1]} normally again${m[2] ? ` (broken since ${frDate(m[2])})` : ''}.`,
  ],
  [
    re('(YouTube|TikTok) renvoie une page que l’app ne sait plus lire \\(« (.*) »\\)\\. Si ça dure.*'),
    (m) => `${m[1]} returns a page the app can no longer read (“${translateServer(m[2])}”). If it lasts more than a day, ${m[1]} has probably changed its page: the app needs an update. Details in Settings › Reader status.`,
  ],
  [re('Ouvre Statistique Réseaux pour la télécharger\\.'), () => 'Open Statistique Réseaux to download it.'],
];

const apply = (rules, text) => {
  for (const [pattern, make] of rules) {
    const m = pattern.exec(text);
    if (m) return make(m);
  }
  return text;
};

/** { title, body } of an alert. An idea's body is the person's own text: left as written. */
export function translateAlert(alert) {
  const title = String(alert?.title ?? '');
  const body = String(alert?.body ?? '');
  if (language() !== 'en') return { title, body };
  let translated = body;
  if (alert.type === 'recap') translated = signedNumbers(body.replace(/^([+−±][\d\u00a0\u202f ]+) vues · /, '$1 views · '));
  // a stream's title and category are the streamer's own words: only the fallback is ours
  else if (alert.type === 'live') translated = body === 'Le direct vient de commencer.' ? 'The stream just started.' : body;
  else if (alert.type !== 'idea') translated = apply(BODIES, body);
  return { title: apply(TITLES, title), body: translated };
}

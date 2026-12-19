// Bluesky, Mastodon and Telegram channels: followers only, read from public pages and APIs
// that need no key and no login. Every answer is checked before it reaches the database.
import { UserError, ScrapeError, decodeEntities } from './util.js';

const BSKY_API = 'https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile';
const HANDLE_RE = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/i;
const DID_RE = /^did:(plc|web):[a-z0-9._:%-]{4,200}$/i;
const USER_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const HOST_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/i;
const TG_RE = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;
/** t.me paths that are not channel names (invites, stickers, share links...). */
const TG_RESERVED = new Set(['joinchat', 'addstickers', 'addemoji', 'addtheme', 'share', 'proxy', 'socks', 'login', 'contact', 'setlanguage', 'confirmphone', 'invoice', 'boost', 'giftcode']);

/** A public server name: never an address, "localhost" or a private suffix of this machine or network. */
const isHost = (h) => HOST_RE.test(h) && !/^\d+(\.\d+)*$/.test(h) && !/(^|\.)(localhost|local|internal|lan|home|test|invalid|example)$/i.test(h);

function urlOf(s, hosts, what) {
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    throw new UserError(`Lien ${what} invalide.`);
  }
  if (hosts && !hosts.test(url.hostname)) throw new UserError(`Ce lien n'est pas un lien ${what}.`);
  return url;
}

const count = (v) => (Number.isInteger(v) && v >= 0 && v <= 1e11 ? v : null);
const text = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
const iso = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null);

/** An https address on a given host family (or on any public server name when `hosts` is null). */
function safeUrl(url, hosts) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return (hosts ? hosts.test(u.hostname) : isHost(u.hostname)) ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * GET through the shared client, then refuse the answer if a redirect ended it outside the
 * expected site (Mastodon: any non-public server name, such as this machine or the local network).
 */
async function get(net, url, accept, hosts = null) {
  const res = await net.text(url, { headers: { accept } });
  if (res.url && !safeUrl(res.url, hosts)) throw new ScrapeError('Le site a redirigé vers une adresse refusée.');
  return res.body;
}

const stripHtml = (html) => decodeEntities(String(html ?? '').replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]*>/g, '')).trim();

// ---------- Bluesky ----------
export function parseBlueskyInput(input) {
  const s = String(input ?? '').trim();
  if (!s) throw new UserError('Indique un compte Bluesky (lien ou @pseudo).');
  let name = s.replace(/^@/, '');
  // "bsky.app" alone is a handle (the official account); with a path it is a profile link.
  if (/^https?:\/\//i.test(s) || /^((www|m)\.)?bsky\.app\//i.test(s)) {
    const url = urlOf(s, /^((www|m)\.)?bsky\.app$/i, 'Bluesky');
    const parts = url.pathname.split('/').filter(Boolean);
    name = parts[0] === 'profile' ? (parts[1] ?? '') : '';
  }
  name = name.toLowerCase();
  if (DID_RE.test(name)) return { kind: 'did', value: name };
  if (!HANDLE_RE.test(name)) throw new UserError('Pseudo Bluesky invalide (exemple : nom.bsky.social).');
  return { kind: 'handle', value: name };
}

export async function fetchBluesky(input, net) {
  const ref = typeof input === 'string' ? parseBlueskyInput(input) : input;
  let d;
  try {
    d = JSON.parse(await get(net, `${BSKY_API}?actor=${encodeURIComponent(ref.value)}`, 'application/json', /^public\.api\.bsky\.app$/i));
  } catch (err) {
    if (err instanceof SyntaxError) throw new ScrapeError('Réponse de Bluesky illisible.');
    if (err?.name === 'FetchError' && (err.status === 400 || err.status === 404)) throw new UserError('Compte Bluesky introuvable.', 404);
    throw err;
  }
  if (!d || typeof d.did !== 'string' || !DID_RE.test(d.did) || count(d.followersCount) === null) throw new ScrapeError('Réponse de Bluesky illisible.');
  const handle = typeof d.handle === 'string' && HANDLE_RE.test(d.handle) ? d.handle.toLowerCase() : null;
  return {
    platform: 'bluesky',
    key: d.did,
    // the identifier survives a change of handle
    ref: { kind: 'did', value: d.did },
    name: text(d.displayName, 100) ?? handle ?? d.did,
    handle: handle ? `@${handle}` : d.did,
    url: `https://bsky.app/profile/${handle ?? d.did}`,
    avatarUrl: typeof d.avatar === 'string' ? safeUrl(d.avatar, /^cdn\.bsky\.app$/i) : null,
    meta: { joined: iso(d.createdAt), description: text(d.description, 5000) ?? '' },
    stats: { followers: count(d.followersCount), followersApprox: false, views: null, likes: null, videos: null, following: count(d.followsCount) },
    videos: [],
    live: null,
    warning: null,
  };
}

// ---------- Mastodon ----------
export function parseMastodonInput(input) {
  const s = String(input ?? '').trim();
  if (!s) throw new UserError('Indique un compte Mastodon (@pseudo@serveur ou lien du profil).');
  let user;
  let host;
  if (/^https?:\/\//i.test(s) || /^[^@\s/]+\.[^@\s/]+\//.test(s)) {
    const url = urlOf(s, null, 'Mastodon');
    if (url.username || url.password) throw new UserError('Lien Mastodon invalide.');
    host = url.hostname.toLowerCase();
    const parts = url.pathname.split('/').filter(Boolean);
    user = parts[0]?.startsWith('@') ? parts[0].slice(1) : parts[0] === 'users' ? parts[1] : '';
    if (user?.includes('@')) [user, host] = user.split('@');
  } else {
    const m = s.replace(/^@/, '').split('@');
    if (m.length !== 2) throw new UserError('Écris le compte sous la forme @pseudo@serveur (exemple : @Gargron@mastodon.social).');
    [user, host] = m;
  }
  host = String(host ?? '').toLowerCase();
  if (!USER_RE.test(user ?? '')) throw new UserError('Pseudo Mastodon invalide.');
  if (!isHost(host)) throw new UserError('Serveur Mastodon invalide.');
  return { kind: 'acct', value: `${user}@${host}` };
}

export async function fetchMastodon(input, net) {
  const ref = typeof input === 'string' ? parseMastodonInput(input) : input;
  const [user, host] = ref.value.split('@');
  let d;
  try {
    d = JSON.parse(await get(net, `https://${host}/api/v1/accounts/lookup?acct=${encodeURIComponent(user)}`, 'application/json'));
  } catch (err) {
    if (err instanceof SyntaxError) throw new ScrapeError(`Réponse de ${host} illisible : est-ce bien un serveur Mastodon ?`);
    if (err?.name === 'FetchError' && err.status === 404) throw new UserError('Compte Mastodon introuvable.', 404);
    if (err?.name === 'FetchError' && (err.status === 401 || err.status === 403)) throw new UserError(`${host} ne laisse pas lire ses profils sans connexion.`, 403);
    throw err;
  }
  const username = typeof d?.username === 'string' && USER_RE.test(d.username) ? d.username : null;
  if (!username || count(d.followers_count) === null) throw new ScrapeError(`Réponse de ${host} illisible : est-ce bien un serveur Mastodon ?`);
  const avatar = typeof d.avatar_static === 'string' ? d.avatar_static : d.avatar;
  return {
    platform: 'mastodon',
    key: `${username.toLowerCase()}@${host}`,
    ref: { kind: 'acct', value: `${username}@${host}` },
    // plain text (not HTML) in the Mastodon API
    name: text(d.display_name, 100) ?? username,
    handle: `@${username}@${host}`,
    url: `https://${host}/@${username}`,
    avatarUrl: typeof avatar === 'string' ? safeUrl(avatar, null) : null,
    meta: { joined: iso(d.created_at), description: text(stripHtml(d.note), 5000) ?? '', privateAccount: d.locked === true },
    stats: { followers: count(d.followers_count), followersApprox: false, views: null, likes: null, videos: null, following: count(d.following_count) },
    videos: [],
    live: null,
    warning: null,
  };
}

// ---------- Telegram channels ----------
export function parseTelegramInput(input) {
  const s = String(input ?? '').trim();
  if (!s) throw new UserError('Indique une chaîne Telegram (lien ou @nom).');
  let name = s.replace(/^@/, '');
  if (/^https?:\/\//i.test(s) || /^(www\.)?(t|telegram)\.me\//i.test(s)) {
    const url = urlOf(s, /^(www\.)?(t|telegram)\.me$/i, 'Telegram');
    const parts = url.pathname.split('/').filter(Boolean);
    name = parts[0] === 's' ? (parts[1] ?? '') : (parts[0] ?? '');
  }
  if (!TG_RE.test(name) || TG_RESERVED.has(name.toLowerCase())) throw new UserError('Nom de chaîne Telegram invalide (5 à 32 lettres, chiffres ou _).');
  return { kind: 'channel', value: name.toLowerCase() };
}

/** "9.67M", "12.3K", "1 234", "108": the page rounds big numbers. */
export function parseTelegramCount(raw) {
  const s = String(raw ?? '').trim().replace(/[\s\u00a0\u202f]+(?=\d{3}\b)/g, '');
  const m = /^(\d+(?:\.\d+)?)\s*([KkMmBb])?$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] ?? '').toLowerCase()] ?? 1);
  return Number.isFinite(n) ? { value: Math.round(n), approx: Boolean(m[2]) } : null;
}

export async function fetchTelegram(input, net) {
  const ref = typeof input === 'string' ? parseTelegramInput(input) : input;
  const html = await get(net, `https://t.me/s/${encodeURIComponent(ref.value)}`, 'text/html', /^(www\.)?(t|telegram)\.me$/i);
  // A user, a bot or a missing name is sent back to the plain page, without the channel header.
  if (!html.includes('tgme_channel_info')) throw new UserError('Chaîne Telegram introuvable (ou sans page publique).', 404);
  const counters = [...html.matchAll(/<div class="tgme_channel_info_counter"><span class="counter_value">([^<]*)<\/span>\s*<span class="counter_type">([^<]*)<\/span>/g)].map((m) => [m[2].trim().toLowerCase(), m[1]]);
  const subs = counters.find(([type]) => /^(subscribers?|members?)$/.test(type));
  const n = subs ? parseTelegramCount(subs[1]) : null;
  if (!n) throw new ScrapeError('Nombre d’abonnés Telegram illisible.');
  const title = /class="tgme_channel_info_header_title"[^>]*>([\s\S]*?)<\/div>/.exec(html)?.[1];
  const desc = /class="tgme_channel_info_description"[^>]*>([\s\S]*?)<\/div>/.exec(html)?.[1];
  const image = /<meta property="og:image" content="([^"]+)"/.exec(html)?.[1];
  return {
    platform: 'telegram',
    key: ref.value,
    ref,
    name: text(stripHtml(title), 100) ?? ref.value,
    handle: `@${ref.value}`,
    url: `https://t.me/${ref.value}`,
    avatarUrl: image ? safeUrl(decodeEntities(image), /(^|\.)(telesco\.pe|cdn-telegram\.org)$/i) : null,
    meta: { description: text(stripHtml(desc), 5000) ?? '' },
    stats: { followers: n.value, followersApprox: n.approx, views: null, likes: null, videos: null, following: null },
    videos: [],
    live: null,
    warning: null,
  };
}

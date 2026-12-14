// Twitch through decapi.me, a public third-party service (no key). Plain-text answers, and
// errors such as "User not found: x" come back with HTTP 200: every answer is checked.
// Requests go one after the other and are never retried (the service allows 100 in a window).
import { UserError, ScrapeError } from './util.js';

const API = 'https://decapi.me/twitch';
const LOGIN_RE = /^[A-Za-z0-9_]{3,25}$/;
const DURATION = '\\d+ (?:year|month|week|day|hour|minute|second)s?';
const UPTIME_RE = new RegExp(`^${DURATION}(?:(?:, | and |,? )${DURATION})*$`);
const SECONDS = { year: 31536000, month: 2592000, week: 604800, day: 86400, hour: 3600, minute: 60, second: 1 };

export function parseTwitchInput(input) {
  const s = String(input ?? '').trim();
  if (!s) throw new UserError('Indique un compte Twitch (lien ou @pseudo).');
  let name = s.replace(/^@/, '');
  if (/^https?:\/\//i.test(s) || /(^|\.)twitch\.tv(\/|$)/i.test(s)) {
    let url;
    try {
      url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    } catch {
      throw new UserError('Lien Twitch invalide.');
    }
    if (!/^((www|m)\.)?twitch\.tv$/i.test(url.hostname)) throw new UserError("Ce lien n'est pas un lien Twitch.");
    name = url.pathname.split('/').filter(Boolean)[0] ?? '';
  }
  if (!LOGIN_RE.test(name)) throw new UserError('Pseudo Twitch invalide (3 à 25 lettres, chiffres ou _).');
  return { kind: 'login', value: name.toLowerCase() };
}

/** Followers: digits only. */
export function parseFollowCount(text) {
  const s = String(text ?? '').trim();
  if (/^\d{1,12}$/.test(s)) return Number(s);
  if (/user not found|no user with/i.test(s)) throw new UserError('Compte Twitch introuvable.', 404);
  throw new ScrapeError('Réponse de decapi.me illisible.');
}

/** @returns seconds since the stream started, null when offline. */
export function parseUptime(text) {
  const s = String(text ?? '').trim();
  if (/^\S+ is offline\.?$/i.test(s)) return null;
  if (!UPTIME_RE.test(s)) throw new ScrapeError('Réponse de decapi.me illisible.');
  return [...s.matchAll(/(\d+) (year|month|week|day|hour|minute|second)/g)].reduce((sum, m) => sum + Number(m[1]) * SECONDS[m[2]], 0);
}

/** Free text (title, category); null when the service answered with an error message instead. */
export function parseText(text) {
  const s = String(text ?? '').trim();
  if (!s || /^(user not found|no user with|invalid (user|channel)|an error (has )?occurred|too many requests|rate limit|error\b|\[error)/i.test(s) || /^\S+ is offline\.?$/i.test(s)) return null;
  return s.slice(0, 300);
}

/** Only Twitch's own image servers: the address comes from a third party. */
export function parseAvatar(text) {
  const s = String(text ?? '').trim();
  return /^https:\/\/static-cdn\.jtvnw\.net\/\S+$/.test(s) ? s : null;
}

/**
 * One reading: followers, then whether the channel is live; viewers, title and category only
 * when it is. A failure after the followers keeps them and leaves the live state unknown.
 * @param {{ avatar?: boolean }} [opts] avatar = also ask for the picture (once a day is enough)
 */
export async function fetchTwitch(input, net, { avatar = true, now = Date.now } = {}) {
  const ref = typeof input === 'string' ? parseTwitchInput(input) : input;
  const login = ref.value;
  const get = async (path) => (await net.text(`${API}/${path}/${encodeURIComponent(login)}`, { retries: 0, headers: { accept: 'text/plain' } })).body;

  const followers = parseFollowCount(await get('followcount'));
  let live = null;
  let warning = null;
  let avatarUrl = null;
  try {
    const seconds = parseUptime(await get('uptime'));
    const at = now();
    if (seconds === null) live = { online: false, at: new Date(at).toISOString() };
    else {
      live = { online: true, at: new Date(at).toISOString(), since: new Date(at - seconds * 1000).toISOString(), viewers: null, title: null, category: null };
      const viewers = String(await get('viewercount')).trim();
      live.viewers = /^\d{1,9}$/.test(viewers) ? Number(viewers) : null;
      live.title = parseText(await get('title'));
      live.category = parseText(await get('game'));
    }
    if (avatar) avatarUrl = parseAvatar(await get('avatar'));
  } catch {
    warning = 'État du direct indisponible cette fois.';
  }

  return {
    platform: 'twitch',
    key: login,
    ref,
    name: login,
    handle: `@${login}`,
    url: `https://www.twitch.tv/${login}`,
    avatarUrl,
    meta: {},
    stats: { followers, followersApprox: false, views: null, likes: null, videos: null, following: null },
    videos: [],
    live,
    warning,
  };
}

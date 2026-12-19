// Quick search, pure matching (no DOM): accent- and case-insensitive.
import { t as tr } from './i18n.js';

export function normalize(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/’/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

const PLATFORM = { youtube: 'YouTube', tiktok: 'TikTok', twitch: 'Twitch', bluesky: 'Bluesky', mastodon: 'Mastodon', telegram: 'Telegram' };

/** 0..3 for the name (start, word start, inside), 4 when only the other fields help, null when out. */
function score(tokens, query, name, extra) {
  const all = `${name} ${extra}`;
  if (!tokens.every((t) => all.includes(t))) return null;
  if (name.startsWith(query)) return 0;
  const words = name.split(/[^\p{L}\p{N}]+/u);
  if (tokens.every((t) => words.some((w) => w.startsWith(t)))) return 1;
  if (name.includes(query)) return 2;
  return tokens.every((t) => name.includes(t)) ? 3 : 4;
}

const KINDS = [
  {
    type: 'account',
    key: 'accounts',
    entry: (a) => ({
      label: a.name || a.handle || tr('Compte'),
      sub: [PLATFORM[a.platform], a.handle].filter(Boolean).join(' · '),
      hash: `#/compte/${encodeURIComponent(a.id)}`,
      icon: a.platform,
      extra: `${a.handle ?? ''} ${PLATFORM[a.platform] ?? ''}`,
    }),
  },
  {
    type: 'video',
    key: 'videos',
    entry: (v) => ({
      label: v.title || tr('Vidéo sans titre'),
      sub: [PLATFORM[v.platform], v.author].filter(Boolean).join(' · '),
      hash: `#/video/${encodeURIComponent(v.id)}`,
      icon: 'film',
      extra: `${v.author ?? ''} ${PLATFORM[v.platform] ?? ''}`,
    }),
  },
  {
    type: 'page',
    key: 'pages',
    entry: (p) => ({ label: p.label, sub: '', hash: p.hash, icon: p.icon || 'overview', extra: p.keywords ?? '' }),
  },
];

/**
 * @param {string} query
 * @param {{accounts?:object[], videos?:object[], pages?:{label:string,hash:string,icon?:string,keywords?:string}[]}} data
 * @returns {{type:'account'|'video'|'page', label:string, sub:string, hash:string, icon:string}[]}
 *   grouped by kind (accounts, videos, pages), best matches first inside each group.
 *   An empty query lists the pages and the first accounts.
 */
export function search(query, data, { limit = 8 } = {}) {
  const q = normalize(query).replace(/(^| )@/g, '$1');
  const tokens = q.split(' ').filter(Boolean);
  const out = [];
  for (const { type, key, entry } of KINDS) {
    if (!q && type === 'video') continue;
    const found = [];
    for (const item of data?.[key] ?? []) {
      const { extra, ...e } = entry(item);
      const s = q ? score(tokens, q, normalize(e.label), normalize(extra).replace(/(^| )@/g, '$1')) : 0;
      if (s !== null) found.push({ s, e: { type, ...e } });
    }
    found.sort((a, b) => a.s - b.s); // stable: ties keep the caller's order
    // Every page stays reachable from an empty search box.
    const max = !q && type === 'page' ? found.length : limit;
    out.push(...found.slice(0, max).map((f) => f.e));
  }
  return out;
}

// Follow one specific video (YouTube or TikTok) from its link.
import { UserError } from './util.js';
import { parseYouTubeWatch } from './youtube.js';
import { parseTikTokVideo } from './tiktok.js';

const YT_HEADERS = { cookie: 'SOCS=CAI; CONSENT=YES+1', accept: 'text/html,application/xhtml+xml' };
const TT_HEADERS = { accept: 'text/html,application/xhtml+xml' };
const ytId = (v) => (/^[\w-]{11}$/.test(v ?? '') ? v : null);

/** @returns {{platform:'youtube', videoId:string, short:boolean} | {platform:'tiktok', videoId?:string, user?:string, shortUrl?:string}} */
export function parseVideoInput(input) {
  const s = String(input ?? '').trim();
  if (!s) throw new UserError('Colle le lien d’une vidéo YouTube ou TikTok.');
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    throw new UserError('Lien de vidéo invalide.');
  }
  const host = url.hostname.toLowerCase();
  const bare = host.replace(/^(www|m|music)\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  if (bare === 'youtu.be' && ytId(parts[0])) return { platform: 'youtube', videoId: parts[0], short: false };
  if (bare === 'youtube.com') {
    if (parts[0] === 'watch' && ytId(url.searchParams.get('v'))) return { platform: 'youtube', videoId: url.searchParams.get('v'), short: false };
    if (['shorts', 'live', 'embed'].includes(parts[0]) && ytId(parts[1])) return { platform: 'youtube', videoId: parts[1], short: parts[0] === 'shorts' };
  }
  if (/(^|\.)tiktok\.com$/.test(host)) {
    const i = parts.indexOf('video');
    if (i >= 0 && /^\d{10,25}$/.test(parts[i + 1] ?? '')) {
      const at = parts.find((p) => p.startsWith('@'));
      return { platform: 'tiktok', videoId: parts[i + 1], user: at ? decodeURIComponent(at.slice(1)) : null };
    }
    if (/^(vm|vt)\.tiktok\.com$/.test(host) || parts[0] === 't') return { platform: 'tiktok', shortUrl: url.href };
  }
  throw new UserError('Lien non reconnu : colle le lien d’une vidéo YouTube (youtube.com/watch?v=…, youtu.be/…, /shorts/…) ou TikTok (tiktok.com/@pseudo/video/…).');
}

/** Read the current numbers of one video. */
export async function fetchVideo(ref, net) {
  if (ref.platform === 'tiktok' && ref.shortUrl) {
    const r = await net.text(ref.shortUrl, { headers: TT_HEADERS });
    const m = String(r.url).match(/\/@([\w.]+)\/video\/(\d+)/);
    if (!m) throw new UserError('Ce lien court TikTok ne mène pas à une vidéo.');
    ref = { platform: 'tiktok', videoId: m[2], user: m[1] };
  }
  if (ref.platform === 'youtube') {
    const { body } = await net.text(`https://www.youtube.com/watch?v=${ref.videoId}&hl=en&gl=US`, { headers: YT_HEADERS });
    const w = parseYouTubeWatch(body);
    const isShort = Boolean(ref.short) || (w.shortsEligible && (w.duration ?? 999) <= 180);
    return {
      ref: { platform: 'youtube', videoId: w.videoId, short: isShort },
      platform: 'youtube',
      videoId: w.videoId,
      url: isShort ? `https://www.youtube.com/shorts/${w.videoId}` : `https://www.youtube.com/watch?v=${w.videoId}`,
      title: w.title || 'Sans titre',
      author: w.author,
      accountKey: w.channelId,
      published: w.published,
      duration: w.duration,
      isShort,
      thumbUrl: `https://i.ytimg.com/vi/${w.videoId}/mqdefault.jpg`,
      stats: { views: w.views, likes: w.likes, comments: w.comments, shares: null, saves: null },
      commentsApprox: w.commentsApprox,
    };
  }
  const user = ref.user || 'tiktok';
  const { body } = await net.text(`https://www.tiktok.com/@${encodeURIComponent(user)}/video/${ref.videoId}`, { headers: TT_HEADERS });
  const d = parseTikTokVideo(body);
  const author = d.author || user;
  return {
    ref: { platform: 'tiktok', videoId: d.id, user: author },
    platform: 'tiktok',
    videoId: d.id,
    url: `https://www.tiktok.com/@${author}/video/${d.id}`,
    title: d.desc.trim() || '(sans description)',
    author: d.authorName || `@${author}`,
    accountKey: d.authorId,
    published: d.createdAt,
    duration: d.duration,
    isShort: false,
    thumbUrl: d.coverUrl,
    stats: d.stats,
    commentsApprox: false,
  };
}

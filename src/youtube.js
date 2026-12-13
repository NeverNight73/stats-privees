// YouTube without API key: channel "/about" page + public RSS feed.
import { parseCount } from './numbers.js';
import { UserError, ScrapeError, extractJsonAfter, findKey, decodeEntities, toInt } from './util.js';

const BASE = 'https://www.youtube.com';
// SOCS/CONSENT cookies skip the EU cookie-consent interstitial.
const HEADERS = { cookie: 'SOCS=CAI; CONSENT=YES+1', accept: 'text/html,application/xhtml+xml' };
const DATA_MARKERS = ['var ytInitialData = ', 'window["ytInitialData"] = ', 'ytInitialData = '];
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/**
 * Turn whatever the user typed into a channel reference.
 * @returns {{ kind: 'handle'|'channel'|'custom'|'user'|'video', value: string }}
 */
export function parseYouTubeInput(input) {
  const s = String(input ?? '').trim();
  if (!s) throw new UserError('Indique une chaîne YouTube (lien ou @pseudo).');
  if (/^UC[\w-]{22}$/.test(s)) return { kind: 'channel', value: s };
  const looksLikeUrl = /^https?:\/\//i.test(s) || /(^|\.)(youtube\.com|youtu\.be)(\/|$)/i.test(s);
  if (!looksLikeUrl) {
    const handle = s.replace(/^@/, '');
    if (!/^[^\s/?#&]{1,100}$/u.test(handle)) throw new UserError('Pseudo YouTube invalide.');
    return { kind: 'handle', value: handle };
  }
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    throw new UserError('Lien YouTube invalide.');
  }
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  const parts = url.pathname.split('/').filter(Boolean).map(safeDecode);
  if (host === 'youtu.be') {
    if (!parts[0]) throw new UserError('Lien youtu.be incomplet.');
    return { kind: 'video', value: parts[0] };
  }
  if (host !== 'youtube.com') throw new UserError("Ce lien n'est pas un lien YouTube.");
  if (parts[0]?.startsWith('@') && parts[0].length > 1) return { kind: 'handle', value: parts[0].slice(1) };
  if (parts[0] === 'channel' && parts[1]) return { kind: 'channel', value: parts[1] };
  if (parts[0] === 'c' && parts[1]) return { kind: 'custom', value: parts[1] };
  if (parts[0] === 'user' && parts[1]) return { kind: 'user', value: parts[1] };
  if (parts[0] === 'watch' && url.searchParams.get('v')) return { kind: 'video', value: url.searchParams.get('v') };
  if (['shorts', 'live', 'embed'].includes(parts[0]) && parts[1]) return { kind: 'video', value: parts[1] };
  if (parts.length === 1 && !['watch', 'feed', 'results', 'playlist'].includes(parts[0])) {
    return { kind: 'custom', value: parts[0] };
  }
  throw new UserError('Lien YouTube non reconnu : colle le lien de la chaîne (ex. youtube.com/@pseudo).');
}

function safeDecode(p) {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
}

export function aboutUrl(ref) {
  const v = encodeURIComponent(ref.value);
  const path = { handle: `/@${v}`, channel: `/channel/${v}`, custom: `/c/${v}`, user: `/user/${v}` }[ref.kind];
  if (!path) throw new UserError('Référence de chaîne invalide.');
  return `${BASE}${path}/about?hl=en&gl=US`;
}

function parseJoined(text) {
  const m = String(text || '').match(/([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (\d{4})/);
  if (!m) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (month === undefined) return null;
  return new Date(Date.UTC(Number(m[3]), month, Number(m[2]))).toISOString().slice(0, 10);
}

/** YouTube text fields are plain strings, {content}, {simpleText} or {runs:[{text}]} depending on the layout. */
export function textOf(v) {
  if (v == null) return null;
  if (typeof v === 'string') return v;
  if (typeof v.content === 'string') return v.content;
  if (typeof v.simpleText === 'string') return v.simpleText;
  if (Array.isArray(v.runs)) return v.runs.map((r) => r?.text ?? '').join('');
  return null;
}

/** Parse a channel page (ideally /about) into channel info + counters. */
export function parseChannelPage(html) {
  const data = extractJsonAfter(html, DATA_MARKERS);
  if (!data) {
    if (/consent\.(youtube|google)\.com/.test(html)) {
      throw new ScrapeError('YouTube affiche une page de consentement cookies au lieu de la chaîne.');
    }
    throw new ScrapeError('Page YouTube illisible (structure inattendue).');
  }
  const meta = data.metadata?.channelMetadataRenderer ?? findKey(data, 'channelMetadataRenderer');
  const about = findKey(data, 'aboutChannelViewModel');
  if (!meta && !about) throw new UserError('Chaîne YouTube introuvable.', 404);

  let subscribers = parseCount(textOf(about?.subscriberCountText));
  let videos = parseCount(textOf(about?.videoCountText));
  const views = parseCount(textOf(about?.viewCountText));
  if (!subscribers || !videos) {
    // Fallback: header rows ("528M subscribers", "1K videos").
    const header = findKey(data, 'pageHeaderViewModel');
    const texts = (header?.metadata?.contentMetadataViewModel?.metadataRows ?? [])
      .flatMap((row) => row.metadataParts ?? [])
      .map((p) => p.text?.content ?? '');
    if (!subscribers) subscribers = parseCount(texts.find((t) => /subscriber/i.test(t)));
    if (!videos) videos = parseCount(texts.find((t) => /\bvideos?\b/i.test(t)));
  }

  const channelId = about?.channelId ?? meta?.externalId ?? null;
  if (!channelId) throw new ScrapeError("Identifiant de chaîne YouTube introuvable dans la page.");
  const canonical = about?.canonicalChannelUrl ?? meta?.vanityChannelUrl ?? '';
  const handleMatch = canonical.match(/\/@([^/?#]+)/);
  const handle = handleMatch ? `@${safeDecode(handleMatch[1])}` : null;
  const thumbs = meta?.avatar?.thumbnails ?? [];

  return {
    channelId,
    name: meta?.title ?? handle ?? channelId,
    handle,
    avatarUrl: thumbs.length ? thumbs[thumbs.length - 1].url : null,
    description: about?.description ?? meta?.description ?? '',
    country: about?.country ?? null,
    joined: parseJoined(about?.joinedDateText?.content),
    subscribers,
    views,
    videos,
  };
}

/** Parse a watch page: exact views and likes, comments (rounded by YouTube), date, duration. */
export function parseYouTubeWatch(html) {
  const player = extractJsonAfter(html, ['var ytInitialPlayerResponse = ', 'ytInitialPlayerResponse = ']);
  const vd = player?.videoDetails;
  if (!vd?.videoId) {
    if (/consent\.(youtube|google)\.com/.test(html)) throw new ScrapeError('YouTube affiche une page de consentement cookies au lieu de la vidéo.');
    const ps = player?.playabilityStatus;
    if (ps?.status && ps.status !== 'OK') throw new UserError(`Vidéo YouTube indisponible${ps.reason ? ` : ${ps.reason}` : ''}.`, 404);
    throw new ScrapeError('Page vidéo YouTube illisible (structure inattendue).');
  }
  const mf = player.microformat?.playerMicroformatRenderer ?? {};
  const likes = toInt(html.match(/along with ([\d,]+) other people/)?.[1]) ?? toInt(html.match(/"likeCount":"?(\d+)/)?.[1]);
  const comments = parseCount(html.match(/"title":\{"runs":\[\{"text":"Comments"\}\]\},"contextualInfo":\{"runs":\[\{"text":"([^"]+)"\}\]\}/)?.[1]);
  const published = mf.publishDate ?? mf.uploadDate;
  return {
    videoId: vd.videoId,
    title: vd.title ?? '',
    author: vd.author ?? '',
    channelId: vd.channelId ?? null,
    views: toInt(vd.viewCount),
    likes,
    comments: comments?.value ?? null,
    commentsApprox: Boolean(comments?.approx),
    duration: toInt(vd.lengthSeconds),
    published: published && !Number.isNaN(Date.parse(published)) ? new Date(published).toISOString() : null,
    shortsEligible: /"isShortsEligible":true/.test(html),
  };
}

function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? m[1] : null;
}

/** Parse the channel RSS feed (last 15 uploads, with exact views + likes). */
export function parseYouTubeRss(xml) {
  return String(xml)
    .split('<entry>')
    .slice(1)
    .map((chunk) => chunk.split('</entry>')[0])
    .map((e) => {
      const id = tag(e, 'yt:videoId');
      const link = decodeEntities(e.match(/<link rel="alternate" href="([^"]+)"/)?.[1] ?? '');
      return {
        id,
        title: decodeEntities(tag(e, 'title') ?? '').trim(),
        url: link || `${BASE}/watch?v=${id}`,
        isShort: link.includes('/shorts/'),
        published: tag(e, 'published'),
        thumbUrl: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
        stats: {
          views: toInt(e.match(/<media:statistics views="(\d+)"/)?.[1]),
          likes: toInt(e.match(/<media:starRating count="(\d+)"/)?.[1]),
          comments: null,
          shares: null,
          saves: null,
        },
      };
    })
    .filter((v) => v.id);
}

async function channelIdFromVideo(videoId, net) {
  const { body } = await net.text(`${BASE}/watch?v=${encodeURIComponent(videoId)}&hl=en`, { headers: HEADERS });
  const player = extractJsonAfter(body, ['var ytInitialPlayerResponse = ', 'ytInitialPlayerResponse = ']);
  const cid = player?.videoDetails?.channelId ?? body.match(/"channelId":"(UC[\w-]{22})"/)?.[1];
  if (!cid) throw new UserError('Impossible de retrouver la chaîne de cette vidéo.', 404);
  return cid;
}

/**
 * Fetch everything we track for one channel.
 * @param {string | {kind: string, value: string}} input
 * @param {{ withVideos?: boolean }} [opts] withVideos=false: counters only (one request), for frequent readings.
 */
export async function fetchYouTube(input, net, { withVideos = true } = {}) {
  let ref = typeof input === 'string' ? parseYouTubeInput(input) : input;
  if (ref.kind === 'video') ref = { kind: 'channel', value: await channelIdFromVideo(ref.value, net) };

  let page;
  try {
    page = await net.text(aboutUrl(ref), { headers: HEADERS });
  } catch (err) {
    if (err.status === 404) throw new UserError('Chaîne YouTube introuvable.', 404);
    throw err;
  }
  const ch = parseChannelPage(page.body);

  let videos = [];
  let warning = null;
  if (withVideos) {
    try {
      const rss = await net.text(`${BASE}/feeds/videos.xml?channel_id=${ch.channelId}`);
      videos = parseYouTubeRss(rss.body);
    } catch (err) {
      // A channel with no uploads has no feed (404). Anything else is worth surfacing.
      if (err.status !== 404) warning = `Vidéos récentes indisponibles : ${err.message}`;
    }
  }

  return {
    platform: 'youtube',
    key: ch.channelId,
    ref: { kind: 'channel', value: ch.channelId },
    name: ch.name,
    handle: ch.handle,
    url: ch.handle ? `${BASE}/${ch.handle}` : `${BASE}/channel/${ch.channelId}`,
    avatarUrl: ch.avatarUrl,
    meta: { country: ch.country, joined: ch.joined, description: ch.description },
    stats: {
      followers: ch.subscribers?.value ?? null,
      followersApprox: ch.subscribers?.approx ?? false,
      views: ch.views?.value ?? null,
      likes: null,
      videos: ch.videos?.value ?? null,
      following: null,
    },
    videos,
    warning,
  };
}

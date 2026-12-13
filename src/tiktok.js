// TikTok without API key: public profile page, embed profile (latest videos), video pages.
import { UserError, ScrapeError, extractScriptJson, toInt, sleep } from './util.js';

const BASE = 'https://www.tiktok.com';
const HEADERS = { accept: 'text/html,application/xhtml+xml' };
const USERNAME_RE = /^[A-Za-z0-9_.]{1,24}$/;

const BLOCKED_MSG = 'TikTok a renvoyé une page inattendue (captcha ou limitation). Réessaie dans quelques minutes.';

/**
 * @returns {{ kind: 'user', value: string } | { kind: 'short', value: string }}
 */
export function parseTikTokInput(input) {
  const s = String(input ?? '').trim();
  if (!s) throw new UserError('Indique un compte TikTok (lien ou @pseudo).');
  const looksLikeUrl = /^https?:\/\//i.test(s) || /(^|\.)tiktok\.com(\/|$)/i.test(s);
  if (!looksLikeUrl) {
    const name = s.replace(/^@/, '');
    if (!USERNAME_RE.test(name)) throw new UserError('Pseudo TikTok invalide (lettres, chiffres, _ et . uniquement).');
    return { kind: 'user', value: name };
  }
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    throw new UserError('Lien TikTok invalide.');
  }
  const host = url.hostname.toLowerCase();
  if (!/(^|\.)tiktok\.com$/.test(host)) throw new UserError("Ce lien n'est pas un lien TikTok.");
  const parts = url.pathname.split('/').filter(Boolean);
  if (/^(vm|vt)\.tiktok\.com$/.test(host) || parts[0] === 't') return { kind: 'short', value: url.href };
  const at = parts.find((p) => p.startsWith('@'));
  if (at) {
    const name = decodeURIComponent(at.slice(1));
    if (USERNAME_RE.test(name)) return { kind: 'user', value: name };
  }
  throw new UserError('Lien TikTok non reconnu : colle le lien du profil (ex. tiktok.com/@pseudo).');
}

/** Resolve short links (vm.tiktok.com/...) by following the redirect. */
export async function resolveTikTokRef(ref, net) {
  if (ref.kind === 'user') return ref;
  const res = await net.text(ref.value, { headers: HEADERS });
  const m = String(res.url).match(/\/@([A-Za-z0-9_.]{1,24})/);
  if (!m) throw new UserError('Ce lien court TikTok ne mène pas à un profil.');
  return { kind: 'user', value: m[1] };
}

/** Video ids encode their creation time in the top 32 bits. */
export function tiktokIdToDate(id) {
  try {
    const secs = Number(BigInt(id) >> 32n);
    if (secs < 1_400_000_000 || secs > 4_000_000_000) return null;
    return new Date(secs * 1000).toISOString();
  } catch {
    return null;
  }
}

function scope(html) {
  return extractScriptJson(html, '__UNIVERSAL_DATA_FOR_REHYDRATION__')?.__DEFAULT_SCOPE__ ?? null;
}

function statusError(code, what) {
  if (code === 10202 || code === 10221) return new UserError(`${what} introuvable ou banni sur TikTok.`, 404);
  if (code === 10222) return new UserError(`${what} privé : statistiques non publiques.`, 403);
  if (code === 10204 || code === 10216) return new UserError(`${what} introuvable ou supprimé.`, 404);
  return new ScrapeError(`TikTok a refusé la demande (code ${code}).`);
}

export function parseTikTokProfile(html) {
  const sc = scope(html);
  if (!sc) throw new ScrapeError(BLOCKED_MSG);
  const detail = sc['webapp.user-detail'];
  if (!detail) throw new ScrapeError(BLOCKED_MSG);
  if (detail.statusCode && detail.statusCode !== 0) throw statusError(detail.statusCode, 'Compte');
  const u = detail.userInfo?.user;
  if (!u?.uniqueId) throw new UserError('Compte TikTok introuvable.', 404);
  // statsV2 carries exact numbers as strings; stats is rounded for big accounts.
  const st = { ...(detail.userInfo.stats ?? {}), ...(detail.userInfo.statsV2 ?? {}) };
  return {
    userId: String(u.id ?? ''),
    uniqueId: u.uniqueId,
    nickname: u.nickname || u.uniqueId,
    avatarUrl: u.avatarLarger || u.avatarMedium || u.avatarThumb || null,
    verified: Boolean(u.verified),
    signature: u.signature ?? '',
    privateAccount: Boolean(u.privateAccount),
    createdAt: u.createTime ? new Date(Number(u.createTime) * 1000).toISOString().slice(0, 10) : null,
    stats: {
      followers: toInt(st.followerCount),
      following: toInt(st.followingCount),
      likes: toInt(st.heartCount ?? st.heart),
      videos: toInt(st.videoCount),
    },
  };
}

/** Latest videos listed on the embeddable profile (up to ~10, views only). */
export function parseTikTokEmbedProfile(html) {
  const state = extractScriptJson(html, '__FRONTITY_CONNECT_STATE__');
  const data = state?.source?.data ?? {};
  for (const entry of Object.values(data)) {
    if (Array.isArray(entry?.videoList)) {
      return entry.videoList
        .filter((v) => v?.id && !v.privateItem)
        // originCover is the lighter variant; coverUrl can be a multi-MB full-size image.
        .map((v) => ({ id: String(v.id), desc: v.desc ?? '', coverUrl: v.originCoverUrl ?? v.coverUrl ?? null, views: toInt(v.playCount) }));
    }
  }
  return [];
}

export function parseTikTokVideo(html) {
  const sc = scope(html);
  if (!sc) throw new ScrapeError(BLOCKED_MSG);
  const detail = sc['webapp.video-detail'];
  if (!detail) throw new ScrapeError(BLOCKED_MSG);
  if (detail.statusCode && detail.statusCode !== 0) throw statusError(detail.statusCode, 'Vidéo');
  const it = detail.itemInfo?.itemStruct;
  if (!it?.id) throw new ScrapeError('Vidéo TikTok illisible.');
  const st = { ...(it.stats ?? {}), ...(it.statsV2 ?? {}) };
  return {
    id: String(it.id),
    desc: it.desc ?? '',
    createdAt: it.createTime ? new Date(Number(it.createTime) * 1000).toISOString() : tiktokIdToDate(it.id),
    duration: toInt(it.video?.duration),
    author: it.author?.uniqueId ?? null,
    authorId: it.author?.id ? String(it.author.id) : null,
    authorName: it.author?.nickname ?? null,
    // zoomCover["240"] is ~10 KB, plenty for a table thumbnail.
    coverUrl: it.video?.zoomCover?.['240'] ?? it.video?.zoomCover?.['480'] ?? it.video?.originCover ?? it.video?.cover ?? null,
    stats: {
      views: toInt(st.playCount),
      likes: toInt(st.diggCount),
      comments: toInt(st.commentCount),
      shares: toInt(st.shareCount),
      saves: toInt(st.collectCount),
    },
  };
}

/**
 * Fetch profile stats + latest videos.
 * @param {string | {kind: string, value: string}} input
 * @param {{ detailed?: boolean, delayMs?: number, withVideos?: boolean }} [opts]
 *   detailed = open each video page for likes/comments/shares;
 *   withVideos=false = profile counters only (one request), for frequent readings.
 */
export async function fetchTikTok(input, net, { detailed = true, delayMs = 700, withVideos = true } = {}) {
  const ref = await resolveTikTokRef(typeof input === 'string' ? parseTikTokInput(input) : input, net);
  const page = await net.text(`${BASE}/@${encodeURIComponent(ref.value)}?lang=en`, { headers: HEADERS });
  const prof = parseTikTokProfile(page.body);
  const user = prof.uniqueId;

  let list = [];
  let warning = null;
  if (withVideos && !prof.privateAccount) {
    try {
      const embed = await net.text(`${BASE}/embed/@${encodeURIComponent(user)}`, { headers: HEADERS });
      list = parseTikTokEmbedProfile(embed.body);
    } catch (err) {
      warning = `Vidéos récentes indisponibles : ${err.message}`;
    }
  }

  const videos = list.map((v) => ({
    id: v.id,
    title: v.desc.trim() || '(sans description)',
    url: `${BASE}/@${user}/video/${v.id}`,
    isShort: false,
    published: tiktokIdToDate(v.id),
    thumbUrl: v.coverUrl,
    duration: null,
    stats: { views: v.views, likes: null, comments: null, shares: null, saves: null },
  }));

  if (detailed) {
    let failures = 0;
    for (const v of videos) {
      await sleep(delayMs);
      try {
        const d = parseTikTokVideo((await net.text(v.url, { headers: HEADERS })).body);
        v.stats = d.stats;
        v.duration = d.duration;
        v.published = d.createdAt ?? v.published;
        if (d.coverUrl) v.thumbUrl = d.coverUrl;
      } catch {
        failures++;
        // Keep the view count from the embed list; skip the rest after repeated blocks.
        if (failures >= 3) break;
      }
    }
    if (failures) warning = [warning, `${failures} vidéo(s) sans détail (likes/commentaires) cette fois.`].filter(Boolean).join(' ');
  }

  return {
    platform: 'tiktok',
    key: prof.userId || user,
    ref: { kind: 'user', value: user },
    name: prof.nickname,
    handle: `@${user}`,
    url: `${BASE}/@${user}`,
    avatarUrl: prof.avatarUrl,
    meta: {
      verified: prof.verified,
      description: prof.signature,
      privateAccount: prof.privateAccount,
      joined: prof.createdAt,
    },
    stats: {
      followers: prof.stats.followers,
      followersApprox: false,
      views: null,
      likes: prof.stats.likes,
      videos: prof.stats.videos,
      following: prof.stats.following,
    },
    videos,
    warning,
  };
}

// Pure statistics helpers, shared by the server (Node) and the dashboard (browser).
// Snapshots are { t: ISO string, followers, views, likes, videos, following } sorted by t.

import { t as tr } from './i18n.js';

export const HOUR = 3600000;
export const DAY = 24 * HOUR;

const ms = (t) => Date.parse(t);

export function lastWith(snaps, field) {
  for (let i = snaps.length - 1; i >= 0; i--) if (snaps[i][field] != null) return snaps[i];
  return null;
}

export function firstWith(snaps, field) {
  for (const s of snaps) if (s[field] != null) return s;
  return null;
}

/** Latest snapshot with a value for `field` taken at or before `at` (ms). */
export function valueAt(snaps, field, at) {
  let found = null;
  for (const s of snaps) {
    if (ms(s.t) > at) break;
    if (s[field] != null) found = s;
  }
  return found;
}

/**
 * Change of `field` over the last `periodMs`, measured from the latest value.
 * partial = history is shorter than the period (change measured since the first point).
 * @returns {{abs:number, pct:number|null, from:string, to:string, partial:boolean} | null}
 */
export function delta(snaps, field, periodMs) {
  const last = lastWith(snaps, field);
  if (!last) return null;
  let base = valueAt(snaps, field, ms(last.t) - periodMs);
  let partial = false;
  if (!base) {
    base = firstWith(snaps, field);
    partial = true;
  }
  if (!base || base === last || ms(base.t) >= ms(last.t)) return null;
  const abs = last[field] - base[field];
  return { abs, pct: base[field] ? abs / base[field] : null, from: base.t, to: last.t, partial };
}

export function dayKey(t) {
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Last value of each calendar day (local time). */
export function dailySeries(snaps, field) {
  const map = new Map();
  for (const s of snaps) if (s[field] != null) map.set(dayKey(s.t), { day: dayKey(s.t), t: s.t, value: s[field] });
  return [...map.values()];
}

/** Gain between consecutive days of a daily series. */
export function dailyGains(series) {
  const out = [];
  for (let i = 1; i < series.length; i++) out.push({ day: series[i].day, t: series[i].t, gain: series[i].value - series[i - 1].value });
  return out;
}

/** Least-squares trend on the last `windowDays` days; projects `aheadDays` forward. */
export function forecast(snaps, field, { windowDays = 14, aheadDays = 30 } = {}) {
  const last = lastWith(snaps, field);
  if (!last) return null;
  const end = ms(last.t);
  const pts = snaps.filter((s) => s[field] != null && ms(s.t) >= end - windowDays * DAY).map((s) => [ms(s.t), s[field]]);
  if (pts.length < 2) return null;
  const span = pts[pts.length - 1][0] - pts[0][0];
  if (span < 12 * HOUR) return null;
  const n = pts.length;
  const mx = pts.reduce((a, p) => a + p[0], 0) / n;
  const my = pts.reduce((a, p) => a + p[1], 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (const [x, y] of pts) {
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) ** 2;
  }
  if (!sxx) return null;
  const slope = sxy / sxx;
  return { perDay: slope * DAY, value: Math.round(last[field] + slope * aheadDays * DAY), aheadDays };
}

/** (likes + comments + shares) / views, or null when not measurable. */
export function engagementRate(stats) {
  if (!stats || !stats.views) return null;
  const parts = [stats.likes, stats.comments, stats.shares].filter((v) => v != null);
  if (!parts.length) return null;
  return parts.reduce((a, b) => a + b, 0) / stats.views;
}

export function viewsPerDay(video, now = Date.now()) {
  if (!video?.published || video.stats?.views == null) return null;
  const age = (now - ms(video.published)) / DAY;
  if (!Number.isFinite(age)) return null;
  return video.stats.views / Math.max(age, 1);
}

/** Views gained by a video over the last `periodMs` according to its history. */
export function videoGain(video, periodMs, field = 'views') {
  return delta(video?.history ?? [], field, periodMs);
}

export function median(values) {
  const v = values.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

export function summarizeVideos(videos, now = Date.now()) {
  const withViews = videos.filter((v) => v.stats?.views != null);
  const rates = videos.map((v) => engagementRate(v.stats)).filter((r) => r != null);
  const best = withViews.reduce((b, v) => (!b || v.stats.views > b.stats.views ? v : b), null);
  const dated = videos.map((v) => ms(v.published)).filter(Number.isFinite).sort((a, b) => b - a);
  let postsPerWeek = null;
  if (dated.length >= 2) {
    const spanDays = (dated[0] - dated[dated.length - 1]) / DAY;
    if (spanDays >= 1) postsPerWeek = ((dated.length - 1) / spanDays) * 7;
  }
  return {
    count: videos.length,
    totalViews: withViews.reduce((a, v) => a + v.stats.views, 0),
    avgViews: withViews.length ? withViews.reduce((a, v) => a + v.stats.views, 0) / withViews.length : null,
    medianViews: median(withViews.map((v) => v.stats.views)),
    avgEngagement: rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null,
    best,
    postsPerWeek,
    lastPostAt: dated.length ? new Date(dated[0]).toISOString() : null,
    daysSinceLastPost: dated.length ? (now - dated[0]) / DAY : null,
  };
}

/** Platforms read for their followers only: no videos, no views, no likes. */
export const FOLLOWERS_ONLY = ['twitch', 'bluesky', 'mastodon', 'telegram'];
export const followersOnly = (platform) => FOLLOWERS_ONLY.includes(platform);

/** Main "reach" metric: total views on YouTube, total likes on TikTok; followers-only platforms have none (null). */
export function reachField(platform) {
  if (followersOnly(platform)) return null;
  return platform === 'youtube' ? 'views' : 'likes';
}

/**
 * Latest known value of every field. A partial (manual) snapshot must not hide
 * the other counters, so each field comes from the last snapshot that has it.
 */
export function latestValues(snaps) {
  if (!snaps.length) return null;
  const out = { t: snaps[snaps.length - 1].t };
  for (const f of ['followers', 'views', 'likes', 'videos', 'following']) {
    const s = lastWith(snaps, f);
    out[f] = s ? s[f] : null;
    if (f === 'followers') out.followersApprox = Boolean(s?.followersApprox);
  }
  return out;
}

/**
 * Videos seen in the latest refresh. Older ones (dropped from the public feed) keep frozen
 * numbers and would skew averages, so they are archived. Falls back to all when unknown.
 */
export function splitVideos(account, videos) {
  // Counter-only readings (every 30 s) do not touch videos: compare with the last video reading.
  const ref = account?.lastVideoRefresh ?? account?.lastRefresh;
  const current = ref ? videos.filter((v) => v.updatedAt === ref) : [];
  if (!current.length) return { current: videos, archived: [] };
  return { current, archived: videos.filter((v) => v.updatedAt !== ref) };
}

export function accountSummary(account, snaps, videos) {
  const reach = reachField(account.platform);
  const periods = { d1: DAY, d7: 7 * DAY, d30: 30 * DAY };
  const deltas = {};
  for (const field of ['followers', reach, 'videos'].filter(Boolean)) {
    deltas[field] = {};
    for (const [k, p] of Object.entries(periods)) deltas[field][k] = delta(snaps, field, p);
  }
  const spark = dailySeries(snaps, 'followers').slice(-30).map((p) => p.value);
  const vids = summarizeVideos(splitVideos(account, videos).current);
  return {
    latest: latestValues(snaps),
    snapshotCount: snaps.length,
    reachField: reach,
    deltas,
    spark,
    forecast: forecast(snaps, 'followers'),
    goal: goalProgress(account.goal, latestValues(snaps)?.followers, forecast(snaps, 'followers')?.perDay),
    videos: { ...vids, best: vids.best ? { id: vids.best.id, title: vids.best.title, views: vids.best.stats.views } : null },
  };
}

// ---------- weekly report ----------
/** Change of `field` between two moments; partial when history starts inside the window. */
function gainBetween(snaps, field, from, to) {
  const end = valueAt(snaps, field, to);
  if (!end) return null;
  let start = valueAt(snaps, field, from);
  let partial = false;
  if (!start) {
    start = snaps.find((s) => s[field] != null && Date.parse(s.t) >= from && Date.parse(s.t) <= to) ?? null;
    partial = true;
  }
  if (!start || Date.parse(start.t) > Date.parse(end.t)) return null;
  return { abs: end[field] - start[field], partial };
}

/**
 * Last 7 days vs the 7 before, per account and in total.
 * @param {{account:object, snaps:object[], videos:object[]}[]} items
 */
export function weeklyReport(items, now = Date.now()) {
  const from = now - 7 * DAY;
  const prevFrom = now - 14 * DAY;
  const rows = items.map(({ account, snaps, videos }) => {
    const reach = reachField(account.platform);
    const posted = videos.filter((v) => v.published && Date.parse(v.published) >= from && Date.parse(v.published) <= now);
    const best = posted.filter((v) => v.stats?.views != null).sort((a, b) => b.stats.views - a.stats.views)[0] ?? null;
    return {
      id: account.id,
      name: account.name,
      platform: account.platform,
      avatar: account.avatar ?? null,
      lastRefresh: account.lastRefresh ?? null,
      followers: latestValues(snaps)?.followers ?? null,
      gain: gainBetween(snaps, 'followers', from, now),
      prevGain: gainBetween(snaps, 'followers', prevFrom, from),
      reachField: reach,
      reachGain: gainBetween(snaps, reach, from, now),
      posted: posted.length,
      best: best ? { id: best.id, title: best.title, url: best.url, views: best.stats.views, thumb: best.thumb ?? null } : null,
    };
  });
  rows.sort((a, b) => (b.gain?.abs ?? -Infinity) - (a.gain?.abs ?? -Infinity));
  const sum = (list) => (list.length ? list.reduce((s, x) => s + x.abs, 0) : null);
  const withBest = rows.filter((r) => r.best).sort((a, b) => b.best.views - a.best.views)[0] ?? null;
  return {
    from: new Date(from).toISOString(),
    to: new Date(now).toISOString(),
    rows,
    totals: {
      gain: sum(rows.map((r) => r.gain).filter(Boolean)),
      prevGain: sum(rows.map((r) => r.prevGain).filter(Boolean)),
      posted: rows.reduce((s, r) => s + r.posted, 0),
      growing: rows.filter((r) => r.gain && r.gain.abs > 0).length,
      best: withBest ? { ...withBest.best, account: withBest.name } : null,
    },
  };
}

// ---------- goals ----------
/**
 * Progress toward a followers goal and, at the current pace (14-day trend), when it should be reached.
 * @returns {{target:number, pct:number, remaining:number, reached:boolean, reachedAt:string|null, eta:string|null} | null}
 */
export function goalProgress(goal, current, perDay, now = Date.now()) {
  if (!goal?.target || current == null) return null;
  const span = goal.target - goal.start;
  const reached = current >= goal.target || Boolean(goal.reachedAt);
  const pct = reached ? 1 : span > 0 ? Math.min(1, Math.max(0, (current - goal.start) / span)) : 0;
  const remaining = Math.max(0, goal.target - current);
  const eta = !reached && perDay > 0 ? new Date(now + (remaining / perDay) * DAY).toISOString() : null;
  return { target: goal.target, pct, remaining, reached, reachedAt: goal.reachedAt ?? null, eta };
}

// ---------- when to post ----------
const WEEKDAYS = [tr('Dimanche'), tr('Lundi'), tr('Mardi'), tr('Mercredi'), tr('Jeudi'), tr('Vendredi'), tr('Samedi')];
const SLOTS = [
  [0, 6, tr('Nuit, 0 h – 6 h')],
  [6, 12, tr('Matin, 6 h – 12 h')],
  [12, 18, tr('Après-midi, 12 h – 18 h')],
  [18, 24, tr('Soir, 18 h – 24 h')],
];
const DURATIONS = [
  [0, 15, tr('Moins de 15 s')],
  [15, 30, tr('15 à 30 s')],
  [30, 60, tr('30 s à 1 min')],
  [60, 180, tr('1 à 3 min')],
  [180, Infinity, tr('Plus de 3 min')],
];
/** A group needs this many videos before it can be called "best". */
export const INSIGHT_MIN_VIDEOS = 3;

/**
 * Compares published videos by weekday, time slot and format/duration (local time).
 * Each group's median views is divided by the account's median, so a "×1,8" means
 * "these videos usually get 1.8 times the usual views". Videos under 48 h are left out.
 */
export function postingInsights(videos, { platform, now = Date.now() } = {}) {
  const pool = videos.filter((v) => v.stats?.views != null && v.published && now - Date.parse(v.published) >= 2 * DAY);
  const base = median(pool.map((v) => v.stats.views));
  const dims = [];
  if (pool.length && base) {
    const hourOf = (v) => new Date(v.published).getHours();
    const defs = [
      { id: 'day', title: tr('Jour de publication'), keyOf: (v) => new Date(v.published).getDay(), order: [1, 2, 3, 4, 5, 6, 0], label: (k) => WEEKDAYS[k] },
      { id: 'slot', title: tr('Heure de publication'), keyOf: (v) => SLOTS.findIndex(([a, b]) => hourOf(v) >= a && hourOf(v) < b), order: [0, 1, 2, 3], label: (k) => SLOTS[k][2] },
      platform === 'youtube'
        ? { id: 'format', title: 'Format', keyOf: (v) => (v.isShort ? 0 : 1), order: [0, 1], label: (k) => (k === 0 ? 'Shorts' : tr('Vidéos longues')) }
        : {
            id: 'format',
            title: tr('Durée'),
            keyOf: (v) => (v.duration == null ? -1 : DURATIONS.findIndex(([a, b]) => v.duration >= a && v.duration < b)),
            order: [0, 1, 2, 3, 4],
            label: (k) => DURATIONS[k][2],
          },
    ];
    for (const d of defs) {
      const rows = d.order
        .map((k) => {
          const list = pool.filter((v) => d.keyOf(v) === k);
          const med = median(list.map((v) => v.stats.views));
          return { key: k, label: d.label(k), n: list.length, median: med, ratio: med != null ? med / base : null };
        })
        .filter((r) => r.n > 0);
      const eligible = rows.filter((r) => r.n >= INSIGHT_MIN_VIDEOS);
      const best = rows.length > 1 && eligible.length ? eligible.reduce((a, b) => (b.ratio > a.ratio ? b : a)) : null;
      dims.push({ id: d.id, title: d.title, rows, best });
    }
  }
  const tips = dims
    .filter((d) => d.best && d.best.ratio >= 1.2)
    .map((d) => ({ dim: d.id, label: d.best.label, ratio: d.best.ratio, n: d.best.n }))
    .sort((a, b) => b.ratio - a.ratio);
  return { sample: pool.length, baseMedian: base, dims, tips };
}

// ---------- compare two periods ----------
export const PERIOD_KINDS = ['week', 'month', '30d', 'year'];

/**
 * Local-time boundaries of the two periods to compare. The current one ends now, and the
 * previous one has the same length ("à date"), so a half-finished week is compared with
 * the same half of last week.
 */
export function comparePeriods(kind, now = Date.now()) {
  const d = new Date(now);
  if (kind === 'week') {
    const s = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)); // Monday 00:00
    const ps = new Date(s.getFullYear(), s.getMonth(), s.getDate() - 7);
    return { kind, current: { start: s.getTime(), end: now }, previous: { start: ps.getTime(), end: ps.getTime() + (now - s.getTime()) } };
  }
  if (kind === 'month') {
    const s = new Date(d.getFullYear(), d.getMonth(), 1);
    const ps = new Date(d.getFullYear(), d.getMonth() - 1, 1);
    const lastDay = new Date(d.getFullYear(), d.getMonth(), 0).getDate();
    const pe = new Date(ps.getFullYear(), ps.getMonth(), Math.min(d.getDate(), lastDay), d.getHours(), d.getMinutes(), d.getSeconds());
    return { kind, current: { start: s.getTime(), end: now }, previous: { start: ps.getTime(), end: Math.min(pe.getTime(), s.getTime()) } };
  }
  if (kind === 'year') {
    const ago = (t) => {
      const x = new Date(t);
      x.setFullYear(x.getFullYear() - 1);
      return x.getTime();
    };
    const start = now - 30 * DAY;
    return { kind, current: { start, end: now }, previous: { start: ago(start), end: ago(now) } };
  }
  return { kind: '30d', current: { start: now - 30 * DAY, end: now }, previous: { start: now - 60 * DAY, end: now - 30 * DAY } };
}

/**
 * Value of `field` at time t, read between the two surrounding readings (linear).
 * null before the first reading, or more than a week after the last one.
 */
export function interpolateAt(snaps, field, t) {
  const pts = snaps.filter((s) => s[field] != null);
  if (!pts.length || t < ms(pts[0].t)) return null;
  const last = pts[pts.length - 1];
  if (t >= ms(last.t)) return t - ms(last.t) <= 7 * DAY ? last[field] : null;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = ms(pts[i].t);
    const b = ms(pts[i + 1].t);
    if (t >= a && t < b) return pts[i][field] + ((pts[i + 1][field] - pts[i][field]) * (t - a)) / (b - a);
  }
  return null;
}

/**
 * Gains of one period: followers, reach (views or likes) and published videos (from the
 * account's video counter), plus the best video published in it. When tracking started
 * during the period, the gain counts from the first reading and `since` says when.
 */
export function periodStats(snaps, videos, { start, end }, { reach = 'views', scores = new Map() } = {}) {
  const gains = {};
  for (const field of ['followers', reach, 'videos']) {
    const first = snaps.find((s) => s[field] != null);
    let from = start;
    let a = interpolateAt(snaps, field, start);
    // Tracking started during the period: count from the first reading, but only when that
    // still covers at least half of it (one day of a month would make a meaningless "+20 000 %").
    if (a == null && first && ms(first.t) > start && end - ms(first.t) >= (end - start) / 2) {
      a = first[field];
      from = ms(first.t);
    }
    const b = interpolateAt(snaps, field, end);
    gains[field] = a == null || b == null || end <= from ? null : { value: Math.round(b - a), since: from > start ? from : null };
  }
  const posted = videos.filter((v) => v.published && ms(v.published) >= start && ms(v.published) < end);
  const best = topVideos(posted, scores, 1)[0] ?? null;
  return { start, end, gains, best, bestScore: best ? scores.get(best.id).score : null };
}

export const SCORE_MIN_VIDEOS = 5;
export const SCORE_MIN_AGE = 2 * DAY;

/**
 * Score of each video: its views divided by the views of a usual video of the account
 * (median of the videos published more than 48 h ago). ×1 = a usual video, ×3 = three times more.
 * On YouTube, Shorts are compared with Shorts and long videos with long videos when each
 * format has at least 3 mature videos. Videos under 48 h are still climbing: no score yet.
 * @param pool     videos that set the baseline (the account's current videos)
 * @param targets  videos to score (defaults to the pool; archived videos use the same baseline)
 */
export function videoScores(pool, { platform, now = Date.now(), targets = pool } = {}) {
  const isMature = (v) => v.stats?.views != null && v.published && now - Date.parse(v.published) >= SCORE_MIN_AGE;
  const base = pool.filter(isMature);
  const scores = new Map();
  if (base.length < SCORE_MIN_VIDEOS) return { ready: false, sample: base.length, median: null, scores };
  const all = median(base.map((v) => v.stats.views));
  const byKind = {};
  if (platform === 'youtube') {
    for (const kind of ['short', 'long']) {
      const list = base.filter((v) => (kind === 'short') === Boolean(v.isShort));
      byKind[kind] = list.length >= 3 ? median(list.map((v) => v.stats.views)) : null;
    }
  }
  for (const v of targets) {
    if (v.stats?.views == null) continue;
    if (!isMature(v)) {
      scores.set(v.id, { score: null, young: true });
      continue;
    }
    const kind = platform === 'youtube' ? (v.isShort ? 'short' : 'long') : null;
    const ref = (kind && byKind[kind]) || all;
    if (!ref) continue;
    scores.set(v.id, { score: v.stats.views / ref, ref, kind: kind && byKind[kind] ? kind : 'all' });
  }
  return { ready: true, sample: base.length, median: all, scores };
}

export const TITLE_MIN_VIDEOS = 8;
export const TITLE_MIN_GROUP = 3;
/** Hashtags of a title, lowercase, without the format tags (#shorts says nothing about the subject). */
export function hashtagsOf(title) {
  const tags = [...String(title ?? '').matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1].toLowerCase());
  return [...new Set(tags)].filter((t) => t !== 'shorts' && t !== 'short');
}
const TITLE_FEATURES = [
  { id: 'question', label: tr('Une question'), test: (t) => t.includes('?') },
  { id: 'number', label: tr('Un chiffre'), test: (t) => /\d/.test(t.replace(/#[\p{L}\p{N}_]+/gu, '')) },
  { id: 'caps', label: tr('Un mot en MAJUSCULES'), test: (t) => /(?<![\p{L}#])\p{Lu}{3,}(?!\p{L})/u.test(t) },
  { id: 'emoji', label: tr('Un emoji'), test: (t) => /\p{Extended_Pictographic}/u.test(t) },
  { id: 'exclaim', label: tr('Un point d’exclamation'), test: (t) => t.includes('!') },
  { id: 'brackets', label: tr('Des parenthèses ou crochets'), test: (t) => /[([]/.test(t) },
  { id: 'personal', label: tr('« Je », « j’ », « mon », « ma »…'), test: (t) => /(?<!\p{L})(?:j['’]|(?:je|mon|ma|mes|moi)(?!\p{L}))/iu.test(t) },
  { id: 'hashtag', label: tr('Un hashtag'), test: (t) => hashtagsOf(t).length > 0 },
];
const TITLE_LENGTHS = [
  [0, 30, tr('Court (moins de 30 caractères)')],
  [30, 60, tr('Moyen (30 à 60 caractères)')],
  [60, Infinity, tr('Long (plus de 60 caractères)')],
];

/**
 * What the titles of the best videos have in common. Works on video scores (views ÷ a usual
 * video, see videoScores) so Shorts and long videos, old and recent, compare fairly.
 * A feature is compared only when at least 3 videos have it and 3 do not:
 * ratio = median score with it ÷ median score without it.
 */
export function titleInsights(videos, scores) {
  const pool = videos.filter((v) => scores.get(v.id)?.score != null && typeof v.title === 'string' && v.title.trim());
  const empty = { ready: false, sample: pool.length, features: [], lengths: [], bestLength: null, hashtags: [], tips: [] };
  if (pool.length < TITLE_MIN_VIDEOS) return empty;
  const sc = (v) => scores.get(v.id).score;
  const features = TITLE_FEATURES.map((f) => {
    const yes = pool.filter((v) => f.test(v.title));
    const no = pool.filter((v) => !f.test(v.title));
    const withMedian = median(yes.map(sc));
    const withoutMedian = median(no.map(sc));
    const enough = yes.length >= TITLE_MIN_GROUP && no.length >= TITLE_MIN_GROUP;
    return { id: f.id, label: f.label, n: yes.length, nWithout: no.length, withMedian, withoutMedian, ratio: enough && withoutMedian ? withMedian / withoutMedian : null };
  }).filter((f) => f.n > 0);
  const lengths = TITLE_LENGTHS.map(([a, b, label]) => {
    const list = pool.filter((v) => {
      const n = [...v.title.trim()].length;
      return n >= a && n < b;
    });
    return { label, n: list.length, median: median(list.map(sc)) };
  }).filter((l) => l.n > 0);
  const eligibleLengths = lengths.filter((l) => l.n >= TITLE_MIN_GROUP);
  const bestLength = eligibleLengths.length > 1 ? eligibleLengths.reduce((x, y) => (y.median > x.median ? y : x)) : null;
  const byTag = new Map();
  for (const v of pool) for (const tag of hashtagsOf(v.title)) byTag.set(tag, [...(byTag.get(tag) ?? []), v]);
  const hashtags = [...byTag]
    .filter(([, list]) => list.length >= TITLE_MIN_GROUP)
    .map(([tag, list]) => ({ tag, n: list.length, median: median(list.map(sc)) }))
    .sort((x, y) => y.median - x.median)
    .slice(0, 6);
  const tips = features
    .filter((f) => f.ratio != null && (f.ratio >= 1.2 || f.ratio <= 0.8))
    .map((f) => ({ id: f.id, label: f.label, ratio: f.ratio, n: f.n, good: f.ratio >= 1.2 }))
    .sort((x, y) => Math.abs(Math.log(y.ratio)) - Math.abs(Math.log(x.ratio)));
  return { ready: true, sample: pool.length, features, lengths, bestLength, hashtags, tips };
}

/** The best videos by score, best first (videos without a score are left out). */
export function topVideos(videos, scores, n = 5) {
  return videos
    .filter((v) => scores.get(v.id)?.score != null)
    .sort((a, b) => scores.get(b.id).score - scores.get(a.id).score)
    .slice(0, n);
}

const csvCell = (v) => {
  if (v === null || v === undefined) return '';
  let s = String(v);
  // Video titles come from strangers: "=HYPERLINK(…)" must stay text in Excel (CSV injection).
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV with ";" separator and BOM: opens cleanly in French Excel. */
export function toCsv(rows, columns) {
  const head = columns.map((c) => csvCell(c.label)).join(';');
  const body = rows.map((r) => columns.map((c) => csvCell(c.get(r))).join(';'));
  return `﻿${[head, ...body].join('\r\n')}\r\n`;
}

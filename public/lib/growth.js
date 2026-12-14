// Growth analyses built only on readings already stored: effect of a note, old videos still
// growing, speed at the same age, publishing pauses, followers gained around each publication.
// Pure functions (browser and Node tests).
import { DAY, HOUR, interpolateAt, median } from './metrics.js';

const ms = (t) => Date.parse(t);

/** Gain of `field` between two instants, or null when either end was not observed. */
function gainBetween(snaps, field, from, to) {
  const a = interpolateAt(snaps, field, from);
  const b = interpolateAt(snaps, field, to);
  return a == null || b == null ? null : Math.round(b - a);
}

/**
 * Followers and reach (views/likes) gained the 7 days before and after a note.
 * `waitDays` > 0 = the 7 days after are not over yet.
 */
export function noteEffect(snaps, note, { reach = 'views', now = Date.now(), days = 7 } = {}) {
  const t = ms(note.t);
  const span = days * DAY;
  const waitDays = t + span > now ? Math.ceil((t + span - now) / DAY) : 0;
  const of = (from, to) => ({ followers: gainBetween(snaps, 'followers', from, to), reach: gainBetween(snaps, reach, from, to) });
  return { before: of(t - span, t), after: waitDays ? null : of(t, t + span), waitDays };
}

/** Videos older than 30 days that still gained views over the last 7 days, biggest gain first. */
export function evergreenVideos(videos, { now = Date.now(), minAgeDays = 30, windowDays = 7, limit = 5 } = {}) {
  const gains = [];
  for (const v of videos) {
    const h = (v.history ?? []).filter((p) => p.views != null);
    if (h.length < 2 || now - ms(h[h.length - 1].t) > 7 * DAY) continue;
    const since = Math.max(now - windowDays * DAY, ms(h[0].t));
    const gain = h[h.length - 1].views - (interpolateAt(h, 'views', since) ?? h[0].views);
    if (gain > 0) gains.push({ video: v, gain: Math.round(gain), since });
  }
  const total = gains.reduce((s, g) => s + g.gain, 0);
  const list = gains
    .filter((g) => now - ms(g.video.published) >= minAgeDays * DAY)
    .sort((a, b) => b.gain - a.gain)
    .slice(0, limit)
    .map((g) => ({ ...g, share: total ? g.gain / total : 0 }));
  return { list, total };
}

/**
 * Views of a video when it was `age` old, from the readings taken around that age.
 * null when no reading is close enough (the app was closed, or tracking started later).
 */
export function viewsAtAge(video, age) {
  const published = ms(video.published);
  if (!Number.isFinite(published)) return null;
  const target = published + age;
  const tolerance = Math.max(age * 0.25, 20 * 60000);
  const h = (video.history ?? []).filter((p) => p.views != null);
  const before = h.filter((p) => ms(p.t) <= target).at(-1);
  const after = h.find((p) => ms(p.t) >= target);
  if (before && after && ms(after.t) - ms(before.t) <= 2 * tolerance) {
    const span = ms(after.t) - ms(before.t);
    return Math.round(span ? before.views + ((after.views - before.views) * (target - ms(before.t))) / span : before.views);
  }
  const gapTo = (p) => Math.abs(ms(p.t) - target);
  const best = [before, after].filter((p) => p && gapTo(p) <= tolerance).sort((a, b) => gapTo(a) - gapTo(b))[0];
  return best ? best.views : null;
}

export const SPEED_AGES = [HOUR, DAY];
/** A ratio needs at least this many other videos observed at the same age. */
export const SPEED_MIN_OTHERS = 2;

/** For each video, views at 1 h and 24 h compared with the median of the others at that age. */
export function speedAtAge(videos) {
  const rows = videos.map((video) => ({ video, at: SPEED_AGES.map((age) => viewsAtAge(video, age)) }));
  return rows
    .filter((r) => r.at.some((v) => v != null))
    .map((r) => ({
      video: r.video,
      ages: r.at.map((views, i) => {
        const others = rows.filter((x) => x !== r && x.at[i] != null).map((x) => x.at[i]);
        const usual = others.length >= SPEED_MIN_OTHERS ? median(others) : null;
        return { views, ratio: views != null && usual ? views / usual : null };
      }),
    }));
}

/**
 * Publishing pauses, and followers gained in weeks with a new video vs without
 * (7-day blocks counted back from the latest reading).
 */
export function publishingRhythm(snaps, videos, { now = Date.now() } = {}) {
  const dates = [...new Set(videos.map((v) => ms(v.published)).filter(Number.isFinite))].sort((a, b) => a - b);
  const gaps = dates.slice(1).map((d, i) => d - dates[i]);
  const longest = gaps.length ? Math.max(...gaps) : null;
  const since = dates.length ? now - dates[dates.length - 1] : null;
  const followers = snaps.filter((s) => s.followers != null);
  const weeks = { with: [], without: [] };
  if (followers.length && dates.length) {
    // Before the oldest known video, a week "without" cannot be told from an unknown one.
    const first = Math.max(ms(followers[0].t), dates[0]);
    for (let end = ms(followers[followers.length - 1].t); end - 7 * DAY >= first; end -= 7 * DAY) {
      const gain = gainBetween(followers, 'followers', end - 7 * DAY, end);
      if (gain == null) continue;
      weeks[dates.some((d) => d > end - 7 * DAY && d <= end) ? 'with' : 'without'].push(gain);
    }
  }
  const avg = (list) => (list.length ? Math.round(list.reduce((s, x) => s + x, 0) / list.length) : null);
  return {
    longestPauseDays: longest == null ? null : Math.round(longest / DAY),
    currentPauseDays: since == null ? null : Math.floor(since / DAY),
    withVideo: { weeks: weeks.with.length, gain: avg(weeks.with) },
    without: { weeks: weeks.without.length, gain: avg(weeks.without) },
  };
}

/** Followers gained in the 48 h after each publication (videos published close together share it). */
export function followersPerVideo(snaps, videos, { limit = 5 } = {}) {
  const span = 2 * DAY;
  const last = snaps.length ? ms(snaps[snaps.length - 1].t) : 0;
  const out = [];
  for (const v of videos) {
    const t = ms(v.published);
    if (!Number.isFinite(t) || last < t + span) continue;
    const gain = gainBetween(snaps, 'followers', t, t + span);
    if (gain == null) continue;
    const shared = videos.some((x) => x !== v && Math.abs(ms(x.published) - t) < span);
    out.push({ video: v, gain, shared });
  }
  return out.sort((a, b) => b.gain - a.gain).slice(0, limit);
}

// Alerts: milestone crossed, video taking off, unusual follower drop, Twitch live, weekly goal. Pure functions.
import { DAY, HOUR, valueAt, lastWith, median, splitVideos, dayKey, interpolateAt } from '../public/lib/metrics.js';
import { dayGains, weekGains, bestGain } from '../public/lib/records.js';
import { viewsAtAge } from '../public/lib/growth.js';

export const MILESTONES = [
  100, 250, 500, 1e3, 2.5e3, 5e3, 1e4, 2.5e4, 5e4, 1e5, 2.5e5, 5e5, 1e6, 2.5e6, 5e6, 1e7, 2.5e7, 5e7, 1e8, 2.5e8, 5e8, 1e9,
];
export const ALERT_TYPES = ['milestone', 'viral', 'drop', 'record'];
/** Smallest gain worth calling a record (below that it is noise). */
const RECORD_MIN_GAIN = 5;

const nf = new Intl.NumberFormat('fr-FR');
const fmt = (n) => nf.format(Math.round(n));

/** Highest milestone m with prev < m <= next (null when none was crossed upward). */
export function crossedMilestone(prev, next) {
  if (prev == null || next == null || next <= prev) return null;
  let hit = null;
  for (const m of MILESTONES) if (prev < m && m <= next) hit = m;
  return hit;
}

/** Views per hour of a video over its recent history (points ≥ 30 min apart, within the last 6 h). */
export function recentViewRate(video, now) {
  const h = (video.history ?? []).filter((p) => p.views != null);
  if (h.length < 2) return null;
  const last = h[h.length - 1];
  const tl = Date.parse(last.t);
  if (now - tl > 6 * HOUR) return null;
  let base = null;
  for (let i = h.length - 2; i >= 0; i--) {
    if (tl - Date.parse(h[i].t) >= 30 * 60000) {
      base = h[i];
      break;
    }
  }
  if (!base || tl - Date.parse(base.t) > 6 * HOUR) return null;
  const hours = (tl - Date.parse(base.t)) / HOUR;
  return { gain: last.views - base.views, perHour: (last.views - base.views) / hours, hours };
}

/**
 * Alerts produced by the reading just stored.
 * @param {object} p
 * @param {object} p.account
 * @param {number|null} p.prevFollowers  followers before this reading
 * @param {object[]} p.snaps  snapshots including the new one
 * @param {object[]} p.videos
 * @param {{milestone:boolean, viral:boolean, drop:boolean}} p.enabled
 */
export function detectAlerts({ account, prevFollowers, snaps, videos, enabled, now = Date.now() }) {
  const out = [];
  const name = account.name || account.handle || account.id;
  const day = dayKey(now);
  const last = lastWith(snaps, 'followers');
  const followers = last?.followers ?? null;

  if (enabled.milestone) {
    const m = crossedMilestone(prevFollowers, followers);
    if (m) {
      out.push({
        key: `milestone:${account.id}:${m}`,
        type: 'milestone',
        accountId: account.id,
        title: `${name} a passé ${fmt(m)} abonnés`,
        body: `${fmt(followers)} abonnés${last.followersApprox ? ` (chiffre arrondi par ${account.platform === 'telegram' ? 'Telegram' : 'YouTube'})` : ''}.`,
      });
    }
  }

  if (enabled.drop && followers != null && !last.followersApprox) {
    const base = valueAt(snaps, 'followers', now - DAY);
    if (base && base.followers > 0) {
      const lost = base.followers - followers;
      const share = lost / base.followers;
      // Big accounts: 1 000 lost; small ones: at least 2 % and 10 people (ignores normal noise).
      if (lost >= 1000 || (share >= 0.02 && lost >= 10)) {
        out.push({
          key: `drop:${account.id}:${day}`,
          type: 'drop',
          accountId: account.id,
          title: `${name} perd des abonnés`,
          body: `−${fmt(lost)} abonnés en 24 h (−${(share * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %).`,
        });
      }
    }
  }

  if (enabled.record) out.push(...recordAlerts({ account, name, snaps, videos, followers, approx: last?.followersApprox, now }));

  if (enabled.viral) {
    const { current } = splitVideos(account, videos);
    // Typical pace: median lifetime views per hour of this account's videos older than a day.
    const paces = current
      .filter((v) => v.stats?.views != null && v.published && now - Date.parse(v.published) >= DAY)
      .map((v) => v.stats.views / ((now - Date.parse(v.published)) / HOUR));
    const typical = median(paces);
    for (const v of current) {
      const r = recentViewRate(v, now);
      if (!r || r.gain < 200) continue;
      if (!(typical ? r.perHour >= 3 * typical : r.perHour >= 1000)) continue;
      out.push({
        key: `viral:${account.id}:${v.id}:${day}`,
        type: 'viral',
        accountId: account.id,
        videoId: v.id,
        title: `Une vidéo de ${name} décolle`,
        body: `« ${(v.title || 'Sans titre').slice(0, 80)} » : +${fmt(r.gain)} vues en ${r.hours < 1.5 ? 'environ 1 h' : `${Math.round(r.hours)} h`}${typical ? `, ${Math.round(r.perHour / typical)} fois son rythme habituel` : ''}.`,
      });
    }
  }
  return out;
}

/** Best day, best week and fastest first 24 h beaten. Rounded follower counts are left out. */
function recordAlerts({ account, name, snaps, videos, followers, approx, now }) {
  const out = [];
  const alert = (key, title, body, extra = {}) => out.push({ key, type: 'record', accountId: account.id, title, body, ...extra });
  if (followers != null && !approx) {
    const today = dayKey(now);
    const days = dayGains(snaps);
    const current = days.find((d) => d.day === today);
    const past = days.filter((d) => d.day < today);
    if (current && past.length >= 7 && current.gain >= RECORD_MIN_GAIN && current.gain > bestGain(past).gain) {
      alert(`record:day:${account.id}:${today}`, `Record pour ${name} : meilleure journée`, `+${fmt(current.gain)} abonnés aujourd’hui.`);
    }
    const before = interpolateAt(snaps, 'followers', now - 7 * DAY);
    const weeks = weekGains(snaps).filter((w) => Date.parse(w.t) <= now - 7 * DAY);
    const week = before == null ? 0 : Math.round(followers - before);
    if (weeks.length >= 14 && week >= RECORD_MIN_GAIN && week > bestGain(weeks).gain) {
      alert(`record:week:${account.id}:${Math.floor(now / (7 * DAY))}`, `Record pour ${name} : meilleure semaine`, `+${fmt(week)} abonnés en 7 jours.`);
    }
  }
  for (const v of videos) {
    const age = v.published ? now - Date.parse(v.published) : NaN;
    if (!(age >= DAY && age <= 3 * DAY)) continue;
    const views = viewsAtAge(v, DAY);
    const others = videos.filter((o) => o.id !== v.id).map((o) => viewsAtAge(o, DAY)).filter((x) => x != null);
    if (views != null && others.length >= 3 && views > Math.max(...others)) {
      alert(`record:video:${account.id}:${v.id}`, `Record pour ${name} : démarrage le plus rapide`, `« ${(v.title || 'Sans titre').slice(0, 80)} » : ${fmt(views)} vues en 24 h.`, { videoId: v.id });
    }
  }
  return out;
}

const signedFmt = (n) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${fmt(Math.abs(n))}`;

/**
 * The evening summary: what today's readings added. Null before `hour`, when the recap is off
 * (hour 0) or when nothing was read today.
 * @param {{account: object, snaps: object[]}[]} items
 */
export function dailyRecap(items, now, hour) {
  if (!hour || new Date(now).getHours() < hour) return null;
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const gainOf = (snaps, field) => {
    const last = lastWith(snaps, field);
    if (!last || Date.parse(last.t) < midnight) return null;
    const base = valueAt(snaps, field, midnight);
    return base && base[field] != null ? last[field] - base[field] : null;
  };
  const rows = items
    .map(({ account, snaps }) => ({ name: account.name || account.handle || account.id, followers: gainOf(snaps, 'followers'), views: gainOf(snaps, 'views'), approx: Boolean(lastWith(snaps, 'followers')?.followersApprox) }))
    .filter((r) => r.followers != null);
  if (!rows.length) return null;
  const sum = (key) => rows.reduce((s, r) => s + (r[key] ?? 0), 0);
  const about = (r) => (r.approx ? '≈ ' : '');
  const detail = rows.length > 1 ? rows.map((r) => `${r.name} ${about(r)}${signedFmt(r.followers)}`).join(', ') : rows[0].name;
  return {
    key: `recap:${dayKey(now)}`,
    type: 'recap',
    accountId: null,
    title: `Ta journée : ${rows.some((r) => r.approx) ? '≈ ' : ''}${signedFmt(sum('followers'))} abonnés`,
    body: `${rows.some((r) => r.views != null) ? `${signedFmt(sum('views'))} vues · ` : ''}${detail}`,
  };
}

/** Ideas planned for today, from 9 in the morning. */
export function ideaReminders(ideas, now) {
  if (new Date(now).getHours() < 9) return [];
  const today = dayKey(now);
  return ideas
    .filter((i) => !i.done && i.date === today)
    .map((i) => ({ key: `idea:${i.id}:${i.date}`, type: 'idea', accountId: null, title: 'Vidéo prévue aujourd’hui', body: i.text }));
}

/**
 * A Twitch channel just went live: `prev` must be a known offline state, so that the first
 * reading of an account (or two readings of the same stream) say nothing.
 */
export function liveAlert(account, prev, live) {
  if (prev?.online !== false || !live?.online) return null;
  return {
    key: `live:${account.id}:${live.since}`,
    type: 'live',
    accountId: account.id,
    title: `${account.name || account.handle || account.id} est en direct`,
    body: [live.title, live.category].filter(Boolean).join(' · ') || 'Le direct vient de commencer.',
  };
}

/**
 * Weekly publishing goal (account.postGoal.perWeek): from Thursday 9 a.m., when fewer videos
 * were published than the elapsed share of the week asks for. Silent when it cannot be sure:
 * no video (Twitch), a publication date missing, or videos not read for a day.
 */
export function goalReminder({ account, videos, now }) {
  const perWeek = account.postGoal?.perWeek;
  if (!(perWeek > 0)) return null;
  const date = new Date(now);
  const weekday = (date.getDay() + 6) % 7; // Monday = 0
  if (weekday < 3 || (weekday === 3 && date.getHours() < 9)) return null;
  const read = Date.parse(account.lastVideoRefresh ?? '');
  if (!(now - read <= DAY)) return null;
  const { current } = splitVideos(account, videos);
  if (!current.length || current.some((v) => !v.published)) return null;
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - weekday).getTime();
  // archived videos count too: one published this week may have left the recent list
  const count = videos.filter((v) => Date.parse(v.published ?? '') >= monday).length;
  if (count >= perWeek * Math.min(1, (now - monday) / (7 * DAY))) return null;
  return {
    key: `goalweek:${account.id}:${dayKey(monday)}`,
    type: 'goal',
    accountId: account.id,
    title: `Objectif de publication : ${account.name || account.handle || account.id} est en retard`,
    body: `${count} vidéo(s) publiée(s) cette semaine, objectif : ${perWeek}.`,
  };
}

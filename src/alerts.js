// Alerts: milestone crossed, video taking off, unusual follower drop. Pure functions.
import { DAY, HOUR, valueAt, lastWith, median, splitVideos, dayKey } from '../public/lib/metrics.js';

export const MILESTONES = [
  100, 250, 500, 1e3, 2.5e3, 5e3, 1e4, 2.5e4, 5e4, 1e5, 2.5e5, 5e5, 1e6, 2.5e6, 5e6, 1e7, 2.5e7, 5e7, 1e8, 2.5e8, 5e8, 1e9,
];
export const ALERT_TYPES = ['milestone', 'viral', 'drop'];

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
        body: `${fmt(followers)} abonnés${last.followersApprox ? ' (chiffre arrondi par YouTube)' : ''}.`,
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

// Personal records of one account: best day, best 7 days, most seen and fastest video.
import { DAY, dayKey, dailySeries, interpolateAt } from './metrics.js';
import { viewsAtAge } from './growth.js';

const dayBefore = (t) => {
  const d = new Date(t);
  d.setDate(d.getDate() - 1);
  return dayKey(d);
};

/** Followers gained each day that directly follows a day with a reading. */
export function dayGains(snaps) {
  const series = dailySeries(snaps, 'followers');
  const out = [];
  for (let i = 1; i < series.length; i++) {
    if (series[i - 1].day !== dayBefore(series[i].t)) continue;
    out.push({ day: series[i].day, t: series[i].t, gain: series[i].value - series[i - 1].value });
  }
  return out;
}

/** Followers gained over the 7 days ending at each day's last reading. */
export function weekGains(snaps) {
  const out = [];
  for (const p of dailySeries(snaps, 'followers')) {
    const before = interpolateAt(snaps, 'followers', Date.parse(p.t) - 7 * DAY);
    if (before != null) out.push({ day: p.day, t: p.t, gain: Math.round(p.value - before) });
  }
  return out;
}

export const bestGain = (list) => list.reduce((best, x) => (!best || x.gain > best.gain ? x : best), null);

/** {day, week, video, fastest}: each null until there is something to show. */
export function accountRecords(snaps, videos) {
  const positive = (r) => (r && r.gain > 0 ? r : null);
  const top = (value) =>
    videos.reduce((best, video) => {
      const v = value(video);
      return v != null && (!best || v > best.views) ? { video, views: v } : best;
    }, null);
  return {
    day: positive(bestGain(dayGains(snaps))),
    week: positive(bestGain(weekGains(snaps))),
    video: top((v) => v.stats?.views ?? null),
    fastest: top((v) => viewsAtAge(v, DAY)),
  };
}

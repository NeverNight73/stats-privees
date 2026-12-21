// Rows of the Android home screen widgets, from the accounts list (GET /api/accounts): what
// engine/Widgets.java must hand over, compared by java-engine.test.js.
// Biggest account first: the counter shows only that one unless another was chosen.
import { DAY, dayKey } from '../public/lib/metrics.js';

/** 23 weeks: the longest calendar a widget draws. */
export const WIDGET_DAYS = 161;

/** Followers gained on each of the last days, today last; null before the first reading. */
export function widgetDays(snaps, now, count = WIDGET_DAYS) {
  const last = new Map();
  for (const s of snaps) if (s.followers != null) last.set(dayKey(s.t), s.followers);
  const d = new Date(now);
  const noon = now - (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) * 1000 + DAY / 2;
  const out = [];
  let value = null;
  const first = dayKey(noon - count * DAY);
  for (const [day, v] of last) if (day <= first) value = v;
  for (let i = count - 1; i >= 0; i--) {
    const v = last.get(dayKey(noon - i * DAY)) ?? value;
    out.push(v == null || value == null ? null : v - value);
    value = v;
  }
  return out;
}

export function widgetRows(accounts, days = () => []) {
  return accounts
    .filter((a) => a.summary?.latest?.followers != null)
    .sort((a, b) => b.summary.latest.followers - a.summary.latest.followers)
    .slice(0, 100)
    .map((a) => ({
      id: a.id,
      name: a.name || a.handle,
      platform: a.platform,
      followers: a.summary.latest.followers,
      approx: a.summary.latest.followersApprox === true,
      gain: a.summary.deltas?.followers?.d7?.abs ?? null,
      goal: a.goal?.target > 0 ? { target: a.goal.target, start: a.goal.start ?? 0 } : null,
      rival: a.group === 'rival',
      avatar: a.avatar ?? null,
      at: a.lastRefresh ?? null,
      days: days(a),
    }));
}

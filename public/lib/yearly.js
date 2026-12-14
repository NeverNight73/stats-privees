// « Bilan annuel » : pure figures of one calendar year (local time).
import { DAY, reachField, valueAt } from './metrics.js';
import { t as tr } from './i18n.js';

export const MONTHS = [tr('janvier'), tr('février'), tr('mars'), tr('avril'), tr('mai'), tr('juin'), tr('juillet'), tr('août'), tr('septembre'), tr('octobre'), tr('novembre'), tr('décembre')];

/** A start within this many days of 1 January still counts as the whole year. */
const START_TOLERANCE = 7 * DAY;
/** An older reading than this cannot serve as the value on 1 January. */
const BASE_MAX_AGE = 31 * DAY;

const ms = (t) => Date.parse(t);

/** Years that have at least one reading or one published video, newest first. */
export function availableYears(items) {
  const years = new Set();
  for (const { snapshots, videos } of items) {
    for (const s of snapshots) years.add(new Date(s.t).getFullYear());
    for (const v of videos) if (v.published) years.add(new Date(v.published).getFullYear());
  }
  return [...years].filter(Number.isFinite).sort((a, b) => b - a);
}

/** « Mes comptes » when that group is used, else every account except the competitors. */
function reviewed(items) {
  const mine = items.filter((i) => i.account.group === 'mine');
  if (mine.length) return { list: mine, scope: 'mine' };
  const others = items.filter((i) => i.account.group !== 'rival');
  return others.length ? { list: others, scope: 'all' } : { list: items, scope: 'rival' };
}

/** First and last reading that measure `field` over [start, end). */
function span(snapshots, field, start, end) {
  const known = snapshots.filter((s) => s[field] != null);
  const before = valueAt(known, field, start);
  const inside = known.filter((s) => ms(s.t) > start && ms(s.t) < end);
  const base = before && start - ms(before.t) <= BASE_MAX_AGE ? before : (inside[0] ?? null);
  const last = inside[inside.length - 1] ?? null;
  if (!base || !last || base === last) return null;
  return { base, last, inside: inside.filter((s) => s !== base) };
}

/**
 * Gain of each month, from the last reading of the month before.
 * A month that follows a month without readings is left out: its gain covers several months.
 */
function monthlyGains({ base, inside }, start) {
  const months = Array(12).fill(null);
  const monthOf = (t) => (ms(t) <= start ? -1 : new Date(t).getMonth());
  const lastOfMonth = new Map();
  for (const s of inside) lastOfMonth.set(monthOf(s.t), s);
  let prev = base;
  for (const [month, s] of lastOfMonth) {
    if (month - monthOf(prev.t) <= 1) months[month] = s.followers - prev.followers;
    prev = s;
  }
  return months;
}

function accountYear({ account, snapshots, videos }, { start, end, keepDays, now }) {
  const published = videos.filter((v) => v.published && ms(v.published) >= start && ms(v.published) < end);
  const followers = span(snapshots, 'followers', start, end);
  const reach = span(snapshots, reachField(account.platform), start, end);
  const readings = snapshots.filter((s) => ms(s.t) >= start && ms(s.t) < end);
  if (!readings.length && !published.length) return null;

  const tracked = [account.addedAt, snapshots[0]?.t].map((t) => ms(t)).filter(Number.isFinite);
  const trackedFrom = tracked.length ? Math.min(...tracked) : null;
  const reasons = [];
  const late = !followers || ms(followers.base.t) > start + START_TOLERANCE;
  const startedLate = trackedFrom != null && trackedFrom > start + START_TOLERANCE;
  // Pruning removes what is older than keepDays: it matters only if that reaches into tracked days of the year.
  const truncated = keepDays > 0 && now - keepDays * DAY > Math.max(start, trackedFrom ?? start) + DAY && start < now;
  if (startedLate) reasons.push('tracking');
  if (truncated) reasons.push('keepDays');
  if (late && !reasons.length) reasons.push('gap');

  const gain = followers ? followers.last.followers - followers.base.followers : null;
  return {
    id: account.id,
    name: account.name,
    platform: account.platform,
    followersStart: followers?.base.followers ?? null,
    followersEnd: followers?.last.followers ?? null,
    gain,
    pct: gain != null && followers.base.followers ? gain / followers.base.followers : null,
    since: followers?.base.t ?? null,
    reachField: reachField(account.platform),
    reachGain: reach ? reach.last[reachField(account.platform)] - reach.base[reachField(account.platform)] : null,
    months: followers ? monthlyGains(followers, start) : Array(12).fill(null),
    published,
    reasons,
  };
}

const sum = (values) => {
  const known = values.filter((v) => v != null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
};

/**
 * @param {{account:object, snapshots:object[], videos:object[]}[]} items as returned by GET /api/accounts/:id
 * @param {number} year
 * @param {{keepDays?:number, now?:number}} options keepDays = settings.keepDays (0 = keep everything)
 */
export function yearlyReview(items, year, { keepDays = 0, now = Date.now() } = {}) {
  const start = new Date(year, 0, 1).getTime();
  const end = new Date(year + 1, 0, 1).getTime();
  const { list, scope } = reviewed(items);
  const accounts = list.map((i) => accountYear(i, { start, end, keepDays, now })).filter(Boolean);

  const months = MONTHS.map((name, i) => ({ month: i, name, gain: sum(accounts.map((a) => a.months[i])) }));
  const bestMonth = months.reduce((best, m) => (m.gain > 0 && (!best || m.gain > best.gain) ? m : best), null);

  const videos = accounts.flatMap((a) => a.published.map((v) => ({ v, account: a })));
  const best = videos.filter((x) => x.v.stats?.views != null).sort((a, b) => b.v.stats.views - a.v.stats.views)[0] ?? null;
  const reasons = [...new Set(accounts.flatMap((a) => a.reasons))];
  const since = accounts.map((a) => ms(a.since)).filter(Number.isFinite);

  return {
    year,
    scope,
    empty: !accounts.length,
    ongoing: now < end,
    until: new Date(Math.min(now, end - 1)).toISOString(),
    since: since.length ? new Date(Math.min(...since)).toISOString() : null,
    partial: reasons.length > 0,
    reasons,
    totals: {
      followers: sum(accounts.map((a) => a.gain)),
      videos: videos.length,
      videoViews: sum(videos.map((x) => x.v.stats?.views)),
      likes: sum(videos.map((x) => x.v.stats?.likes)),
    },
    months,
    bestMonth,
    bestVideo: best
      ? { title: best.v.title, url: best.v.url, views: best.v.stats.views, published: best.v.published, account: best.account.name }
      : null,
    accounts: accounts
      .map(({ months: _months, published, ...a }) => ({ ...a, videos: published.length }))
      .sort((a, b) => (b.gain ?? -Infinity) - (a.gain ?? -Infinity)),
  };
}

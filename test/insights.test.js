// "Quand publier ?": weekday / time slot / format compared to the account's median views.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { postingInsights, INSIGHT_MIN_VIDEOS, goalProgress } from '../public/lib/metrics.js';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';
import { ttProfileHtml, ttEmbedHtml, fakeNet, silentLog } from './helpers.js';

describe('weekly report', () => {
  test('this week vs last week, posts and best video, totals', async () => {
    const { weeklyReport } = await import('../public/lib/metrics.js');
    const DAY = 86400000;
    const now = Date.UTC(2026, 10, 28, 12);
    const iso = (ms) => new Date(ms).toISOString();
    const snaps = [
      { t: iso(now - 14 * DAY), followers: 100, likes: 10 },
      { t: iso(now - 7 * DAY), followers: 150, likes: 20 },
      { t: iso(now), followers: 230, likes: 60 },
    ];
    const videos = [
      { id: 'a', title: 'A', published: iso(now - 2 * DAY), stats: { views: 900 } },
      { id: 'b', title: 'B', published: iso(now - 3 * DAY), stats: { views: 4000 } },
      { id: 'old', title: 'Old', published: iso(now - 20 * DAY), stats: { views: 99999 } },
    ];
    const young = { account: { id: 'tiktok-2', name: 'Nouveau', platform: 'tiktok' }, snaps: [{ t: iso(now - 2 * DAY), followers: 10 }, { t: iso(now), followers: 15 }], videos: [] };
    const r = weeklyReport([{ account: { id: 'tiktok-1', name: 'Lo', platform: 'tiktok' }, snaps, videos }, young], now);
    const lo = r.rows.find((x) => x.id === 'tiktok-1');
    assert.deepEqual(lo.gain, { abs: 80, partial: false });
    assert.deepEqual(lo.prevGain, { abs: 50, partial: false });
    assert.equal(lo.reachGain.abs, 40);
    assert.equal(lo.posted, 2);
    assert.equal(lo.best.id, 'b');
    assert.deepEqual(r.rows.find((x) => x.id === 'tiktok-2').gain, { abs: 5, partial: true }, 'history starts mid-week');
    assert.equal(r.rows[0].id, 'tiktok-1', 'biggest gain first');
    assert.equal(r.totals.gain, 85);
    assert.equal(r.totals.posted, 2);
    assert.equal(r.totals.best.account, 'Lo');
  });
});

describe('goals', () => {
  const DAY = 86400000;
  test('progress, remaining and estimated date', () => {
    const now = Date.UTC(2026, 10, 28);
    const p = goalProgress({ target: 1000, start: 200 }, 600, 10, now);
    assert.equal(p.pct, 0.5);
    assert.equal(p.remaining, 400);
    assert.equal(p.eta, new Date(now + 40 * DAY).toISOString());
    assert.equal(goalProgress({ target: 1000, start: 200 }, 600, -3, now).eta, null, 'no estimate when not growing');
    assert.equal(goalProgress({ target: 1000, start: 200 }, 1004, 10, now).reached, true);
    assert.equal(goalProgress(null, 600, 10, now), null);
  });

  test('API: set, refuse a target already passed, reach it (one alert), remove', async () => {
    const state = { followers: '278' };
    const net = fakeNet([
      ['https://www.tiktok.com/@moncompte?lang=en', () => ttProfileHtml({ statsV2: { followerCount: state.followers, followingCount: '1', heartCount: '5', videoCount: '3' } })],
      ['https://www.tiktok.com/embed/@moncompte', ttEmbedHtml([])],
    ]);
    const app = await createApp({ dataDir: await mkdtemp(path.join(tmpdir(), 'statsp-goal-')), net, autoSchedule: false, log: silentLog, trackerOptions: { betweenAccountsMs: 0, tiktokDelayMs: 0 } });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const call = async (m, p, b) => {
      const res = await fetch(base + p, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined });
      return { status: res.status, data: await res.json() };
    };
    try {
      const acc = (await call('POST', '/api/accounts', { platform: 'tiktok', input: '@moncompte' })).data;
      const bad = await call('PUT', `/api/accounts/${acc.id}/goal`, { target: 250 });
      assert.equal(bad.status, 400);
      assert.match(bad.data.error, /dépasser/);
      const set = await call('PUT', `/api/accounts/${acc.id}/goal`, { target: 300 });
      assert.equal(set.data.goal.start, 278);
      assert.equal(set.data.summary.goal.remaining, 22);
      state.followers = '301';
      await call('POST', `/api/accounts/${acc.id}/refresh`);
      const after = (await call('GET', `/api/accounts/${acc.id}`)).data.account;
      assert.ok(after.goal.reachedAt);
      assert.equal(after.summary.goal.reached, true);
      const alerts = (await call('GET', '/api/alerts')).data.items.filter((a) => a.key.startsWith('goal:'));
      assert.equal(alerts.length, 1);
      assert.match(alerts[0].title, /Objectif atteint/);
      state.followers = '305';
      await call('POST', `/api/accounts/${acc.id}/refresh`);
      assert.equal((await call('GET', '/api/alerts')).data.items.filter((a) => a.key.startsWith('goal:')).length, 1, 'said once');
      assert.equal((await call('PUT', `/api/accounts/${acc.id}/goal`, { target: null })).data.goal, null);
      // Groups
      assert.equal((await call('PUT', `/api/accounts/${acc.id}/group`, { group: 'mine' })).data.group, 'mine');
      assert.equal((await call('PUT', `/api/accounts/${acc.id}/group`, { group: 'amis' })).status, 400);
      assert.equal((await call('GET', '/api/accounts')).data[0].group, 'mine');
      assert.equal((await call('PUT', `/api/accounts/${acc.id}/group`, { group: null })).data.group, null);
    } finally {
      await app.close();
    }
  });
});

// Local-time dates so the test does not depend on the machine's time zone.
const NOW = new Date(2026, 10, 28, 12).getTime();
const vid = (y, mo, d, h, views, extra = {}) => ({ published: new Date(y, mo, d, h).toISOString(), stats: { views }, ...extra });

describe('postingInsights', () => {
  test('Thursday evening stands out: ratio, best group, tip', () => {
    // 2026-11-05/12/19 are Thursdays; 2026-11-02/09/16 Mondays.
    const videos = [
      vid(2026, 10, 5, 19, 3000),
      vid(2026, 10, 12, 20, 2800),
      vid(2026, 10, 19, 19, 3200),
      vid(2026, 10, 2, 9, 1000),
      vid(2026, 10, 9, 10, 900),
      vid(2026, 10, 16, 8, 1100),
    ];
    const r = postingInsights(videos, { platform: 'tiktok', now: NOW });
    assert.equal(r.sample, 6);
    assert.equal(r.baseMedian, 1950, 'median of 900, 1000, 1100, 2800, 3000, 3200');
    const day = r.dims.find((d) => d.id === 'day');
    assert.deepEqual(day.rows.map((x) => x.label), ['Lundi', 'Jeudi'], 'week order, empty days hidden');
    assert.equal(day.best.label, 'Jeudi');
    assert.ok(Math.abs(day.best.ratio - 3000 / 1950) < 1e-9);
    const slot = r.dims.find((d) => d.id === 'slot');
    assert.equal(slot.best.label, 'Soir, 18 h – 24 h');
    assert.ok(Math.abs(r.tips[0].ratio - 3000 / 1950) < 1e-9);
    assert.equal(r.tips.length, 2, 'day and slot both qualify; format has no durations');
  });

  test(`a group needs ${INSIGHT_MIN_VIDEOS} videos to be called best`, () => {
    const videos = [vid(2026, 10, 5, 19, 9000), vid(2026, 10, 2, 9, 1000), vid(2026, 10, 9, 10, 1000), vid(2026, 10, 16, 8, 1000)];
    const r = postingInsights(videos, { platform: 'tiktok', now: NOW });
    const day = r.dims.find((d) => d.id === 'day');
    assert.equal(day.best.label, 'Lundi', 'Thursday is higher but has only one video');
    assert.equal(r.tips.length, 0, 'Monday is not above usual');
  });

  test('videos younger than 48 h are left out; nothing to compare without data', () => {
    const fresh = [vid(2026, 10, 27, 20, 50000)];
    assert.equal(postingInsights(fresh, { now: NOW }).sample, 0);
    assert.deepEqual(postingInsights([], { now: NOW }).dims, []);
  });

  test('format: Shorts vs long videos on YouTube, duration buckets on TikTok', () => {
    const yt = [
      vid(2026, 10, 2, 9, 500, { isShort: true }),
      vid(2026, 10, 3, 9, 600, { isShort: true }),
      vid(2026, 10, 4, 9, 700, { isShort: true }),
      vid(2026, 10, 5, 9, 5000, { isShort: false }),
    ];
    const f = postingInsights(yt, { platform: 'youtube', now: NOW }).dims.find((d) => d.id === 'format');
    assert.deepEqual(f.rows.map((x) => [x.label, x.n]), [['Shorts', 3], ['Vidéos longues', 1]]);
    const tt = [vid(2026, 10, 2, 9, 100, { duration: 12 }), vid(2026, 10, 3, 9, 100, { duration: 45 }), vid(2026, 10, 4, 9, 100, { duration: 200 })];
    const d = postingInsights(tt, { platform: 'tiktok', now: NOW }).dims.find((x) => x.id === 'format');
    assert.deepEqual(d.rows.map((x) => x.label), ['Moins de 15 s', '30 s à 1 min', 'Plus de 3 min']);
  });
});

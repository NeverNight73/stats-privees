import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crossedMilestone, detectAlerts, recentViewRate } from '../src/alerts.js';
import { openStore } from '../src/store.js';
import { createApp } from '../server.js';
import { ttProfileHtml, ttEmbedHtml, fakeNet, silentLog } from './helpers.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 10, 23, 12);
const iso = (ms) => new Date(ms).toISOString();
const ALL = { milestone: true, viral: true, drop: true };
const acc = { id: 'tiktok-1', name: 'Lo', platform: 'tiktok', lastRefresh: iso(NOW), lastVideoRefresh: iso(NOW) };

describe('milestones', () => {
  test('crossing detection', () => {
    assert.equal(crossedMilestone(278, 301), null, '250 was already passed');
    assert.equal(crossedMilestone(499, 500), 500);
    assert.equal(crossedMilestone(900, 2600), 2500, 'several crossed at once: the highest one');
    assert.equal(crossedMilestone(1001, 999), null, 'going down never counts');
    assert.equal(crossedMilestone(null, 1000), null, 'first reading is not a crossing');
  });
  test('alert text and key', () => {
    const a = detectAlerts({ account: acc, prevFollowers: 990, snaps: [{ t: iso(NOW), followers: 1004 }], videos: [], enabled: ALL, now: NOW });
    assert.equal(a.length, 1);
    assert.equal(a[0].type, 'milestone');
    assert.equal(a[0].key, 'milestone:tiktok-1:1000');
    assert.match(a[0].title, /Lo a passé 1\s000 abonnés/);
  });
  test('can be turned off', () => {
    const r = detectAlerts({ account: acc, prevFollowers: 990, snaps: [{ t: iso(NOW), followers: 1004 }], videos: [], enabled: { ...ALL, milestone: false }, now: NOW });
    assert.deepEqual(r, []);
  });
});

describe('drops', () => {
  const run = (from, to, approx = false) =>
    detectAlerts({
      account: acc,
      prevFollowers: to,
      snaps: [{ t: iso(NOW - DAY - HOUR), followers: from }, { t: iso(NOW), followers: to, followersApprox: approx }],
      videos: [],
      enabled: ALL,
      now: NOW,
    });
  test('small account: at least 2 % and 10 people', () => {
    assert.equal(run(500, 489).length, 1);
    assert.equal(run(500, 495).length, 0, '-5 is noise');
    assert.equal(run(300, 290).length, 1, '-10 and -3,3 %');
    assert.equal(run(5000, 4990).length, 0, '-10 but only -0,2 %');
  });
  test('big account: 1 000 lost', () => {
    assert.equal(run(162_918_148, 162_917_000).length, 1);
    assert.equal(run(162_918_148, 162_917_500).length, 0);
  });
  test('ignored on rounded YouTube counts', () => {
    assert.equal(run(20_400_000, 20_300_000, true).length, 0);
  });
});

describe('videos taking off', () => {
  const vid = (id, views, publishedAgo, history = []) => ({ id, title: `v${id}`, published: iso(NOW - publishedAgo), updatedAt: iso(NOW), stats: { views }, history });
  test('views per hour from recent history', () => {
    const r = recentViewRate({ history: [{ t: iso(NOW - 2 * HOUR), views: 1000 }, { t: iso(NOW - HOUR), views: 1500 }, { t: iso(NOW), views: 4000 }] }, NOW);
    assert.equal(r.gain, 2500);
    assert.equal(r.perHour, 2500);
    assert.equal(recentViewRate({ history: [{ t: iso(NOW - 10 * 60000), views: 1 }, { t: iso(NOW), views: 9 }] }, NOW), null, 'too close together');
  });
  test('3 times the usual pace raises an alert; a calm video does not', () => {
    // Usual pace of this account: 100 views per hour over each video's life.
    const usual = [vid('a', 2400, 24 * HOUR), vid('b', 4800, 48 * HOUR), vid('c', 7200, 72 * HOUR)];
    const hot = vid('hot', 5000, 3 * HOUR, [{ t: iso(NOW - HOUR), views: 2000 }, { t: iso(NOW), views: 5000 }]);
    const alerts = detectAlerts({ account: acc, prevFollowers: 10, snaps: [{ t: iso(NOW), followers: 10 }], videos: [...usual, hot], enabled: ALL, now: NOW });
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].type, 'viral');
    assert.equal(alerts[0].videoId, 'hot');
    assert.match(alerts[0].body, /\+3\s000 vues/);
    const calm = vid('calm', 5000, 3 * HOUR, [{ t: iso(NOW - HOUR), views: 4900 }, { t: iso(NOW), views: 5000 }]);
    assert.equal(detectAlerts({ account: acc, prevFollowers: 10, snaps: [], videos: [...usual, calm], enabled: ALL, now: NOW }).length, 0);
  });
});

describe('alerts end to end', () => {
  test('a refresh crossing 1 000 raises one alert, visible in the API and status, then marked read', async () => {
    const state = { followers: '990' };
    const net = fakeNet([
      ['https://www.tiktok.com/@moncompte?lang=en', () => ttProfileHtml({ statsV2: { followerCount: state.followers, followingCount: '1', heartCount: '5', videoCount: '3' } })],
      ['https://www.tiktok.com/embed/@moncompte', ttEmbedHtml([])],
    ]);
    const app = await createApp({ dataDir: await mkdtemp(path.join(tmpdir(), 'statsp-ale-')), net, autoSchedule: false, log: silentLog, trackerOptions: { betweenAccountsMs: 0, tiktokDelayMs: 0 } });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const call = async (m, p, b) => (await fetch(base + p, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined })).json();
    const acc = await call('POST', '/api/accounts', { platform: 'tiktok', input: '@moncompte' });
    assert.equal((await call('GET', '/api/alerts')).items.length, 0, 'first reading: no alert');
    state.followers = '1004';
    await call('POST', `/api/accounts/${acc.id}/refresh`);
    const list = await call('GET', '/api/alerts');
    assert.equal(list.items.length, 1);
    assert.equal(list.items[0].accountName, 'Mon Compte');
    assert.equal(list.unread, 1);
    const st = await call('GET', '/api/status');
    assert.equal(st.unreadAlerts, 1);
    assert.equal(st.lastAlertId, 1);
    assert.equal((await call('GET', '/api/alerts?after=1')).items.length, 0);
    state.followers = '1010';
    await call('POST', `/api/accounts/${acc.id}/refresh`);
    assert.equal((await call('GET', '/api/alerts')).items.length, 1, 'same milestone is not raised twice');
    assert.equal((await call('POST', '/api/alerts/read', {})).marked, 1);
    assert.equal((await call('GET', '/api/status')).unreadAlerts, 0);
    await app.close();
  });
});

describe('alert storage', () => {
  test('dedupe by key, unread count, mark read, removed with the account, settings per type', async () => {
    const s = await openStore(await mkdtemp(path.join(tmpdir(), 'statsp-al-')));
    s.addAccount({ id: 'tiktok-1', platform: 'tiktok', key: '1', ref: { kind: 'user', value: 'lo' } });
    const a = { key: 'milestone:tiktok-1:500', type: 'milestone', accountId: 'tiktok-1', title: 't', body: 'b' };
    assert.equal(s.addAlerts([a]).length, 1);
    assert.equal(s.addAlerts([a]).length, 0, 'same key twice');
    assert.equal(s.unreadAlerts(), 1);
    assert.equal(s.lastAlertId(), 1);
    assert.equal(s.markAlertsRead(), 1);
    assert.equal(s.unreadAlerts(), 0);
    s.removeAccount('tiktok-1');
    assert.equal(s.alerts().length, 0);
    assert.deepEqual(s.updateSettings({ alerts: { viral: false } }).alerts, { milestone: true, viral: false, drop: true, record: true });
  });
});

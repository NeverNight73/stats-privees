import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openStore, normalizeDb, sanitizeSettings } from '../src/store.js';
import { createMedia, sniffImage } from '../src/media.js';
import {
  delta,
  dailySeries,
  dailyGains,
  forecast,
  engagementRate,
  viewsPerDay,
  summarizeVideos,
  accountSummary,
  toCsv,
  median,
  DAY,
  HOUR,
} from '../public/lib/metrics.js';
import { fakeNet, JPEG } from './helpers.js';

const tmp = () => mkdtemp(path.join(tmpdir(), 'statsp-'));
const iso = (ms) => new Date(ms).toISOString();
const T0 = Date.UTC(2026, 10, 1, 12);
const account = { id: 'youtube-UCx', platform: 'youtube', key: 'UCx', ref: { kind: 'channel', value: 'UCx' }, name: 'X' };

describe('store', () => {
  test('persists across reopen, keeps snapshots sorted', async () => {
    const dir = await tmp();
    const s = await openStore(dir);
    s.addAccount({ ...account });
    s.addSnapshot(account.id, { t: iso(T0 + DAY), followers: 20 });
    s.addSnapshot(account.id, { t: iso(T0), followers: 10 });
    await s.save();
    const s2 = await openStore(dir);
    assert.equal(s2.listAccounts().length, 1);
    assert.deepEqual(s2.snapshots(account.id).map((x) => x.followers), [10, 20]);
    await rm(dir, { recursive: true, force: true });
  });

  test('corrupt db file is set aside, not overwritten', async () => {
    const dir = await tmp();
    await writeFile(path.join(dir, 'db.json'), '{oops');
    const s = await openStore(dir);
    assert.equal(s.listAccounts().length, 0);
    const files = await readdir(dir);
    assert.ok(files.some((f) => f.startsWith('db.corrupt-')), files.join(','));
    await rm(dir, { recursive: true, force: true });
  });

  test('concurrent saves all land and leave valid JSON', async () => {
    const dir = await tmp();
    const s = await openStore(dir);
    s.addAccount({ ...account });
    await Promise.all(Array.from({ length: 20 }, (_, i) => (s.addSnapshot(account.id, { t: iso(T0 + i * HOUR), followers: i }), s.save())));
    const raw = JSON.parse(await readFile(path.join(dir, 'db.json'), 'utf8'));
    assert.equal(raw.snapshots[account.id].length, 20);
    await rm(dir, { recursive: true, force: true });
  });

  test('upsertVideos merges stats, keeps known values when a refresh lacks them, records history', async () => {
    const s = await openStore(await tmp());
    s.addAccount({ ...account });
    s.upsertVideos(account.id, [{ id: 'a', title: 'A', published: iso(T0), stats: { views: 100, likes: 10 } }], iso(T0));
    s.upsertVideos(account.id, [{ id: 'a', title: 'A2', published: iso(T0), stats: { views: 150, likes: null } }, { id: 'b', title: 'B', published: iso(T0 + DAY), stats: { views: 5 } }], iso(T0 + HOUR));
    const vids = s.videos(account.id);
    assert.deepEqual(vids.map((v) => v.id), ['b', 'a']);
    const a = vids[1];
    assert.equal(a.title, 'A2');
    assert.equal(a.stats.views, 150);
    assert.equal(a.stats.likes, 10);
    assert.deepEqual(a.history.map((h) => h.views), [100, 150]);
  });

  test('removeSnapshot by timestamp', async () => {
    const s = await openStore(await tmp());
    s.addAccount({ ...account });
    s.addSnapshot(account.id, { t: iso(T0), followers: 1 });
    assert.equal(s.removeSnapshot(account.id, iso(T0)), true);
    assert.equal(s.removeSnapshot(account.id, iso(T0)), false);
  });

  test('import merge adds missing only; replace swaps everything', async () => {
    const s = await openStore(await tmp());
    s.addAccount({ ...account });
    s.addSnapshot(account.id, { t: iso(T0), followers: 1 });
    const backup = {
      accounts: [account, { id: 'tiktok-9', platform: 'tiktok', key: '9', ref: { kind: 'user', value: 'nine' } }],
      snapshots: { [account.id]: [{ t: iso(T0), followers: 999 }, { t: iso(T0 + DAY), followers: 2 }], 'tiktok-9': [{ t: iso(T0), followers: 5 }] },
      videos: {},
      settings: { autoRefreshHours: 1 },
    };
    s.importData(backup, 'merge');
    assert.equal(s.listAccounts().length, 2);
    assert.deepEqual(s.snapshots(account.id).map((x) => x.followers), [1, 2]);
    assert.equal(s.settings.autoRefreshHours, 6);
    s.importData(backup, 'replace');
    assert.deepEqual(s.snapshots(account.id).map((x) => x.followers), [999, 2]);
    assert.equal(s.settings.autoRefreshHours, 1);
  });

  test('normalizeDb drops invalid entries (bad ids, platforms, dates)', () => {
    const db = normalizeDb({
      accounts: [
        account,
        account,
        { id: '../evil', platform: 'youtube', ref: { kind: 'channel', value: 'x' } },
        { id: 'abc-1', platform: 'insta', ref: { kind: 'user', value: 'x' } },
        { id: 'abc-2', platform: 'tiktok' },
      ],
      snapshots: { [account.id]: [{ t: 'not a date', followers: 1 }, { t: iso(T0), followers: '42', views: 'x' }] },
    });
    assert.equal(db.accounts.length, 1);
    assert.deepEqual(db.snapshots[account.id], [
      { t: iso(T0), followers: 42, views: null, likes: null, videos: null, following: null, followersApprox: false, source: 'auto' },
    ]);
    assert.deepEqual(normalizeDb(null).accounts, []);
  });

  test('sanitizeSettings', () => {
    assert.deepEqual(sanitizeSettings({ autoRefreshHours: 0 }), { autoRefreshHours: 0, tiktokDetailed: true, alerts: { milestone: true, viral: true, drop: true, record: true }, recapHour: 20, keepDays: 0, checkUpdates: true });
    assert.equal(sanitizeSettings({ autoRefreshHours: 30 / 3600 }).autoRefreshHours, 30 / 3600, '30 s allowed');
    assert.equal(sanitizeSettings({ autoRefreshHours: 1 / 3600 }).autoRefreshHours, 30 / 3600, 'never faster than 30 s');
    assert.equal(sanitizeSettings({ autoRefreshHours: 9999 }).autoRefreshHours, 168);
    assert.equal(sanitizeSettings({ autoRefreshHours: -3 }).autoRefreshHours, 6);
    assert.equal(sanitizeSettings({ autoRefreshHours: 'abc' }).autoRefreshHours, 6);
    assert.equal(sanitizeSettings({ tiktokDetailed: false }).tiktokDetailed, false);
  });
});

describe('media cache', () => {
  test('downloads images once, rejects non-images, refuses path tricks', async () => {
    const dir = await tmp();
    const net = fakeNet([['https://img/ok', JPEG], ['https://img/html', '<html>']]);
    const media = await createMedia(dir, net);
    assert.equal(await media.cache('https://img/ok', 'acc_v_1'), 'acc_v_1.img');
    assert.equal(await media.cache('https://img/ok', 'acc_v_1'), 'acc_v_1.img');
    assert.equal(net.calls.length, 1);
    assert.equal(await media.cache('https://img/html', 'acc_v_2'), null);
    assert.equal(await media.cache(null, 'acc_v_3'), null);
    assert.equal(await media.cache('https://img/missing', 'acc_v_4'), null);
    assert.equal((await media.read('acc_v_1.img')).type, 'image/jpeg');
    assert.equal(await media.read('../db.json'), null);
    assert.equal(await media.read('..\\db.img'), null);
    await media.removeByPrefix('acc_');
    assert.equal(await media.read('acc_v_1.img'), null);
    await rm(dir, { recursive: true, force: true });
  });
  test('sniffImage', () => {
    assert.equal(sniffImage(JPEG), 'image/jpeg');
    assert.equal(sniffImage(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
    assert.equal(sniffImage(Buffer.from('<!doctype html>')), null);
  });
});

describe('metrics', () => {
  const snaps = [
    { t: iso(T0), followers: 100, views: 1000 },
    { t: iso(T0 + DAY), followers: 110, views: null },
    { t: iso(T0 + 7 * DAY), followers: 170, views: 3000 },
    { t: iso(T0 + 8 * DAY), followers: 180, views: 3500 },
  ];

  test('delta over 1 day, 7 days and longer than history', () => {
    assert.deepEqual(delta(snaps, 'followers', DAY), { abs: 10, pct: 10 / 170, from: iso(T0 + 7 * DAY), to: iso(T0 + 8 * DAY), partial: false });
    assert.equal(delta(snaps, 'followers', 7 * DAY).abs, 70);
    const d30 = delta(snaps, 'followers', 30 * DAY);
    assert.equal(d30.abs, 80);
    assert.equal(d30.partial, true);
  });
  test('delta skips missing values and handles tiny histories', () => {
    assert.equal(delta(snaps, 'views', 7 * DAY).abs, 2500); // base = T0 (T0+1d has null views)
    assert.equal(delta([snaps[0]], 'followers', DAY), null);
    assert.equal(delta([], 'followers', DAY), null);
    assert.equal(delta(snaps, 'likes', DAY), null);
  });
  test('daily series keeps last value per day; gains', () => {
    const local = (h) => new Date(2026, 10, 1, h).toISOString();
    const s = [{ t: local(8), followers: 1 }, { t: local(20), followers: 5 }, { t: new Date(2026, 10, 2, 9).toISOString(), followers: 9 }];
    const series = dailySeries(s, 'followers');
    assert.deepEqual(series.map((p) => [p.day, p.value]), [['2026-11-01', 5], ['2026-11-02', 9]]);
    assert.deepEqual(dailyGains(series).map((g) => g.gain), [4]);
  });
  test('forecast is linear and needs enough history', () => {
    const lin = Array.from({ length: 8 }, (_, i) => ({ t: iso(T0 + i * DAY), followers: 1000 + i * 50 }));
    const f = forecast(lin, 'followers');
    assert.ok(Math.abs(f.perDay - 50) < 1e-6);
    assert.equal(f.value, 1350 + 30 * 50);
    assert.equal(forecast(lin.slice(0, 1), 'followers'), null);
    assert.equal(forecast([{ t: iso(T0), followers: 1 }, { t: iso(T0 + HOUR), followers: 2 }], 'followers'), null);
  });
  test('engagement and views per day', () => {
    assert.equal(engagementRate({ views: 1000, likes: 50, comments: 30, shares: 20 }), 0.1);
    assert.equal(engagementRate({ views: 1000, likes: 50, comments: null, shares: null }), 0.05);
    assert.equal(engagementRate({ views: 0, likes: 5 }), null);
    assert.equal(engagementRate({ views: 100, likes: null }), null);
    const v = { published: iso(T0), stats: { views: 1000 } };
    assert.equal(viewsPerDay(v, T0 + 10 * DAY), 100);
    assert.equal(viewsPerDay(v, T0 + HOUR), 1000);
    assert.equal(viewsPerDay({ stats: { views: 1 } }), null);
  });
  test('summaries', () => {
    const vids = [
      { id: 'a', title: 'A', published: iso(T0), stats: { views: 100, likes: 10 } },
      { id: 'b', title: 'B', published: iso(T0 + 7 * DAY), stats: { views: 300, likes: 30 } },
      { id: 'c', title: 'C', published: null, stats: { views: null } },
    ];
    const s = summarizeVideos(vids, T0 + 8 * DAY);
    assert.equal(s.avgViews, 200);
    assert.equal(s.medianViews, 200);
    assert.equal(s.best.id, 'b');
    assert.equal(s.postsPerWeek, 1);
    assert.ok(Math.abs(s.daysSinceLastPost - 1) < 1e-9);
    assert.ok(Math.abs(s.avgEngagement - 0.1) < 1e-12);
    assert.equal(median([3, 1, 2]), 2);
    const sum = accountSummary({ platform: 'tiktok' }, snaps, vids);
    assert.equal(sum.reachField, 'likes');
    assert.equal(sum.deltas.followers.d7.abs, 70);
    assert.equal(sum.videos.best.views, 300);
  });
  test('a partial manual snapshot does not hide the other counters', () => {
    const s = [
      { t: iso(T0), followers: 100, followersApprox: true, views: 5000, videos: 10 },
      { t: iso(T0 + DAY), followers: 120, followersApprox: false, views: null, videos: null },
    ];
    const l = accountSummary({ platform: 'youtube' }, s, []).latest;
    assert.deepEqual(l, { t: iso(T0 + DAY), followers: 120, followersApprox: false, views: 5000, likes: null, videos: 10, following: null });
    assert.equal(accountSummary({ platform: 'youtube' }, [], []).latest, null);
  });
  test('CSV escaping and BOM', () => {
    const csv = toCsv([{ a: 'x;y', b: 'he said "hi"', c: null }], [
      { label: 'a', get: (r) => r.a },
      { label: 'b', get: (r) => r.b },
      { label: 'c', get: (r) => r.c },
    ]);
    assert.equal(csv, '﻿a;b;c\r\n"x;y";"he said ""hi""";\r\n');
  });
});

// "En direct" mode: readings every 30 s must stay light, polite to the sites, and cheap to store.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openStore, thinSnapshots, MIN_REFRESH_HOURS } from '../src/store.js';
import { createMedia } from '../src/media.js';
import { createTracker, accountDueAt, nextDueAt } from '../src/tracker.js';
import { splitVideos } from '../public/lib/metrics.js';
import { ytAboutHtml, ytRss, ttProfileHtml, ttEmbedHtml, ttVideoHtml, ttId, fakeNet, JPEG, CHANNEL_ID, silentLog } from './helpers.js';

const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString();
const tmp = () => mkdtemp(path.join(tmpdir(), 'statsp-live-'));

describe('30-second schedule', () => {
  test('due 30 s after the last reading', () => {
    const t = Date.UTC(2026, 10, 23, 12);
    assert.equal(accountDueAt({ lastRefresh: iso(t) }, MIN_REFRESH_HOURS), t + 30000);
  });
  test('after an error (captcha…), wait 5 min instead of 30 s', () => {
    const t = Date.UTC(2026, 10, 23, 12);
    assert.equal(accountDueAt({ lastRefresh: iso(t - MIN), lastError: { at: iso(t) } }, MIN_REFRESH_HOURS), t + 5 * MIN);
    assert.equal(nextDueAt([{ lastRefresh: iso(t) }, { lastRefresh: iso(t - MIN), lastError: { at: iso(t) } }], MIN_REFRESH_HOURS), t + 30000);
  });
});

describe('history stays light', () => {
  test('thinning: all points for 6 h, one per 10 min up to 7 days, one per hour after; manual kept', () => {
    const now = Date.UTC(2026, 10, 23, 12);
    const list = [];
    for (let t = now - 10 * DAY; t <= now; t += 30000) list.push({ t: iso(t), followers: t, source: 'auto' });
    list.splice(100, 0, { t: iso(now - 10 * DAY + 30000 * 100 + 1), followers: 1, source: 'manual' });
    const out = thinSnapshots(list, now);
    const recent = out.filter((s) => now - Date.parse(s.t) < 6 * HOUR).length;
    const mid = out.filter((s) => {
      const a = now - Date.parse(s.t);
      return a >= 6 * HOUR && a < 7 * DAY;
    }).length;
    const old = out.filter((s) => now - Date.parse(s.t) >= 7 * DAY && s.source === 'auto').length;
    assert.ok(Math.abs(recent - 720) <= 2, `recent=${recent}`);
    assert.ok(Math.abs(mid - (7 * DAY - 6 * HOUR) / (10 * MIN)) <= 2, `mid=${mid}`);
    assert.ok(Math.abs(old - 72) <= 2, `old=${old}`);
    assert.equal(out.filter((s) => s.source === 'manual').length, 1);
    assert.ok(out.length < 2000, `${out.length} points instead of ${list.length}`);
    assert.equal(Date.parse(out[out.length - 1].t), now);
  });

  test('an identical automatic reading within 15 min adds no point; a change or a manual reading does', async () => {
    const s = await openStore(await tmp());
    s.addAccount({ id: 'tiktok-1', platform: 'tiktok', key: '1', ref: { kind: 'user', value: 'a' } });
    const t = Date.now();
    s.addSnapshot('tiktok-1', { t: iso(t - 2 * MIN), followers: 10, likes: 5, source: 'auto' });
    s.addSnapshot('tiktok-1', { t: iso(t - MIN), followers: 10, likes: 5, source: 'auto' });
    assert.equal(s.snapshots('tiktok-1').length, 1, 'identical: skipped');
    s.addSnapshot('tiktok-1', { t: iso(t - 30000), followers: 11, likes: 5, source: 'auto' });
    s.addSnapshot('tiktok-1', { t: iso(t), followers: 11, likes: 5, source: 'manual' });
    assert.equal(s.snapshots('tiktok-1').length, 3);
  });

  test('frequent readings are written in batches; flush writes the rest; revision moves at once', async () => {
    const dir = await tmp();
    const s = await openStore(dir);
    s.addAccount({ id: 'tiktok-1', platform: 'tiktok', key: '1', ref: { kind: 'user', value: 'a' } });
    await s.save();
    const r0 = s.revision;
    s.addSnapshot('tiktok-1', { t: iso(Date.now()), followers: 1 });
    s.saveLater(60000);
    assert.ok(s.revision > r0);
    const onDisk = JSON.parse(await readFile(path.join(dir, 'db.json'), 'utf8'));
    assert.equal(onDisk.snapshots['tiktok-1'].length, 0, 'not written yet');
    await s.flush();
    const flushed = JSON.parse(await readFile(path.join(dir, 'db.json'), 'utf8'));
    assert.equal(flushed.snapshots['tiktok-1'].length, 1);
    await rm(dir, { recursive: true, force: true });
  });
});

describe('light readings', () => {
  async function setup(routes) {
    const dir = await tmp();
    const store = await openStore(dir);
    const net = fakeNet(routes);
    const media = await createMedia(path.join(dir, 'media'), net);
    const tracker = createTracker({ store, net, media, log: silentLog, betweenAccountsMs: 0, tiktokDelayMs: 0 });
    return { dir, store, net, tracker };
  }

  test('YouTube: counters only between video readings; a manual refresh reads videos', async () => {
    const { dir, store, net, tracker } = await setup([
      [/\/about/, ytAboutHtml()],
      ['https://www.youtube.com/feeds/', ytRss([{ id: 'v1', title: 'A', published: '2026-11-20T10:00:00+00:00', views: 10, likes: 1 }])],
      ['https://i.ytimg.com/', JPEG],
      ['https://yt3.example/', JPEG],
    ]);
    const acc = await tracker.addAccount('youtube', '@MaChaine');
    const rss = () => net.calls.filter((u) => u.includes('/feeds/')).length;
    assert.equal(rss(), 1);
    await tracker.refreshAccount(acc.id); // scheduled-style reading
    assert.equal(rss(), 1, 'no feed request on a light reading');
    assert.ok(Date.parse(acc.lastRefresh) >= Date.parse(acc.lastVideoRefresh));
    assert.equal(splitVideos(acc, store.videos(acc.id)).archived.length, 0, 'videos are not wrongly archived');
    await tracker.refreshAccount(acc.id, { full: true });
    assert.equal(rss(), 2, 'manual refresh re-reads the videos');
    tracker.stop();
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  });

  test('TikTok: one profile request per light reading', async () => {
    const id = ttId(1795205417);
    const { dir, store, net, tracker } = await setup([
      ['https://www.tiktok.com/@moncompte?lang=en', ttProfileHtml()],
      ['https://www.tiktok.com/embed/@moncompte', ttEmbedHtml([{ id, desc: 'x', views: 5 }])],
      [/\/video\//, ttVideoHtml({ id })],
      ['https://p16.example/', JPEG],
    ]);
    const acc = await tracker.addAccount('tiktok', '@moncompte');
    const before = net.calls.length;
    await tracker.refreshAccount(acc.id);
    assert.deepEqual(net.calls.slice(before), ['https://www.tiktok.com/@moncompte?lang=en']);
    tracker.stop();
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  });

  test('the scheduler plans the next reading about 30 s ahead', async () => {
    const { dir, store, tracker } = await setup([
      [/\/about/, ytAboutHtml()],
      ['https://www.youtube.com/feeds/', ytRss([])],
      ['https://yt3.example/', JPEG],
    ]);
    store.updateSettings({ autoRefreshHours: MIN_REFRESH_HOURS });
    await tracker.addAccount('youtube', `https://www.youtube.com/channel/${CHANNEL_ID}`);
    tracker.schedule();
    const wait = Date.parse(tracker.status().nextRunAt) - Date.now();
    tracker.stop();
    assert.ok(wait >= 14000 && wait <= 31000, `next run in ${wait} ms`);
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  });
});

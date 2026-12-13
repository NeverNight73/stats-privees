// Following one specific video: link parsing, watch page reading, cadence, API.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseVideoInput } from '../src/watch.js';
import { parseYouTubeWatch } from '../src/youtube.js';
import { watchDueAt } from '../src/tracker.js';
import { createApp } from '../server.js';
import { ttVideoHtml, ttId, fakeNet, JPEG, silentLog } from './helpers.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;

function watchHtml({ id = 'abcdefghijk', views = 1500, likes = 90, comments = '1.2K', status = 'OK' } = {}) {
  const player =
    status === 'OK'
      ? {
          videoDetails: { videoId: id, title: 'Ma vidéo', author: 'Ma Chaîne', channelId: 'UCabcdefghijklmnopqrstuv', viewCount: String(views), lengthSeconds: '42' },
          microformat: { playerMicroformatRenderer: { publishDate: '2026-11-23T10:00:00-08:00' } },
          playabilityStatus: { status: 'OK' },
        }
      : { playabilityStatus: { status, reason: 'Video unavailable' } };
  return `<script>var ytInitialPlayerResponse = ${JSON.stringify(player)};</script>
    <script>var ytInitialData = {"x":"like this video along with ${likes.toLocaleString('en-US')} other people","p":{"title":{"runs":[{"text":"Comments"}]},"contextualInfo":{"runs":[{"text":"${comments}"}]}},"isShortsEligible":true};</script>`;
}

describe('video links', () => {
  const ok = [
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3', { platform: 'youtube', videoId: 'dQw4w9WgXcQ', short: false }],
    ['youtu.be/dQw4w9WgXcQ', { platform: 'youtube', videoId: 'dQw4w9WgXcQ', short: false }],
    ['https://youtube.com/shorts/dnbLdUyozKM?si=x', { platform: 'youtube', videoId: 'dnbLdUyozKM', short: true }],
    ['https://www.tiktok.com/@khaby.lame/video/7710348513128828191?lang=fr', { platform: 'tiktok', videoId: '7710348513128828191', user: 'khaby.lame' }],
    ['https://vm.tiktok.com/ZMabc/', { platform: 'tiktok', shortUrl: 'https://vm.tiktok.com/ZMabc/' }],
  ];
  for (const [input, expected] of ok) test(input, () => assert.deepEqual(parseVideoInput(input), expected));
  for (const bad of ['', 'https://www.youtube.com/@MrBeast', 'https://www.youtube.com/watch?v=short', 'https://www.tiktok.com/@x', 'https://example.com/video/123']) {
    test(`rejects ${JSON.stringify(bad)}`, () => assert.throws(() => parseVideoInput(bad), { name: 'UserError' }));
  }
});

describe('YouTube watch page', () => {
  test('exact views and likes, rounded comments, date, duration', () => {
    const w = parseYouTubeWatch(watchHtml());
    assert.equal(w.views, 1500);
    assert.equal(w.likes, 90);
    assert.equal(w.comments, 1200);
    assert.equal(w.commentsApprox, true);
    assert.equal(w.duration, 42);
    assert.equal(w.published, '2026-11-23T18:00:00.000Z');
    assert.equal(w.channelId, 'UCabcdefghijklmnopqrstuv');
  });
  test('unavailable video and unreadable page', () => {
    assert.throws(() => parseYouTubeWatch(watchHtml({ status: 'ERROR' })), { name: 'UserError', status: 404 });
    assert.throws(() => parseYouTubeWatch('<html></html>'), { name: 'ScrapeError' });
  });
});

describe('cadence', () => {
  const now = Date.UTC(2026, 10, 24, 12);
  test('every 15 min during the first 48 h, then every hour', () => {
    const iso = (ms) => new Date(ms).toISOString();
    assert.equal(watchDueAt({ published: iso(now - 3 * HOUR), lastRefresh: iso(now) }, now), now + 15 * 60000);
    assert.equal(watchDueAt({ published: iso(now - 3 * DAY), lastRefresh: iso(now) }, now), now + HOUR);
    assert.equal(watchDueAt({ published: iso(now - 3 * DAY), lastRefresh: iso(now - HOUR), lastError: { at: iso(now) } }, now), now + HOUR, 'after an error: wait a full interval');
  });
});

describe('followed videos API', () => {
  test('add, duplicate, refresh with history and 1 000-view alert, CSV, TikTok, remove', async () => {
    const state = { views: 900 };
    const tt = ttId(1795205417);
    const net = fakeNet([
      ['https://www.youtube.com/watch?v=abcdefghijk', () => watchHtml({ views: state.views })],
      [`https://www.tiktok.com/@moncompte/video/${tt}`, ttVideoHtml({ id: tt, views: 5000, likes: 400 })],
      ['https://i.ytimg.com/', JPEG],
      ['https://p16.example/', JPEG],
    ]);
    const app = await createApp({ dataDir: await mkdtemp(path.join(tmpdir(), 'statsp-watch-')), net, autoSchedule: false, log: silentLog, trackerOptions: { betweenAccountsMs: 0 } });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const call = async (m, p, b) => {
      const res = await fetch(base + p, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined });
      return { status: res.status, data: res.status === 204 ? null : res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
    };
    try {
    const add = await call('POST', '/api/videos', { input: 'https://youtu.be/abcdefghijk' });
    assert.equal(add.status, 201, JSON.stringify(add.data));
    assert.equal(add.data.id, 'youtube-abcdefghijk');
    assert.equal(add.data.isShort, true, 'Shorts-eligible and under 3 min');
    assert.equal(add.data.url, 'https://www.youtube.com/shorts/abcdefghijk');
    assert.equal(add.data.thumb, 'watch_youtube-abcdefghijk.img');
    assert.equal((await call('POST', '/api/videos', { input: 'https://www.youtube.com/watch?v=abcdefghijk' })).status, 409);
    state.views = 1200;
    await call('POST', '/api/videos/youtube-abcdefghijk/refresh');
    const detail = (await call('GET', '/api/videos/youtube-abcdefghijk')).data;
    assert.deepEqual(detail.history.map((h) => h.views), [900, 1200]);
    assert.equal(detail.gain1h.abs, 300);
    const alerts = (await call('GET', '/api/alerts')).data.items;
    assert.equal(alerts.length, 1);
    assert.match(alerts[0].title, /a passé 1\s000 vues/);
    assert.equal(alerts[0].videoId, 'youtube-abcdefghijk');
    const csv = (await call('GET', '/api/videos/youtube-abcdefghijk/history.csv')).data;
    assert.match(csv, /^﻿?date;vues;likes/, 'fetch().text() drops the BOM the server sends');
    const t = await call('POST', '/api/videos', { input: `https://www.tiktok.com/@moncompte/video/${tt}` });
    assert.equal(t.status, 201, JSON.stringify(t.data));
    assert.equal(t.data.stats.likes, 400);
    assert.equal((await call('GET', '/api/videos')).data.length, 2);
    assert.equal((await call('DELETE', '/api/videos/youtube-abcdefghijk')).status, 204);
    assert.equal((await call('GET', '/api/videos/youtube-abcdefghijk')).status, 404);
    assert.equal((await call('POST', '/api/videos', { input: 'https://www.youtube.com/@x' })).status, 400);
    } finally {
      await app.close();
    }
  });
});

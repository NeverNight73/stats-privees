// One test per bug fixed during the review, so they cannot come back silently.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm, writeFile, stat } from 'node:fs/promises';
import { createMedia, MAX_IMAGE_BYTES } from '../src/media.js';
import { parseTikTokVideo } from '../src/tiktok.js';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';
import { normalizeDb } from '../src/store.js';
import { textOf, parseChannelPage } from '../src/youtube.js';
import { splitVideos, accountSummary, toCsv } from '../public/lib/metrics.js';
import { ytAboutHtml, ytRss, ttVideoHtml, ttId, fakeNet, JPEG, CHANNEL_ID, silentLog } from './helpers.js';

const YT_ID = `youtube-${CHANNEL_ID}`;

describe('server hardening', () => {
  let app;
  let base;
  let dir;
  const state = { entries: [{ id: 'v1', title: '=HYPERLINK("http://evil","clic")', published: '2026-11-20T10:00:00+00:00', views: 10, likes: 1 }], gate: null };

  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'statsp-reg-'));
    const net = fakeNet([
      [/youtube\.com\/(@MaChaine|channel\/UC\w+)\/about/, () => ytAboutHtml()],
      ['https://www.youtube.com/feeds/videos.xml', () => ytRss(state.entries)],
      ['https://i.ytimg.com/vi/slow/', async () => (await state.gate, JPEG)],
      ['https://i.ytimg.com/', JPEG],
      ['https://yt3.example/', JPEG],
    ]);
    app = await createApp({ dataDir: dir, net, autoSchedule: false, log: silentLog, trackerOptions: { betweenAccountsMs: 0, tiktokDelayMs: 0 } });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${app.server.address().port}`;
    app.net = net;
  });
  after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  const call = async (method, p, body, headers = {}) => {
    const res = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...headers }, body });
    return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json().catch(() => null) : await res.text() };
  };
  const rawGet = (p) =>
    new Promise((resolve, reject) => {
      http.get(base + p, (res) => {
        res.resume();
        resolve(res.statusCode);
      }).on('error', reject);
    });

  test('another app on a different local port cannot write (Origin must match exactly)', async () => {
    const port = Number(new URL(base).port) + 1;
    assert.equal((await call('PUT', '/api/settings', '{"autoRefreshHours":3}', { origin: `http://127.0.0.1:${port}` })).status, 403);
    assert.equal((await call('PUT', '/api/settings', '{"autoRefreshHours":3}', { origin: `http://localhost:${port}` })).status, 403);
    assert.equal((await call('PUT', '/api/settings', '{"autoRefreshHours":3}', { origin: base })).status, 200);
    assert.equal((await call('PUT', '/api/settings', '{"autoRefreshHours":3}', { origin: 'null' })).status, 403);
  });

  test('JSON bodies that are not objects give 400, not a crash (500)', async () => {
    for (const body of ['null', '[]', '42', '"texte"']) {
      const r = await call('POST', '/api/accounts', body);
      assert.equal(r.status, 400, body);
      assert.match(r.data.error, /Objet JSON attendu/);
    }
  });

  test('malformed percent-encoding in the URL gives 400, not 500', async () => {
    assert.equal(await rawGet('/api/accounts/%E0%A4%A'), 400);
  });

  test('a failed add leaves no ghost account blocking the retry', async () => {
    const realSave = app.store.save;
    app.store.save = () => Promise.reject(new Error('disque plein'));
    const failed = await call('POST', '/api/accounts', JSON.stringify({ platform: 'youtube', input: '@MaChaine' }));
    app.store.save = realSave;
    assert.equal(failed.status, 500);
    assert.equal((await call('GET', `/api/accounts/${YT_ID}`)).status, 404);
    const retry = await call('POST', '/api/accounts', JSON.stringify({ platform: 'youtube', input: '@MaChaine' }));
    assert.equal(retry.status, 201, JSON.stringify(retry.data));
  });

  test('CSV export neutralises spreadsheet formulas in video titles', async () => {
    const csv = (await call('GET', `/api/accounts/${YT_ID}/videos.csv`)).data;
    assert.match(csv, /"'=HYPERLINK\(""http:\/\/evil"",""clic""\)"/);
    const row = toCsv([{ a: '-5', b: -5, c: '+33 6', d: '@x' }], ['a', 'b', 'c', 'd'].map((k) => ({ label: k, get: (r) => r[k] }))).split('\r\n')[1];
    assert.equal(row, "'-5;-5;'+33 6;'@x");
  });

  test('deleting an account during a refresh writes no orphan data', async () => {
    let release;
    state.gate = new Promise((r) => (release = r));
    state.entries = [...state.entries, { id: 'slow', title: 'lent', published: '2026-11-21T10:00:00+00:00', views: 5, likes: 0 }];
    const refreshing = call('POST', `/api/accounts/${YT_ID}/refresh`);
    for (let i = 0; i < 200 && !app.net.calls.some((u) => u.includes('/vi/slow/')); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(app.net.calls.some((u) => u.includes('/vi/slow/')), 'the slow thumbnail download started');
    assert.equal((await call('DELETE', `/api/accounts/${YT_ID}`)).status, 204);
    release();
    assert.equal((await refreshing).status, 404);
    const db = app.store.exportData();
    assert.equal(db.accounts.length, 0);
    assert.equal(db.snapshots[YT_ID], undefined);
    assert.equal(db.videos[YT_ID], undefined);
  });
});

describe('lightweight thumbnails', () => {
  test('TikTok: the ~10 KB 240 px cover is preferred over the full-size one', () => {
    const id = ttId(1795205417);
    assert.equal(parseTikTokVideo(ttVideoHtml({ id })).coverUrl, 'https://p16.example/cover-240.jpeg');
  });
  test('oversized images are refused, and an oversized cached file gets replaced', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'statsp-media-'));
    const big = Buffer.concat([JPEG, Buffer.alloc(MAX_IMAGE_BYTES)]);
    const net = fakeNet([['https://img/big', big], ['https://img/small', JPEG]]);
    const media = await createMedia(dir, net);
    assert.equal(await media.cache('https://img/big', 'k1'), null);
    await writeFile(path.join(dir, 'k2.img'), big); // left by an older version
    assert.equal(await media.cache('https://img/small', 'k2'), 'k2.img');
    assert.equal((await stat(path.join(dir, 'k2.img'))).size, JPEG.length);
    await rm(dir, { recursive: true, force: true });
  });
});

describe('data hygiene', () => {
  test('imported/loaded accounts keep only known, well-typed fields', () => {
    const db = normalizeDb({
      accounts: [
        {
          id: 'youtube-UC1',
          platform: 'youtube',
          ref: { kind: 'channel', value: 'UC1' },
          name: { evil: true },
          avatar: '../../db.json',
          lastError: 'boom',
          lastRefresh: 'pas une date',
          injected: '<script>',
          meta: { country: 42, description: 'ok' },
        },
      ],
    });
    const a = db.accounts[0];
    assert.equal(a.name, 'UC1');
    assert.equal(a.avatar, null);
    assert.equal(a.lastError, null);
    assert.equal(a.lastRefresh, null);
    assert.equal(a.injected, undefined);
    assert.equal(a.meta.country, null);
    assert.equal(a.meta.description, 'ok');
    assert.equal(a.key, 'UC1');
  });

  test('videos dropped from the public feed are archived and leave the averages', () => {
    const t = '2026-11-23T12:00:00.000Z';
    const old = '2026-11-01T12:00:00.000Z';
    const account = { platform: 'youtube', lastRefresh: t };
    const videos = [
      { id: 'new', updatedAt: t, published: t, stats: { views: 100 } },
      { id: 'old', updatedAt: old, published: old, stats: { views: 1_000_000 } },
    ];
    const { current, archived } = splitVideos(account, videos);
    assert.deepEqual(current.map((v) => v.id), ['new']);
    assert.deepEqual(archived.map((v) => v.id), ['old']);
    assert.equal(accountSummary(account, [], videos).videos.medianViews, 100);
    // Unknown refresh time (e.g. old backup): nothing is hidden.
    assert.equal(splitVideos({ lastRefresh: null }, videos).current.length, 2);
  });

  test('YouTube text fields in any of their shapes', () => {
    assert.equal(textOf('1 video'), '1 video');
    assert.equal(textOf({ content: '2 videos' }), '2 videos');
    assert.equal(textOf({ simpleText: '3 videos' }), '3 videos');
    assert.equal(textOf({ runs: [{ text: '4' }, { text: ' videos' }] }), '4 videos');
    assert.equal(textOf(42), null);
    const html = ytAboutHtml().replace('"videoCountText":"89 videos"', '"videoCountText":{"runs":[{"text":"89"},{"text":" videos"}]}');
    assert.deepEqual(parseChannelPage(html).videos, { value: 89, approx: false });
  });
});

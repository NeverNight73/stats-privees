// Reader health: error kinds, alert after repeated unreadable pages, recovery, daily check, API.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { classifyError, createHealth, BROKEN_AFTER, CHECK_EVERY_MS, REFERENCE } from '../src/health.js';
import { openStore } from '../src/store.js';
import { FetchError } from '../src/net.js';
import { ScrapeError, UserError } from '../src/util.js';
import { createApp } from '../server.js';
import { fakeNet, silentLog, ytAboutHtml, ytRss, JPEG, CHANNEL_ID } from './helpers.js';

describe('error kinds', () => {
  test('network, block, site error, unreadable page, one account', () => {
    assert.equal(classifyError(new FetchError('Délai dépassé')), 'offline');
    assert.equal(classifyError(new FetchError('429', { status: 429 })), 'blocked');
    assert.equal(classifyError(new FetchError('403', { status: 403 })), 'blocked');
    assert.equal(classifyError(new FetchError('500', { status: 500 })), 'site');
    assert.equal(classifyError(new ScrapeError('Page YouTube illisible')), 'reader');
    assert.equal(classifyError(new UserError('Chaîne YouTube introuvable.', 404)), 'account');
  });
});

describe('reader monitor', () => {
  let dir;
  let store;
  let t;
  let health;
  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'statsp-health-'));
    store = await openStore(dir);
    t = Date.UTC(2026, 10, 28, 8);
    health = createHealth({ store, net: null, log: silentLog, now: () => t });
  });
  after(async () => {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  });

  test('one alert after 3 unreadable pages in a row, none for a single hiccup', () => {
    const broken = new ScrapeError('Page YouTube illisible (structure inattendue).');
    assert.equal(BROKEN_AFTER, 3);
    assert.deepEqual(health.record('youtube', broken), []);
    health.record('youtube', null); // another account read fine: the reader works
    assert.equal(store.health.youtube.failStreak, 0);
    assert.deepEqual(health.record('youtube', broken), []);
    assert.deepEqual(health.record('youtube', broken), []);
    assert.equal(store.health.youtube.status, 'ok', 'not yet');
    const raised = health.record('youtube', broken);
    assert.equal(raised.length, 1);
    assert.equal(raised[0].type, 'reader');
    assert.match(raised[0].title, /YouTube ne s’actualisent plus/);
    assert.match(raised[0].body, /structure inattendue/);
    assert.equal(store.health.youtube.status, 'reader');
    assert.deepEqual(health.record('youtube', broken), [], 'said once');
    health.record('youtube', new FetchError('Délai dépassé'));
    assert.equal(store.health.youtube.status, 'reader', 'a network error does not hide the broken reader');
    assert.equal(store.health.tiktok.status, 'unknown', 'TikTok is not affected');
  });

  test('works again: status ok and a recovery alert', () => {
    t += 3600000;
    const raised = health.record('youtube', null);
    assert.equal(raised.length, 1);
    assert.match(raised[0].title, /YouTube s’actualisent de nouveau/);
    assert.deepEqual(
      { status: store.health.youtube.status, streak: store.health.youtube.failStreak, since: store.health.youtube.brokenSince },
      { status: 'ok', streak: 0, since: null },
    );
  });

  test('temporary trouble is shown but never alerts; one account’s problem is ignored', () => {
    assert.deepEqual(health.record('tiktok', new FetchError('429', { status: 429 })), []);
    assert.equal(store.health.tiktok.status, 'blocked');
    health.record('tiktok', new FetchError('Erreur réseau'));
    assert.equal(store.health.tiktok.status, 'offline');
    const before = { ...store.health.tiktok };
    health.record('tiktok', new UserError('Compte TikTok introuvable.', 404));
    assert.deepEqual(store.health.tiktok, before);
  });

  test('daily check reads the reference account of followed platforms only, once a day', async () => {
    const calls = [];
    const ok = { name: 'YouTube', stats: { followers: 1e6 }, videos: [{ id: 'x' }] };
    const fetchers = {
      youtube: async (input) => {
        calls.push(['youtube', input]);
        return ok;
      },
      tiktok: async (input) => {
        calls.push(['tiktok', input]);
        return { name: 'TikTok', stats: { followers: null }, videos: [] };
      },
    };
    const h = createHealth({ store, net: null, log: silentLog, now: () => t, fetchers });
    await h.check();
    assert.deepEqual(calls, [], 'nothing followed: nothing to check');
    store.addAccount({ id: 'youtube-UCx', platform: 'youtube', key: 'UCx', ref: { kind: 'channel', value: 'UCx' }, name: 'x', addedAt: new Date(t).toISOString() });
    await h.check();
    assert.deepEqual(calls, [['youtube', REFERENCE.youtube]]);
    assert.equal(store.health.youtube.checkOk, true);
    assert.equal(store.health.lastCheckAt, new Date(t).toISOString());
    t += CHECK_EVERY_MS - 60000;
    await h.check();
    assert.equal(calls.length, 1, 'not again within 24 h');
    store.addAccount({ id: 'tiktok-1', platform: 'tiktok', key: '1', ref: { kind: 'user', value: 'y' }, name: 'y', addedAt: new Date(t).toISOString() });
    await h.check({ force: true });
    assert.deepEqual(calls.slice(1), [
      ['youtube', REFERENCE.youtube],
      ['tiktok', REFERENCE.tiktok],
    ]);
    assert.equal(store.health.tiktok.checkOk, false, 'followers missing on the reference account');
    assert.match(store.health.tiktok.message, /abonnés illisible/);
  });
});

describe('reader monitor in the app', () => {
  let app;
  let dir;
  let base;
  const state = { broken: false };
  const net = fakeNet([
    [/youtube\.com\/(@MaChaine|channel\/UC\w+)\/about/, () => (state.broken ? '<html><body>nouvelle page</body></html>' : ytAboutHtml())],
    ['https://www.youtube.com/feeds/videos.xml', () => ytRss([{ id: 'yv1', title: 'Vidéo 1', published: '2026-11-20T10:00:00+00:00', views: 100, likes: 1 }])],
    ['https://i.ytimg.com/', JPEG],
    ['https://yt3.example/', JPEG],
  ]);
  const call = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'statsp-health-app-'));
    app = await createApp({ dataDir: dir, net, autoSchedule: false, log: silentLog, lanInterfaces: () => [], trackerOptions: { betweenAccountsMs: 0 } });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${app.server.address().port}`;
  });
  after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('account readings feed the monitor: alert, status, recovery', async () => {
    assert.equal((await call('POST', '/api/accounts', { platform: 'youtube', input: '@MaChaine' })).status, 201);
    assert.equal((await call('GET', '/api/health')).data.youtube.status, 'ok');
    const id = `youtube-${CHANNEL_ID}`;
    state.broken = true;
    for (let i = 0; i < BROKEN_AFTER; i++) assert.equal((await call('POST', `/api/accounts/${id}/refresh`)).status, 502);
    const h = (await call('GET', '/api/health')).data;
    assert.equal(h.youtube.status, 'reader');
    assert.equal(h.reference.youtube, '@YouTube');
    assert.equal((await call('GET', '/api/status')).data.readers.youtube, 'reader', 'the page poll sees it');
    const alerts = (await call('GET', '/api/alerts')).data.items;
    assert.equal(alerts.filter((a) => a.type === 'reader').length, 1);
    state.broken = false;
    assert.equal((await call('POST', `/api/accounts/${id}/refresh`)).status, 200);
    assert.equal((await call('GET', '/api/health')).data.youtube.status, 'ok');
    const after = (await call('GET', '/api/alerts')).data.items.filter((a) => a.type === 'reader');
    assert.equal(after.length, 2);
    assert.match(after[0].title, /de nouveau/);
  });

  test('“Vérifier maintenant” reads the reference account', async () => {
    const r = await call('POST', '/api/health/check');
    assert.equal(r.status, 200);
    assert.equal(r.data.youtube.checkOk, false, 'the fake network does not know @YouTube');
    assert.ok(net.calls.some((u) => u.includes('@YouTube')));
    assert.ok(r.data.lastCheckAt);
  });
});

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';
import { ytAboutHtml, ytRss, ttProfileHtml, ttEmbedHtml, ttVideoHtml, ttId, fakeNet, JPEG, CHANNEL_ID, silentLog } from './helpers.js';

const YT_ID = `youtube-${CHANNEL_ID}`;
const TT_ID = 'tiktok-6800000000000000001';
const vids = [ttId(1795205417, 1n), ttId(1795105417, 2n)];

function makeNet(state) {
  return fakeNet([
    [/youtube\.com\/(@MaChaine|channel\/UC\w+)\/about/, () => ytAboutHtml({ subs: `${state.ytSubs} subscribers` })],
    ['https://www.youtube.com/feeds/videos.xml', () => ytRss([{ id: 'yv1', title: 'Vidéo 1', published: '2026-11-20T10:00:00+00:00', views: state.ytViews, likes: 12 }])],
    ['https://i.ytimg.com/', JPEG],
    ['https://yt3.example/', JPEG],
    ['https://www.tiktok.com/@moncompte?lang=en', () => (state.ttBlocked ? '<html>captcha</html>' : ttProfileHtml())],
    ['https://www.tiktok.com/embed/@moncompte', ttEmbedHtml(vids.map((id) => ({ id, desc: 'clip', views: 50 })))],
    [/tiktok\.com\/@moncompte\/video\//, (url) => ttVideoHtml({ id: url.split('/').pop(), views: 900, likes: 90 })],
    ['https://p16.example/', JPEG],
  ]);
}

describe('server API', () => {
  let app;
  let base;
  let dir;
  const state = { ytSubs: '12.3K', ytViews: 100, ttBlocked: false };

  const api = async (method, p, body, headers = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: body !== undefined ? { 'content-type': 'application/json', ...headers } : headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const type = res.headers.get('content-type') ?? '';
    const data = res.status === 204 ? null : type.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  };

  /** Raw request so we can forge the Host header (fetch does not allow it). */
  const raw = (method, p, headers = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request(`${base}${p}`, { method, headers }, (res) => {
        let b = '';
        res.on('data', (c) => (b += c));
        res.on('end', () => resolve({ status: res.statusCode, body: b }));
      });
      req.on('error', reject);
      req.end();
    });

  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'statsp-srv-'));
    app = await createApp({
      dataDir: dir,
      net: makeNet(state),
      autoSchedule: false,
      log: silentLog,
      trackerOptions: { betweenAccountsMs: 0, tiktokDelayMs: 0 },
    });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${app.server.address().port}`;
  });

  after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('serves the dashboard with a strict CSP', async () => {
    const r = await api('GET', '/');
    assert.equal(r.status, 200);
    assert.match(r.data, /<html/i);
    assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal((await api('GET', '/lib/metrics.js')).status, 200);
    assert.equal((await api('GET', '/nope.html')).status, 404);
  });

  test('blocks path traversal', async () => {
    assert.notEqual((await raw('GET', '/..%2fserver.js')).status, 200);
    assert.notEqual((await raw('GET', '/%2e%2e/%2e%2e/package.json')).status, 200);
    assert.equal((await raw('GET', '/media/..%2fdb.json')).status, 404);
  });

  test('rejects foreign Host (DNS rebinding) and cross-site writes', async () => {
    assert.equal((await raw('GET', '/api/accounts', { host: 'evil.example.com' })).status, 403);
    const cross = await api('POST', '/api/refresh-all', {}, { origin: 'https://evil.example.com' });
    assert.equal(cross.status, 403);
    const json415 = await fetch(`${base}/api/accounts`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' });
    assert.equal(json415.status, 415);
  });

  test('adds a YouTube channel with snapshot, videos and cached images', async () => {
    const r = await api('POST', '/api/accounts', { platform: 'youtube', input: 'https://www.youtube.com/@MaChaine' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.id, YT_ID);
    assert.equal(r.data.name, 'Ma Chaîne');
    assert.equal(r.data.summary.latest.followers, 12300);
    assert.equal(r.data.summary.latest.followersApprox, true);
    assert.equal(r.data.summary.latest.views, 1234567);
    assert.equal(r.data.avatar, `${YT_ID}_avatar.img`);
    const img = await fetch(`${base}/media/${r.data.avatar}`);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/jpeg');
    const detail = await api('GET', `/api/accounts/${YT_ID}`);
    assert.equal(detail.data.videos.length, 1);
    assert.equal(detail.data.videos[0].thumb, `${YT_ID}_v_yv1.img`);
  });

  test('refuses duplicates and bad input with clear messages', async () => {
    const dup = await api('POST', '/api/accounts', { platform: 'youtube', input: '@MaChaine' });
    assert.equal(dup.status, 409);
    assert.match(dup.data.error, /déjà suivi/);
    assert.equal((await api('POST', '/api/accounts', { platform: 'youtube', input: '' })).status, 400);
    assert.equal((await api('POST', '/api/accounts', { platform: 'insta', input: 'x' })).status, 400);
    const unknown = await api('POST', '/api/accounts', { platform: 'youtube', input: '@inconnu' });
    assert.equal(unknown.status, 404);
    assert.match(unknown.data.error, /introuvable/);
  });

  test('adds a TikTok account with detailed videos', async () => {
    const r = await api('POST', '/api/accounts', { platform: 'tiktok', input: '@moncompte' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.id, TT_ID);
    assert.equal(r.data.summary.latest.followers, 1234567);
    assert.equal(r.data.summary.latest.likes, 9876543);
    assert.equal(r.data.summary.reachField, 'likes');
    const d = await api('GET', `/api/accounts/${TT_ID}`);
    assert.equal(d.data.videos.length, 2);
    assert.equal(d.data.videos[0].stats.likes, 90);
  });

  test('refresh adds a snapshot and updates video history', async () => {
    state.ytSubs = '12.5K';
    state.ytViews = 250;
    const r = await api('POST', `/api/accounts/${YT_ID}/refresh`);
    assert.equal(r.status, 200);
    assert.equal(r.data.summary.snapshotCount, 2);
    assert.equal(r.data.summary.deltas.followers.d1.abs, 200);
    const d = await api('GET', `/api/accounts/${YT_ID}`);
    assert.deepEqual(d.data.videos[0].history.map((h) => h.views), [100, 250]);
  });

  test('failed refresh returns 502 and records the error on the account', async () => {
    state.ttBlocked = true;
    const r = await api('POST', `/api/accounts/${TT_ID}/refresh`);
    assert.equal(r.status, 502);
    assert.match(r.data.error, /captcha/);
    const list = await api('GET', '/api/accounts');
    const tt = list.data.find((a) => a.id === TT_ID);
    assert.match(tt.lastError.message, /captcha/);
    assert.equal(tt.summary.snapshotCount, 1);
    state.ttBlocked = false;
    const ok = await api('POST', `/api/accounts/${TT_ID}/refresh`);
    assert.equal(ok.status, 200);
    assert.equal(ok.data.lastError, null);
  });

  test('manual snapshots: validation, add, delete', async () => {
    const bad = [
      [{}, /au moins une valeur/],
      [{ followers: -5 }, /invalide/],
      [{ followers: 'abc' }, /invalide/],
      [{ t: '2999-01-01', followers: 1 }, /futur/],
      [{ t: 'pas une date', followers: 1 }, /Date invalide/],
    ];
    for (const [body, msg] of bad) {
      const r = await api('POST', `/api/accounts/${YT_ID}/snapshots`, body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.match(r.data.error, msg);
    }
    const t = '2026-10-01T12:00:00.000Z';
    const add = await api('POST', `/api/accounts/${YT_ID}/snapshots`, { t, followers: '9000', views: 1000 });
    assert.equal(add.status, 201);
    assert.equal(add.data.source, 'manual');
    const d = await api('GET', `/api/accounts/${YT_ID}`);
    assert.equal(d.data.snapshots[0].t, t, 'manual point is sorted into history');
    assert.equal((await api('DELETE', `/api/accounts/${YT_ID}/snapshots?t=${encodeURIComponent(t)}`)).status, 204);
    assert.equal((await api('DELETE', `/api/accounts/${YT_ID}/snapshots?t=${encodeURIComponent(t)}`)).status, 404);
  });

  test('CSV exports', async () => {
    const r = await api('GET', `/api/accounts/${YT_ID}/snapshots.csv`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition'), /attachment/);
    const lines = r.data.replace(/^﻿/, '').trim().split('\r\n');
    assert.equal(lines[0], 'date;abonnes;abonnes_arrondi;vues_totales;likes_totaux;videos;abonnements;source');
    assert.equal(lines.length, 3);
    const v = await api('GET', `/api/accounts/${TT_ID}/videos.csv`);
    assert.match(v.data, /engagement_pct/);
    assert.match(v.data, /;11,67;/); // (90 likes + 10 comments + 5 shares) / 900 views
  });

  test('settings round-trip and sanitising', async () => {
    const r = await api('PUT', '/api/settings', { autoRefreshHours: 3, tiktokDetailed: false, injected: 'x' });
    assert.deepEqual(r.data, { autoRefreshHours: 3, tiktokDetailed: false, alerts: { milestone: true, viral: true, drop: true, record: true }, recapHour: 20, keepDays: 0, checkUpdates: true });
    assert.deepEqual((await api('GET', '/api/settings')).data.autoRefreshHours, 3);
    const st = await api('GET', '/api/status');
    assert.equal(st.data.refreshingAll, false);
  });

  test('refresh-all runs in the background; unchanged readings add no duplicate point', async () => {
    const before = (await api('GET', '/api/accounts')).data;
    const rev = (await api('GET', '/api/status')).data.revision;
    state.ytSubs = '12.6K';
    const r = await api('POST', '/api/refresh-all', {});
    assert.equal(r.status, 202);
    for (let i = 0; i < 100 && (await api('GET', '/api/status')).data.refreshingAll; i++) await new Promise((res) => setTimeout(res, 20));
    const after = (await api('GET', '/api/accounts')).data;
    const count = (list, id) => list.find((a) => a.id === id).summary.snapshotCount;
    assert.equal(count(after, YT_ID), count(before, YT_ID) + 1, 'YouTube changed: new point');
    assert.equal(count(after, TT_ID), count(before, TT_ID), 'TikTok identical minutes later: no duplicate point');
    assert.ok(after.every((a) => Date.parse(a.lastRefresh) > Date.parse(before.find((b) => b.id === a.id).lastRefresh)));
    const st = (await api('GET', '/api/status')).data;
    assert.ok(st.lastAutoRun);
    assert.ok(st.revision > rev, 'revision moves so open pages redraw');
  });

  test('export then import (replace) restores data', async () => {
    const exp = await api('GET', '/api/export');
    assert.equal(exp.status, 200);
    assert.match(exp.headers.get('content-disposition'), /stats-privees-\d{4}-\d{2}-\d{2}\.json/);
    const backup = exp.data;
    assert.equal(backup.accounts.length, 2);
    assert.equal((await api('DELETE', `/api/accounts/${TT_ID}`)).status, 204);
    assert.equal((await api('GET', `/api/accounts/${TT_ID}`)).status, 404);
    assert.equal((await api('POST', '/api/import', { data: 'nope' })).status, 400);
    const imp = await api('POST', '/api/import', { mode: 'replace', data: backup });
    assert.equal(imp.status, 200);
    assert.equal(imp.data.total, 2);
    assert.equal((await api('GET', `/api/accounts/${TT_ID}`)).status, 200);
  });

  test('delete removes account and its cached media', async () => {
    const before = await api('GET', `/api/accounts/${YT_ID}`);
    const avatar = before.data.account.avatar;
    assert.equal((await api('DELETE', `/api/accounts/${YT_ID}`)).status, 204);
    assert.equal((await fetch(`${base}/media/${avatar}`)).status, 404);
    assert.equal((await api('DELETE', `/api/accounts/${YT_ID}`)).status, 404);
    assert.equal((await api('GET', '/api/unknown')).status, 404);
  });
});

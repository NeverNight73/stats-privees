// Data safety: never start empty over a readable-later database, phone cannot import,
// backups stay importable, unchanged video figures do not fill the history.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openStore } from '../src/store.js';
import { createApp } from '../server.js';
import { fakeNet, silentLog } from './helpers.js';

const withDir = async (fn) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'statsp-safe-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};
const ID = 'youtube-UCsafe00000000000000000';
const db = JSON.stringify({ accounts: [{ id: ID, platform: 'youtube', ref: { kind: 'channel', value: 'x' }, name: 'Gardé' }] });
const busy = () => Object.assign(new Error('EBUSY'), { code: 'EBUSY' });

describe('database at start', () => {
  test('a file held for a moment is read again', () =>
    withDir(async (dir) => {
      await writeFile(path.join(dir, 'db.json'), db);
      let calls = 0;
      const store = await openStore(dir, { retryMs: 1, read: (f, e) => (++calls < 3 ? Promise.reject(busy()) : readFile(f, e)) });
      assert.equal(store.getAccount(ID).name, 'Gardé');
      assert.equal(calls, 3);
    }));

  test('a file that stays unreadable stops the start and is left untouched', () =>
    withDir(async (dir) => {
      await writeFile(path.join(dir, 'db.json'), db);
      await assert.rejects(openStore(dir, { retryMs: 1, read: () => Promise.reject(busy()) }), /illisible/);
      assert.equal(await readFile(path.join(dir, 'db.json'), 'utf8'), db);
    }));

  test('damaged content with a failing safety copy also stops the start', () =>
    withDir(async (dir) => {
      await writeFile(path.join(dir, 'db.json'), '{abîmé');
      await assert.rejects(openStore(dir, { copy: () => Promise.reject(busy()) }));
      assert.equal(await readFile(path.join(dir, 'db.json'), 'utf8'), '{abîmé');
    }));
});

describe('video history', () => {
  const HOUR = 3600000;
  const t0 = Date.UTC(2026, 10, 1);
  const at = (min) => new Date(t0 + min * 60000).toISOString();
  const read = (store, min, views) => store.upsertVideos(ID, [{ id: 'v', title: 'v', stats: { views } }], at(min));

  test('unchanged figures keep one point per hour, changes are all kept', () =>
    withDir(async (dir) => {
      const store = await openStore(dir);
      store.addAccount({ id: ID });
      for (let min = 0; min <= 600; min += 30) read(store, min, 100);
      const flat = store.videos(ID)[0].history;
      assert.equal(flat.length, 11, 'one per hour over 10 h, not 21');
      assert.equal(flat.at(-1).t, at(600), 'last reading always there');
      assert.ok(flat.every((p, i) => !i || Date.parse(p.t) - Date.parse(flat[i - 1].t) <= HOUR));
      read(store, 615, 900);
      read(store, 630, 950);
      assert.deepEqual(flat.slice(-3).map((p) => p.views), [100, 900, 950]);
    }));
});

describe('history kept for a chosen time', () => {
  const ago = (d) => new Date(Date.now() - d * 86400000).toISOString();

  test('default keeps everything; 7 days deletes older readings but never the last one', () =>
    withDir(async (dir) => {
      const store = await openStore(dir);
      store.addAccount({ id: ID, notes: [] });
      for (const d of [40, 10, 3, 1]) store.addSnapshot(ID, { t: ago(d), followers: d, source: 'auto' });
      store.addSnapshot(ID, { t: ago(90), followers: 90, source: 'manual' });
      store.upsertVideos(ID, [{ id: 'v', title: 'v', stats: { views: 1 } }], ago(30));
      await store.save();
      assert.equal(store.snapshots(ID).length, 5, 'nothing deleted by default');
      store.updateSettings({ keepDays: 7 });
      await store.save();
      assert.deepEqual(store.snapshots(ID).map((s) => s.followers), [90, 3, 1], 'hand-typed figure kept');
      assert.equal(store.videos(ID)[0].history.length, 1, 'only old point of a video stays');
      const saved = JSON.parse(await readFile(path.join(dir, 'db.json'), 'utf8'));
      assert.equal(saved.snapshots[ID].length, 3, 'deleted on disk too');
      store.importData({ accounts: [], settings: { keepDays: 0 } }, 'replace');
      assert.equal(store.settings.keepDays, 7, 'a backup does not change this PC’s choice');
      assert.equal(store.updateSettings({ keepDays: 3 }).keepDays, 0, 'unknown value = keep all');
    }));
});

describe('backups over the network', () => {
  test('the phone cannot import; a big backup is importable from the PC; export is compact', () =>
    withDir(async (dir) => {
      await writeFile(path.join(dir, 'db.json'), db);
      const app = await createApp({ dataDir: dir, net: fakeNet([]), autoSchedule: false, log: silentLog, lanInterfaces: () => ['127.0.0.2'] });
      try {
        await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
        const port = app.server.address().port;
        const post = (host, p, body, headers = {}) => fetch(`http://${host}:${port}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
        assert.equal((await post('127.0.0.1', '/api/lan', { password: 'motdepasse-sur', enabled: true })).status, 200);
        const login = await post('127.0.0.2', '/api/login', { password: 'motdepasse-sur' });
        const cookie = login.headers.get('set-cookie').split(';')[0];
        assert.equal((await post('127.0.0.2', '/api/import', { mode: 'replace', data: {} }, { cookie })).status, 403);

        const put = await fetch(`http://127.0.0.2:${port}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ keepDays: 7 }) });
        assert.equal(put.status, 403, 'the phone cannot shorten the history');

        const text = await (await fetch(`http://127.0.0.1:${port}/api/export`)).text();
        assert.ok(!text.includes('\n'), 'no indentation');
        const big = await post('127.0.0.1', '/api/import', { data: { ...JSON.parse(text), padding: 'x'.repeat(55 * 1024 * 1024) } });
        assert.equal(big.status, 200, '55 MB backup accepted');
        assert.equal((await post('127.0.0.1', '/api/accounts', { input: 'x'.repeat(55 * 1024 * 1024) })).status, 413, 'other routes keep 50 MB');
      } finally {
        await app.close();
      }
    }));
});

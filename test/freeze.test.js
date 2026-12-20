// Phone freezes: the engine shares the thread of the screen, so background work waits for the finger,
// the database is written once per run, and a sync file nobody touched is not downloaded again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, stat, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { untilQuiet, userBusy } from '../src/idle.js';
import { openStore } from '../src/store.js';
import { createBackup, folderTarget } from '../src/backup.js';
import { createTracker } from '../src/tracker.js';
import { createMedia } from '../src/media.js';
import { createApp } from '../server.js';
import { JPEG, silentLog, fakeNet, ttProfileHtml, ttEmbedHtml } from './helpers.js';

const DAY = 86400000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const account = (id) => ({ id, platform: 'youtube', key: id, ref: { kind: 'handle', value: id }, name: id, addedAt: ago(10 * DAY) });
const quiet = { warn() {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('sans page téléphone, aucune attente', async () => {
  delete globalThis.__userBusy;
  assert.equal(userBusy(), false);
  const t = Date.now();
  await untilQuiet(5000);
  assert.ok(Date.now() - t < 100);
});

test('le doigt sur l’écran retient le travail, puis il reprend ; jamais pour toujours', async () => {
  let busy = true;
  globalThis.__userBusy = () => busy;
  try {
    const t = Date.now();
    setTimeout(() => (busy = false), 150);
    await untilQuiet(5000, 20);
    assert.ok(Date.now() - t >= 140, 'a attendu');
    assert.ok(Date.now() - t < 1000);
    busy = true;
    const t2 = Date.now();
    await untilQuiet(120, 20);
    assert.ok(Date.now() - t2 >= 110 && Date.now() - t2 < 1000, 'abandonne au bout du délai');
  } finally {
    delete globalThis.__userBusy;
  }
});

test('une écriture différée attend la fin du toucher', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sp-later-'));
  const store = await openStore(dir);
  let busy = true;
  globalThis.__userBusy = () => busy;
  try {
    store.addAccount(account('youtube-a'));
    store.saveLater(10);
    await sleep(120);
    const file = path.join(dir, 'db.json');
    const onDisk = async () => JSON.parse(await readFile(file, 'utf8').catch(() => '{"accounts":[]}')).accounts.length;
    assert.equal(await onDisk(), 0, 'rien n’est écrit pendant le toucher');
    busy = false;
    await sleep(800);
    assert.equal(await onDisk(), 1, 'écrit dès que le doigt est levé');
  } finally {
    delete globalThis.__userBusy;
  }
});

test('flush écrit tout de suite, sans attendre, et une seule fois', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sp-flush-'));
  const store = await openStore(dir);
  globalThis.__userBusy = () => true;
  try {
    store.addAccount(account('youtube-a'));
    store.saveLater(10);
    await sleep(40);
    await store.flush();
    const file = path.join(dir, 'db.json');
    assert.equal(JSON.parse(await readFile(file, 'utf8')).accounts.length, 1);
    const first = (await stat(file)).mtimeMs;
    await sleep(60);
    assert.equal((await stat(file)).mtimeMs, first, 'pas de seconde écriture');
  } finally {
    delete globalThis.__userBusy;
  }
});

/** Fake Mastodon server: the answer follows the name asked for. */
function mastodonNet() {
  return {
    async text(url) {
      const acct = new URL(url).searchParams.get('acct');
      return { body: JSON.stringify({ username: acct, display_name: acct, followers_count: 100 + acct.length, following_count: 1, avatar_static: 'https://files.example.social/a.png', note: '', created_at: '2020-01-01T00:00:00Z' }) };
    },
    async buffer() {
      return { body: JPEG };
    },
  };
}

test('« Tout actualiser » : une seule écriture de la base, pas une par compte', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sp-batch-'));
  const net = mastodonNet();
  const store = await openStore(dir);
  const media = await createMedia(path.join(dir, 'media'), net);
  const tracker = createTracker({ store, net, media, log: silentLog, betweenAccountsMs: 0 });
  for (const u of ['alice', 'bob', 'carol', 'dave']) await tracker.addAccount('mastodon', `@${u}@exemple.social`);
  let saves = 0;
  const real = store.save;
  store.save = (...args) => {
    saves++;
    return real(...args);
  };
  const started = Date.now();
  await sleep(5);
  const result = await tracker.refreshAll({ full: true });
  assert.equal(result.ok, 4);
  assert.equal(saves, 1, 'une écriture pour quatre comptes');
  for (const a of store.listAccounts()) assert.ok(Date.parse(a.lastRefresh) > started, `${a.id} relevé`);
  // un relevé seul (bouton d’un compte) s’écrit tout de suite, comme avant
  saves = 0;
  await tracker.refreshAccount('mastodon-alice_exemple_social', { full: true });
  assert.equal(saves, 1);
  await store.flush();
  const back = await openStore(dir);
  assert.equal(back.listAccounts().length, 4);
  tracker.stop();
});

test('un compte en erreur pendant « Tout actualiser » n’écrit pas la base non plus', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sp-batch-err-'));
  const state = { fail: false };
  const net = {
    async text(url) {
      if (state.fail) throw Object.assign(new Error('Délai dépassé'), { name: 'FetchError' });
      return mastodonNet().text(url);
    },
    async buffer() {
      return { body: JPEG };
    },
  };
  const store = await openStore(dir);
  const tracker = createTracker({ store, net, media: await createMedia(path.join(dir, 'media'), net), log: silentLog, betweenAccountsMs: 0 });
  for (const u of ['alice', 'bob']) await tracker.addAccount('mastodon', `@${u}@exemple.social`);
  let saves = 0;
  const real = store.save;
  store.save = (...args) => {
    saves++;
    return real(...args);
  };
  state.fail = true;
  const result = await tracker.refreshAll({ full: true });
  assert.equal(result.failed, 2);
  assert.equal(saves, 1);
  assert.ok(store.listAccounts().every((a) => a.lastError), 'l’erreur est gardée');
  tracker.stop();
});

test('les chiffres d’un compte sont gardés en mémoire, mais un nouveau relevé les remplace aussitôt', async () => {
  const state = { followers: '990' };
  const net = fakeNet([
    ['https://www.tiktok.com/@moncompte?lang=en', () => ttProfileHtml({ statsV2: { followerCount: state.followers, followingCount: '1', heartCount: '5', videoCount: '3' } })],
    ['https://www.tiktok.com/embed/@moncompte', ttEmbedHtml([])],
  ]);
  const app = await createApp({ dataDir: await mkdtemp(path.join(os.tmpdir(), 'sp-sum-')), net, autoSchedule: false, log: silentLog, trackerOptions: { betweenAccountsMs: 0, tiktokDelayMs: 0 } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (m, p, b) => (await fetch(base + p, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined })).json();
  const acc = await call('POST', '/api/accounts', { platform: 'tiktok', input: '@moncompte' });
  const latest = async () => (await call('GET', '/api/accounts'))[0].summary.latest.followers;
  assert.equal(await latest(), 990);
  assert.equal(await latest(), 990, 'deuxième demande : même chiffre');
  state.followers = '1004';
  await call('POST', `/api/accounts/${acc.id}/refresh`);
  assert.equal(await latest(), 1004, 'le relevé change les chiffres tout de suite');
  assert.equal((await call('GET', `/api/accounts/${acc.id}`)).account.summary.latest.followers, 1004);
  await call('PUT', `/api/accounts/${acc.id}/goal`, { target: 5000 });
  assert.equal((await call('GET', '/api/accounts'))[0].goal.target, 5000);
  await app.close();
});

async function device(root, shared, name, stamps) {
  const dataDir = path.join(root, name);
  const store = await openStore(dataDir);
  const base = folderTarget(dataDir, { env: {} });
  const reads = [];
  const target = {
    ...base,
    read: (file, config) => {
      reads.push(file);
      return base.read(file, config);
    },
  };
  if (stamps) {
    target.stamps = async () => {
      const out = {};
      for (const n of await readdir(shared)) {
        const s = await stat(path.join(shared, n));
        out[n] = `${s.size}:${Math.round(s.mtimeMs)}`;
      }
      return out;
    };
  }
  const backup = await createBackup({ dataDir, store, target, log: quiet });
  await backup.update({ dir: shared, sync: true });
  return { store, backup, reads };
}

test('synchro : le fichier de l’autre appareil n’est relu que s’il a changé', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sp-stamps-'));
  const shared = path.join(root, 'shared');
  await mkdir(shared);
  const a = await device(root, shared, 'a', true);
  const b = await device(root, shared, 'b', true);
  b.store.addAccount(account('youtube-b'));
  await b.store.save();
  await b.backup.sync(); // writes B's file
  await a.backup.sync(); // reads it once
  assert.equal(a.reads.length, 1);
  assert.deepEqual(a.store.listAccounts().map((x) => x.id), ['youtube-b']);
  for (let i = 0; i < 3; i++) await a.backup.sync();
  assert.equal(a.reads.length, 1, 'inchangé : plus aucune lecture');

  b.store.addAccount(account('youtube-c'));
  await b.store.save();
  await sleep(20);
  await b.backup.sync();
  await a.backup.sync();
  assert.equal(a.reads.length, 2, 'changé : relu');
  assert.deepEqual(a.store.listAccounts().map((x) => x.id).sort(), ['youtube-b', 'youtube-c']);
});

test('synchro sans « taille et date » (PC) : le fichier est lu à chaque échange, comme avant', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sp-nostamps-'));
  const shared = path.join(root, 'shared');
  await mkdir(shared);
  const a = await device(root, shared, 'a', false);
  const b = await device(root, shared, 'b', false);
  b.store.addAccount(account('youtube-b'));
  await b.store.save();
  await b.backup.sync();
  for (let i = 0; i < 3; i++) await a.backup.sync();
  assert.equal(a.reads.length, 3);
});

test('synchro : un dossier qui ne donne pas la date oblige à relire, il ne bloque rien', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sp-nulls-'));
  const shared = path.join(root, 'shared');
  await mkdir(shared);
  const a = await device(root, shared, 'a', false);
  const b = await device(root, shared, 'b', false);
  const base = folderTarget(path.join(root, 'a'), { env: {} });
  a.backup = await createBackup({
    dataDir: path.join(root, 'a'),
    store: a.store,
    target: { ...base, stamps: async () => Object.fromEntries((await readdir(shared)).map((n) => [n, null])), read: (f, c) => (a.reads.push(f), base.read(f, c)) },
    log: quiet,
  });
  await a.backup.update({ dir: shared, sync: true });
  b.store.addAccount(account('youtube-b'));
  await b.store.save();
  await b.backup.sync();
  await a.backup.sync();
  await a.backup.sync();
  assert.equal(a.reads.length, 2);
  assert.deepEqual(a.store.listAccounts().map((x) => x.id), ['youtube-b']);
});

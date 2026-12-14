// Sync between two devices through a shared folder: what travels, what never does, and no loop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openStore } from '../src/store.js';
import { createBackup, folderTarget } from '../src/backup.js';

const ago = (ms) => new Date(Date.now() - ms).toISOString();
const DAY = 86400000;
const account = (id, extra = {}) => ({ id, platform: 'youtube', key: id, ref: { kind: 'handle', value: id }, name: id, addedAt: ago(10 * DAY), ...extra });
const quiet = { warn() {} };

async function devices() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sp-sync-'));
  const shared = path.join(root, 'shared');
  await mkdir(shared);
  const make = async (name) => {
    const dataDir = path.join(root, name);
    const store = await openStore(dataDir);
    const backup = await createBackup({ dataDir, store, target: folderTarget(dataDir, { env: {} }), log: quiet });
    await backup.update({ dir: shared, sync: true });
    return { dataDir, store, backup, sync: () => backup.sync() };
  };
  return { root, shared, a: await make('a'), b: await make('b') };
}

const ids = (d) => d.store.listAccounts().map((a) => a.id).sort();
const files = async (dir) => (await readdir(dir)).filter((n) => n.startsWith('stats-privees-sync-')).sort();
/** Both exchange until nothing moves any more. */
async function settle(a, b) {
  for (let i = 0; i < 3; i++) {
    await a.sync();
    await b.sync();
  }
}

test('désactivée par défaut : rien n’est écrit', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sp-sync-off-'));
  const out = await mkdtemp(path.join(os.tmpdir(), 'sp-sync-out-'));
  const backup = await createBackup({ dataDir, store: await openStore(dataDir), target: folderTarget(dataDir, { env: {} }) });
  await backup.update({ dir: out });
  assert.deepEqual((await backup.status()).sync, { enabled: false, lastImportAt: null, added: 0, error: null });
  await backup.sync();
  assert.deepEqual(await readdir(out), []);
});

test('les deux appareils se complètent, puis plus rien ne bouge', async () => {
  const { shared, a, b } = await devices();
  a.store.addAccount(account('youtube-a', { postGoal: { perWeek: 3, at: ago(DAY) } }));
  a.store.addSnapshot('youtube-a', { t: ago(3 * DAY), followers: 10, source: 'auto' });
  b.store.addAccount(account('youtube-b'));
  b.store.addIdea({ id: 'i1', text: 'idée du téléphone' });
  b.store.updateSettings({ recapHour: 0 });
  await a.store.save();
  await b.store.save();
  await settle(a, b);
  assert.deepEqual(ids(a), ['youtube-a', 'youtube-b']);
  assert.deepEqual(ids(b), ['youtube-a', 'youtube-b']);
  assert.equal(a.store.ideas()[0].text, 'idée du téléphone');
  assert.equal(b.store.getAccount('youtube-a').postGoal.perWeek, 3);
  assert.equal(b.store.snapshots('youtube-a').length, 1);
  assert.equal(a.store.settings.recapHour, 20, 'les réglages ne voyagent pas');

  assert.equal((await files(shared)).length, 2);
  const state = async () => Promise.all((await files(shared)).map(async (n) => [n, (await stat(path.join(shared, n))).mtimeMs, await readFile(path.join(shared, n), 'utf8')]));
  const before = await state();
  const revisions = [a.store.revision, b.store.revision];
  await settle(a, b);
  assert.deepEqual([a.store.revision, b.store.revision], revisions);
  assert.deepEqual(await state(), before);
  assert.ok((await a.backup.status()).sync.lastImportAt);
});

test('un compte supprimé ne revient pas, sauf s’il est ajouté de nouveau', async () => {
  const { a, b } = await devices();
  a.store.addAccount(account('youtube-a'));
  a.store.addAccount(account('youtube-keep'));
  await a.store.save();
  await settle(a, b);
  a.store.removeAccount('youtube-a');
  await a.store.save();
  await settle(a, b);
  assert.deepEqual(ids(a), ['youtube-keep']);
  assert.deepEqual(ids(b), ['youtube-keep']);
  // what B had is kept aside before its account goes
  const aside = JSON.parse(await readFile(path.join(b.dataDir, 'db.avant-sync.json'), 'utf8'));
  assert.equal(aside.accounts.length, 2);

  b.store.addAccount(account('youtube-a', { addedAt: new Date(Date.now() + 5).toISOString() }));
  await b.store.save();
  await settle(a, b);
  assert.deepEqual(ids(a), ['youtube-a', 'youtube-keep']);
  assert.deepEqual(ids(b), ['youtube-a', 'youtube-keep']);
});

test('idées, notes, relevés et vidéos suivies supprimés ne reviennent pas ; la plus récente idée gagne', async () => {
  const { a, b } = await devices();
  const t = ago(2 * DAY);
  a.store.addAccount(account('youtube-a', { notes: [] }));
  a.store.getAccount('youtube-a').notes = [{ id: 'n1', t, text: 'note' }];
  a.store.addSnapshot('youtube-a', { t, followers: 5, source: 'manual' });
  a.store.addIdea({ id: 'i1', text: 'à supprimer' });
  a.store.addIdea({ id: 'i2', text: 'ancienne' });
  a.store.addWatch({ id: 'youtube-video1', platform: 'youtube', ref: { videoId: 'video1' }, addedAt: ago(DAY) });
  await a.store.save();
  await settle(a, b);
  assert.equal(b.store.watchList().length, 1);

  await new Promise((r) => setTimeout(r, 5));
  b.store.updateIdea('i2', { text: 'nouvelle' });
  await b.store.save();
  a.store.removeIdea('i1');
  assert.equal(a.store.removeNote('youtube-a', 'n1'), true);
  assert.equal(a.store.removeSnapshot('youtube-a', t), true);
  a.store.removeWatch('youtube-video1');
  await a.store.save();
  await settle(a, b);
  for (const d of [a, b]) {
    assert.deepEqual(d.store.ideas().map((i) => i.text), ['nouvelle']);
    assert.deepEqual(d.store.getAccount('youtube-a').notes, []);
    assert.deepEqual(d.store.snapshots('youtube-a'), []);
    assert.deepEqual(d.store.watchList(), []);
  }
});

test('une alerte d’un autre appareil n’est pas levée à nouveau', async () => {
  const { a, b } = await devices();
  a.store.addAccount(account('youtube-a'));
  const alert = { key: 'milestone:youtube-a:100', type: 'milestone', accountId: 'youtube-a', title: '100', body: '' };
  a.store.addAlerts([alert]);
  await a.store.save();
  await settle(a, b);
  assert.deepEqual(b.store.alerts(), []);
  assert.deepEqual(b.store.addAlerts([alert]), []);
});

test('fichier illisible ignoré puis repris ; fichier d’une version plus récente accepté ; jamais écrit', async () => {
  const { shared, a } = await devices();
  const other = path.join(shared, 'stats-privees-sync-autre.json');
  await writeFile(other, '{"accounts":[');
  await writeFile(path.join(shared, 'stats-privees-sync-vide.json'), '{"tout":"autre"}');
  assert.equal((await a.sync()).error, null);
  assert.deepEqual(ids(a), []);

  const future = JSON.stringify({ version: 9, futur: true, accounts: [account('youtube-new'), { id: 'x', platform: 'autre' }] });
  await writeFile(other, future);
  await a.sync();
  assert.deepEqual(ids(a), ['youtube-new']);
  assert.equal(await readFile(other, 'utf8'), future);
});

test('les relevés allégés ici ne sont pas ramenés par l’autre appareil', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sp-sync-thin-'));
  const store = await openStore(dataDir);
  store.addAccount(account('youtube-a'));
  const hour = Math.floor((Date.now() - 10 * DAY) / 3600000) * 3600000;
  const at = (min) => new Date(hour + min * 60000).toISOString();
  store.addSnapshot('youtube-a', { t: at(30), followers: 2, source: 'auto' });
  const other = { accounts: [account('youtube-a')], snapshots: { 'youtube-a': [{ t: at(10), followers: 1, source: 'auto' }, { t: at(90), followers: 3, source: 'auto' }] } };
  assert.equal(store.mergeSync(other).added, 1);
  assert.equal(store.mergeSync(other).added, 0);
  assert.deepEqual(store.snapshots('youtube-a').map((s) => s.followers), [2, 3]);
});

test('importer à la main une sauvegarde rend ce qui avait été supprimé', async () => {
  const { a, b } = await devices();
  a.store.addAccount(account('youtube-a'));
  await a.store.save();
  await settle(a, b);
  for (const mode of ['merge', 'replace']) {
    const copy = a.store.exportData();
    a.store.removeAccount('youtube-a');
    await a.store.save();
    a.store.importData(copy, mode);
    await a.store.save();
    await settle(a, b);
    assert.deepEqual(ids(a), ['youtube-a'], mode);
    assert.deepEqual(ids(b), ['youtube-a'], mode);
  }
  // an old backup without a deletion list, and its deletions never applied by hand
  a.store.importData({ accounts: [account('youtube-old')], deleted: [{ id: 'youtube-a', at: new Date().toISOString() }] });
  assert.deepEqual(ids(a), ['youtube-a', 'youtube-old']);
});

test('les suppressions sont oubliées après 90 jours', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sp-sync-old-'));
  const store = await openStore(dataDir);
  store.importData({ deleted: [{ id: 'vieux', at: ago(91 * DAY) }, { id: 'recent', at: ago(DAY) }] }, 'replace');
  assert.deepEqual(store.exportData().deleted.map((d) => d.id), ['recent']);
});

test('routes : objectif de publication et réglage de la synchronisation', async () => {
  const { createApp } = await import('../server.js');
  const root = await mkdtemp(path.join(os.tmpdir(), 'sp-sync-api-'));
  const app = await createApp({ dataDir: path.join(root, 'data'), autoSchedule: false, log: quiet, net: {} });
  app.store.addAccount(account('youtube-a'));
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}/api`;
  const put = async (url, body) => {
    const res = await fetch(`${base}${url}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return [res.status, await res.json()];
  };
  try {
    const [status, saved] = await put('/accounts/youtube-a/post-goal', { perWeek: 4 });
    assert.deepEqual([status, saved.postGoal.perWeek], [200, 4]);
    assert.equal((await put('/accounts/youtube-a/post-goal', { perWeek: 51 }))[0], 400);
    assert.equal((await (await fetch(`${base}/accounts`)).json())[0].postGoal.perWeek, 4);

    const out = path.join(root, 'out');
    const [, backup] = await put('/backup', { dir: out, sync: true });
    assert.equal(backup.sync.enabled, true);
    assert.equal(backup.sync.error, null);
    assert.equal((await files(out)).length, 1);
    await app.sync();
    assert.equal((await put('/backup', { sync: false }))[1].sync.enabled, false);
  } finally {
    await app.close();
  }
});

test('au-delà de la limite de clés d’alertes, deux appareils finissent par ne plus rien s’échanger', async () => {
  const { normalizeDb } = await import('../src/store.js');
  const keys = (prefix, from) => Array.from({ length: 1500 }, (_, i) => ({ k: prefix + i, at: new Date(from + i * 1000).toISOString() }));
  const a = normalizeDb({ seen: keys('a', Date.parse('2026-01-01')) });
  const b = normalizeDb({ seen: keys('b', Date.parse('2026-02-01')) });
  const { mergeSeen } = await import('../src/store.js');
  mergeSeen(a, b);
  mergeSeen(b, a);
  assert.equal(mergeSeen(a, b) + mergeSeen(b, a), 0);
  assert.deepEqual(a.seen, b.seen);
});

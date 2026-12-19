// Bugs found by a review, each one with the case that used to go wrong.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openStore } from '../src/store.js';
import { createBackup, folderTarget } from '../src/backup.js';
import { createMedia } from '../src/media.js';
import { createBackgroundRefresh } from '../android/web/phone/background.js';

const DAY = 86400000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const account = (id) => ({ id, platform: 'youtube', key: id, ref: { kind: 'handle', value: id }, name: id, addedAt: ago(10 * DAY) });
const quiet = { warn() {} };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

test('supprimer un compte ne touche pas aux images d’un compte dont le nom commence pareil', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sp-media-'));
  const media = await createMedia(dir, {});
  for (const key of ['twitch-foo_avatar', 'twitch-foo_v_1', 'twitch-foo_bar_avatar', 'twitch-foo_bar_v_123']) await media.save(key, PNG);
  await media.removeByPrefix('twitch-foo_', { keepFor: ['twitch-foo_', 'twitch-foo_bar_'] });
  assert.deepEqual((await readdir(dir)).sort(), ['twitch-foo_bar_avatar.img', 'twitch-foo_bar_v_123.img']);
  // sans la liste des autres comptes, le comportement d’avant reste (appel simple)
  await media.removeByPrefix('twitch-foo_');
  assert.deepEqual(await readdir(dir), []);
});

async function pair() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sp-bugs-'));
  const shared = path.join(root, 'shared');
  await mkdir(shared);
  const dataDir = path.join(root, 'pc');
  const store = await openStore(dataDir);
  const read = { override: null };
  const base = folderTarget(dataDir, { env: {} });
  const target = { ...base, read: (name, config) => (read.override ? read.override(name) : base.read(name, config)) };
  const backup = await createBackup({ dataDir, store, target, log: quiet });
  await backup.update({ dir: shared, sync: true });
  return { shared, store, backup, read };
}

async function oldDeviceFile(shared, at) {
  const other = await openStore(await mkdtemp(path.join(os.tmpdir(), 'sp-old-')));
  other.addAccount(account('youtube-old'));
  await other.save();
  const file = { ...other.syncData(), sync: { device: 'old', at } };
  await writeFile(path.join(shared, 'stats-privees-sync-old.json'), JSON.stringify(file), 'utf8');
}

test('le fichier d’un appareil muet depuis plus de 90 jours n’est pas importé', async () => {
  const { shared, store, backup } = await pair();
  await oldDeviceFile(shared, ago(100 * DAY));
  await backup.sync();
  assert.deepEqual(store.listAccounts().map((a) => a.id), []);
});

test('le fichier d’un appareil récent est importé', async () => {
  const { shared, store, backup } = await pair();
  await oldDeviceFile(shared, ago(2 * DAY));
  await backup.sync();
  assert.deepEqual(store.listAccounts().map((a) => a.id), ['youtube-old']);
});

test('un fichier de synchro illisible plusieurs fois de suite est signalé, puis l’erreur disparaît', async () => {
  const { shared, backup, read } = await pair();
  await oldDeviceFile(shared, ago(DAY));
  read.override = async () => null;
  await backup.sync();
  await backup.sync();
  assert.equal((await backup.status()).sync.error, null, 'une copie en cours n’est pas une erreur');
  await backup.sync();
  assert.match((await backup.status()).sync.error, /illisible/);
  read.override = null;
  await backup.sync();
  assert.equal((await backup.status()).sync.error, null);
});

test('le widget est mis à jour quand la synchro apporte des données, même sans relevé', async () => {
  const calls = [];
  const app = {
    store: { settings: { autoRefreshHours: 0 }, flush: async () => {} },
    tracker: {},
    sync: async () => ({ added: 2, error: null }),
  };
  const native = { setWidget: (json) => calls.push(`widget ${json}`), backgroundDone: () => calls.push('done') };
  await createBackgroundRefresh({ app, native, accounts: async () => [1], widgetRows: (a) => a })();
  assert.deepEqual(calls, ['widget [1]', 'done']);

  calls.length = 0;
  app.sync = async () => ({ added: 0, error: null });
  await createBackgroundRefresh({ app, native, accounts: async () => [1], widgetRows: (a) => a })();
  assert.deepEqual(calls, ['done']);
});

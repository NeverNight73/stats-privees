import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createBackup, folderTarget, BACKUP_NAME, PREVIOUS_NAME } from '../src/backup.js';

const HOUR = 3600000;
async function setup(accounts = 4) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sp-backup-'));
  const dataDir = path.join(root, 'data');
  const out = path.join(root, 'out');
  const state = { accounts, clock: 1_000_000_000 };
  const store = { exportData: () => ({ accounts: Array.from({ length: state.accounts }, (_, i) => ({ id: `a${i}` })) }) };
  const { mkdir } = await import('node:fs/promises');
  await mkdir(dataDir);
  const make = () => createBackup({ dataDir, store, target: folderTarget(dataDir, { env: {} }), now: () => state.clock });
  const read = async (name) => JSON.parse(await readFile(path.join(out, name), 'utf8')).accounts.length;
  return { root, dataDir, out, state, make, read };
}

test('garde la dernière sauvegarde et la précédente, sans toucher au reste', async () => {
  const { out, state, make, read } = await setup();
  const backup = await make();
  await backup.update({ mode: 'daily', dir: out });
  await writeFile(path.join(out, 'mes-notes.txt'), 'à garder');
  assert.equal(await backup.run(), true);
  assert.equal(await backup.run(), false, 'pas encore due');
  state.clock += 23 * HOUR;
  state.accounts = 5;
  assert.equal(await backup.run(), true);
  state.clock += 23 * HOUR;
  state.accounts = 6;
  await backup.run();
  assert.deepEqual((await readdir(out)).sort(), ['mes-notes.txt', PREVIOUS_NAME, BACKUP_NAME].sort());
  assert.equal(await read(BACKUP_NAME), 6);
  assert.equal(await read(PREVIOUS_NAME), 5);
});

test('une liste qui s’effondre n’écrase pas les bonnes copies', async () => {
  const { out, state, make, read } = await setup(20);
  const backup = await make();
  await backup.update({ mode: 'daily', dir: out });
  await backup.run();
  state.clock += 30 * HOUR;
  state.accounts = 2;
  assert.equal(await backup.run(), false);
  assert.match((await backup.status()).error, /20 → 2/);
  assert.equal(await read(BACKUP_NAME), 20);
  assert.equal(await backup.run({ force: true }), true);
  assert.equal(await read(BACKUP_NAME), 2);
});

test('les réglages survivent au redémarrage et les dossiers douteux sont refusés', async () => {
  const { dataDir, out, make, root } = await setup();
  const backup = await make();
  await backup.update({ mode: 'weekly', dir: `"${out}"` });
  const again = await (await make()).status();
  assert.deepEqual([again.mode, again.folder], ['weekly', out]);
  await writeFile(path.join(root, 'fichier'), '');
  for (const bad of ['relatif/dossier', '\\\\serveur\\partage', dataDir, path.join(dataDir, 'x'), path.join(root, 'fichier'), path.join(root, 'a', 'b', 'c')]) {
    await assert.rejects(backup.update({ dir: bad }), bad);
  }
  await assert.rejects(backup.update({ mode: 'souvent' }));
});

test('rien n’est écrit tant que la sauvegarde est désactivée ou vide', async () => {
  const { out, make } = await setup(0);
  const backup = await make();
  await backup.update({ dir: out });
  assert.equal(await backup.run(), false);
  await backup.update({ mode: 'daily' });
  assert.equal(await backup.run(), false);
  assert.deepEqual(await readdir(out), []);
});

test('le bouton force même pendant une copie automatique, et un nouveau dossier est dû tout de suite', async () => {
  const { out, state, make, read } = await setup(20);
  const backup = await make();
  await backup.update({ mode: 'daily', dir: out });
  await backup.run();
  state.clock += 30 * HOUR;
  state.accounts = 2;
  const automatic = backup.run();
  assert.equal(await backup.run({ force: true }), true);
  assert.equal(await automatic, false);
  assert.equal(await read(BACKUP_NAME), 2);
  assert.equal(await backup.run(), false);
  await backup.update({ reset: true });
  assert.equal(await backup.run(), true);
});

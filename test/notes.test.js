// Notes pinned on the curves: storage rules, backup merge, API.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { normalizeDb, openStore, MAX_NOTES } from '../src/store.js';
import { createApp } from '../server.js';
import { fakeNet, silentLog } from './helpers.js';

const ID = 'youtube-UCnotes0000000000000000';
const account = (notes) => ({ id: ID, platform: 'youtube', ref: { kind: 'channel', value: 'UCnotes0000000000000000' }, name: 'Chaîne test', notes });

describe('notes storage', () => {
  test('keeps valid notes, oldest first, trimmed and capped; drops broken ones', () => {
    const db = normalizeDb({
      accounts: [
        account([
          { id: 'b', t: '2026-11-20T12:00:00Z', text: '  vidéo sponsorisée  ' },
          { id: 'a', t: '2026-11-10T12:00:00Z', text: 'collab' },
          { id: 'a', t: '2026-11-11T12:00:00Z', text: 'doublon' },
          { id: 'c', t: 'pas une date', text: 'x' },
          { id: 'd', t: '2026-11-12T12:00:00Z', text: '   ' },
          { id: '<script>', t: '2026-11-12T12:00:00Z', text: 'x' },
          { id: 'e', t: '2026-11-13T12:00:00Z', text: 'y'.repeat(500) },
        ]),
      ],
    });
    const notes = db.accounts[0].notes;
    assert.deepEqual(
      notes.map((n) => n.id),
      ['a', 'e', 'b'],
    );
    assert.equal(notes[2].text, 'vidéo sponsorisée');
    assert.equal(notes[1].text.length, 140);
    assert.deepEqual(normalizeDb({ accounts: [account('nope')] }).accounts[0].notes, []);
    const many = Array.from({ length: MAX_NOTES + 20 }, (_, i) => ({ id: `n${i}`, t: new Date(Date.UTC(2026, 0, 1) + i * 3600000).toISOString(), text: `note ${i}` }));
    const capped = normalizeDb({ accounts: [account(many)] }).accounts[0].notes;
    assert.equal(capped.length, MAX_NOTES);
    assert.equal(capped.at(-1).id, `n${MAX_NOTES + 19}`, 'the newest are kept');
  });

  test('importing a backup merges notes into an existing account', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'statsp-notes-'));
    try {
      await writeFile(path.join(dir, 'db.json'), JSON.stringify({ accounts: [account([{ id: 'a', t: '2026-11-10T12:00:00Z', text: 'ici' }])] }));
      const store = await openStore(dir);
      store.importData({ accounts: [account([{ id: 'a', t: '2026-11-10T12:00:00Z', text: 'ici' }, { id: 'z', t: '2026-11-01T12:00:00Z', text: 'depuis la sauvegarde' }])] });
      assert.deepEqual(
        store.getAccount(ID).notes.map((n) => n.id),
        ['z', 'a'],
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('notes API', () => {
  let app;
  let dir;
  let base;
  const call = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: res.status === 204 ? null : await res.json() };
  };
  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'statsp-notes-api-'));
    await writeFile(path.join(dir, 'db.json'), JSON.stringify({ accounts: [account([])] }));
    app = await createApp({ dataDir: dir, net: fakeNet([]), autoSchedule: false, log: silentLog, lanInterfaces: () => [] });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${app.server.address().port}`;
  });
  after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('add, list with the account, refuse bad input, delete', async () => {
    const url = `/api/accounts/${ID}/notes`;
    assert.equal((await call('POST', url, { text: '   ' })).status, 400);
    assert.equal((await call('POST', url, { text: 'x'.repeat(141) })).status, 400);
    assert.equal((await call('POST', url, { text: 'futur', t: new Date(Date.now() + 5 * 86400000).toISOString() })).status, 400);
    assert.equal((await call('POST', url, { text: 'date', t: 'hier' })).status, 400);
    assert.equal((await call('POST', `/api/accounts/inconnu/notes`, { text: 'x' })).status, 404);

    const late = await call('POST', url, { text: 'Live 3 h', t: '2026-11-20T12:00:00.000Z' });
    assert.equal(late.status, 201);
    const early = await call('POST', url, { text: '<b>Collab</b> avec Léa', t: '2026-11-05T12:00:00.000Z' });
    assert.equal(early.data.text, '<b>Collab</b> avec Léa', 'stored as plain text (the page escapes it)');
    const got = await call('GET', `/api/accounts/${ID}`);
    assert.deepEqual(
      got.data.account.notes.map((n) => n.text),
      ['<b>Collab</b> avec Léa', 'Live 3 h'],
    );

    assert.equal((await call('DELETE', `${url}/${early.data.id}`)).status, 204);
    assert.equal((await call('DELETE', `${url}/${early.data.id}`)).status, 404);
    assert.deepEqual(
      (await call('GET', `/api/accounts/${ID}`)).data.account.notes.map((n) => n.id),
      [late.data.id],
    );
  });

  test('notes survive a restart', async () => {
    await app.close();
    app = await createApp({ dataDir: dir, net: fakeNet([]), autoSchedule: false, log: silentLog, lanInterfaces: () => [] });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${app.server.address().port}`;
    const got = await call('GET', `/api/accounts/${ID}`);
    assert.deepEqual(
      got.data.account.notes.map((n) => n.text),
      ['Live 3 h'],
    );
  });
});

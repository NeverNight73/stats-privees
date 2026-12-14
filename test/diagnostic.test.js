// Diagnostic file: useful, and nothing personal in it.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { redact } from '../src/diagnostic.js';
import { createApp } from '../server.js';
import { fakeNet, silentLog } from './helpers.js';

describe('diagnostic', () => {
  test('log lines lose user names, account ids, handles and addresses', () => {
    const line = 'C:\\Users\\jean\\data [refresh] youtube-UCabc123 @MonPseudo https://www.tiktok.com/@x 192.168.1.19 http://127.0.0.1:4321';
    const out = redact(line);
    for (const secret of ['jean', 'UCabc123', 'MonPseudo', 'tiktok.com', '192.168']) assert.ok(!out.includes(secret), secret);
    assert.match(out, /127\.0\.0\.1:4321/);
  });

  test('download: version, counts, log tail; no account name', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'statsp-diag-'));
    await writeFile(path.join(dir, 'db.json'), JSON.stringify({ accounts: [{ id: 'youtube-UCzzz', platform: 'youtube', ref: { kind: 'channel', value: 'UCzzz' }, name: 'Chaîne secrète' }] }));
    await writeFile(path.join(dir, 'app.log'), '2026 [refresh] youtube-UCzzz : panne\n');
    const app = await createApp({ dataDir: dir, net: fakeNet([]), autoSchedule: false, log: silentLog, lanInterfaces: () => [] });
    try {
      await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
      const base = `http://127.0.0.1:${app.server.address().port}`;
      const res = await fetch(`${base}/api/diagnostic`);
      assert.match(res.headers.get('content-disposition'), /diagnostic-.*\.txt/);
      const text = await res.text();
      assert.match(text, /1 YouTube, 0 TikTok/);
      assert.match(text, /panne/);
      assert.ok(!text.includes('UCzzz') && !text.includes('secrète'));
      assert.match((await (await fetch(`${base}/api/version`)).json()).version, /^\d+\.\d+\.\d+$/);
    } finally {
      await app.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

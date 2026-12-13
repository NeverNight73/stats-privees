// Portable build: folder layout, data/ kept on rebuild and never packed, nothing private in the zip.
// A tiny fake node.exe keeps the test fast; the real build is checked by hand (npm run build:portable).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildPortable, APP_FILES } from '../scripts/build-portable.mjs';

describe('portable build', () => {
  let out;
  let fakeNode;
  before(async () => {
    out = await mkdtemp(path.join(tmpdir(), 'statsp-portable-'));
    fakeNode = path.join(out, 'fake-node.exe');
    await writeFile(fakeNode, 'not really node');
  });
  after(() => rm(out, { recursive: true, force: true }));

  test('folder: app files, bundled runtime, readme; no tests, scripts or data', async () => {
    const { dir } = buildPortable({ outDir: out, node: fakeNode, nodeVersion: 'v0.0.0-test', exe: false, zip: false });
    for (const name of APP_FILES) assert.ok(existsSync(path.join(dir, name)), name);
    assert.ok(existsSync(path.join(dir, 'public', 'login.html')));
    assert.ok(existsSync(path.join(dir, 'src', 'auth.js')));
    assert.equal(await readFile(path.join(dir, 'runtime', 'node.exe'), 'utf8'), 'not really node');
    for (const name of ['test', 'scripts', 'launcher', 'data', '.claude', 'start.bat']) assert.ok(!existsSync(path.join(dir, name)), `${name} must not be copied`);
    const readme = await readFile(path.join(dir, 'LISEZ-MOI.txt'), 'utf8');
    assert.ok(readme.startsWith('﻿'), 'BOM for Notepad');
    assert.match(readme, /double-clic sur StatsPrivees\.exe\.\r\n/, 'CRLF line ends');
    assert.match(readme, /Node\.js v0\.0\.0-test/);
  });

  test('rebuild keeps a data/ folder in use and leaves it out of the zip', { skip: process.platform !== 'win32' && 'zip uses Windows tar' }, async () => {
    const dir = path.join(out, 'StatsPrivees');
    await mkdir(path.join(dir, 'data'), { recursive: true });
    await writeFile(path.join(dir, 'data', 'db.json'), '{"accounts":["mes-comptes"]}');
    await writeFile(path.join(dir, 'public', 'stale.js'), 'old build leftover');
    const { zip } = buildPortable({ outDir: out, node: fakeNode, exe: false, zip: true });
    assert.equal(await readFile(path.join(dir, 'data', 'db.json'), 'utf8'), '{"accounts":["mes-comptes"]}', 'data untouched');
    assert.ok(!existsSync(path.join(dir, 'public', 'stale.js')), 'old files are cleared');
    const entries = execFileSync('tar', ['-tf', zip], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
    assert.ok(entries.includes('StatsPrivees/runtime/node.exe'));
    assert.ok(entries.includes('StatsPrivees/server.js'));
    assert.ok(entries.includes('StatsPrivees/public/index.html'));
    assert.ok(entries.every((e) => e.startsWith('StatsPrivees/')), 'single top folder');
    assert.ok(!entries.some((e) => e.includes('/data')), 'personal data never packed');
  });
});

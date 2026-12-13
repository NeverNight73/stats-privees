// One-file exe (npm run build:onefile): what is packed inside, nothing private, really embedded.
// A tiny fake node.exe keeps the test fast; the real exe was checked by hand from an empty
// folder (first launch unpacks, second launch reuses, data kept in %LOCALAPPDATA%).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageOnefile, buildOnefile } from '../scripts/build-onefile.mjs';
import { findCsc } from '../scripts/build-exe.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const windows = process.platform === 'win32';

describe('one-file exe', { skip: !windows && 'Windows only (tar.exe, C# compiler)' }, () => {
  let work;
  let fakeNode;
  before(async () => {
    work = await mkdtemp(path.join(tmpdir(), 'statsp-onefile-'));
    fakeNode = path.join(work, 'fake-node.exe');
    await writeFile(fakeNode, 'not really node');
  });
  after(() => rm(work, { recursive: true, force: true }));

  test('the packed app: engine, pages, its own Node.js; never data, tests, tools or keys', () => {
    const s = stageOnefile({ work, node: fakeNode, nodeVersion: 'v0-test' });
    assert.match(s.id, /^[0-9a-f]{16}$/);
    const entries = execFileSync('tar', ['-tf', s.zip], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
    for (const f of ['server.js', 'package.json', 'src/store.js', 'src/tracker.js', 'public/index.html', 'public/app.js', 'runtime/node.exe']) assert.ok(entries.includes(f), f);
    assert.ok(entries.every((e) => !e.startsWith('/') && !e.includes('\\')), 'relative names with forward slashes');
    assert.ok(!entries.some((e) => /^(data|test|tools|scripts|android|launcher|dist|build)\//.test(e) || /\.jks$|password/.test(e)), 'nothing private or for development');
  });

  test('the zip and its id are embedded in the exe', { skip: !findCsc() && 'C# compiler missing' }, async () => {
    const out = path.join(work, 'StatsPrivees.exe');
    const r = buildOnefile({ out, work, node: fakeNode });
    const exe = await readFile(out);
    assert.ok(exe.includes(Buffer.from('StatsPrivees.app.zip')), 'zip resource');
    assert.ok(exe.includes(Buffer.from('StatsPrivees.app.id')), 'id resource');
    assert.ok(exe.includes(Buffer.from(r.id)), 'id value');
    assert.ok(r.size > (await readFile(r.zip)).length, 'the exe carries the whole zip');
  });

  test('the launcher unpacks once, keeps data outside the app, passes the real exe path', async () => {
    const cs = await readFile(path.join(ROOT, 'launcher', 'StatsPrivees.cs'), 'utf8');
    assert.match(cs, /Path\.Combine\(Home\(\), "app", Id\(\)\)/, 'one folder per version');
    assert.match(cs, /Path\.Combine\(Home\(\), "data"\)/, 'data kept across versions');
    assert.match(cs, /Directory\.Move\(tmp, dir\)/, 'never a half-unpacked app');
    assert.match(cs, /EnvironmentVariables\["DATA_DIR"\] = dataDir/);
    assert.match(cs, /EnvironmentVariables\["STATS_EXE"\] = Application\.ExecutablePath/);
    const server = await readFile(path.join(ROOT, 'server.js'), 'utf8');
    assert.match(server, /process\.env\.STATS_EXE \|\| path\.join\(ROOT, 'StatsPrivees\.exe'\)/);
  });
});

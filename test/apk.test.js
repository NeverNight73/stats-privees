// Android app: automatic versioning, download from the PC (public on the Wi-Fi), real APK content.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nextVersion, sourceHash, readBadging, findTools, PACKAGE } from '../scripts/build-apk.mjs';
import { createApp } from '../server.js';
import { fakeNet, silentLog } from './helpers.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const APK = path.join(ROOT, 'apk', 'StatsPrivees.apk');
const built = existsSync(APK);
let toolsHere = true;
try {
  findTools();
} catch {
  toolsHere = false;
}

describe('APK version', () => {
  test('goes up only when the app changes', () => {
    const first = nextVersion(null, 'aaa');
    assert.deepEqual(first, { versionCode: 1, versionName: '1.1', sourceHash: 'aaa', changed: true });
    const same = nextVersion({ versionCode: 1, versionName: '1.1', sourceHash: 'aaa' }, 'aaa');
    assert.equal(same.versionCode, 1);
    assert.equal(same.changed, false);
    const next = nextVersion({ versionCode: 4, versionName: '1.4', sourceHash: 'aaa' }, 'bbb');
    assert.deepEqual(next, { versionCode: 5, versionName: '1.5', sourceHash: 'bbb', changed: true });
  });

  test('the fingerprint follows the whole app: web pages, engine, phone runtime, icon', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'statsp-apk-'));
    try {
      for (const d of [['android', 'src', 'x'], ['android', 'web', 'phone'], ['scripts'], ['public'], ['src']]) await mkdir(path.join(dir, ...d), { recursive: true });
      await writeFile(path.join(dir, 'android', 'AndroidManifest.xml'), '<manifest/>');
      await writeFile(path.join(dir, 'android', 'src', 'x', 'A.java'), 'class A {}');
      await writeFile(path.join(dir, 'android', 'web', 'phone', 'boot.js'), '// boot');
      await writeFile(path.join(dir, 'public', 'app.js'), '// app v1');
      await writeFile(path.join(dir, 'src', 'store.js'), '// store');
      await writeFile(path.join(dir, 'server.js'), '// server');
      await writeFile(path.join(dir, 'scripts', 'icon.mjs'), '// icon v1');
      const h1 = sourceHash(dir);
      assert.equal(sourceHash(dir), h1, 'stable');
      await writeFile(path.join(dir, 'scripts', 'icon.mjs'), '// icon v2');
      const h2 = sourceHash(dir);
      assert.notEqual(h2, h1, 'new logo = new version');
      await writeFile(path.join(dir, 'public', 'app.js'), '// app v2');
      const h3 = sourceHash(dir);
      assert.notEqual(h3, h2, 'a change to the web app = new version');
      await writeFile(path.join(dir, 'src', 'store.js'), '// store v2');
      assert.notEqual(sourceHash(dir), h3, 'a change to the engine = new version');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('APK download from the PC', { skip: !built && 'npm run build:apk not run yet' }, () => {
  let app;
  let dir;
  let port;
  const get = (host, p, method = 'GET') => fetch(`http://${host}:${port}${p}`, { method, redirect: 'manual' });
  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'statsp-apk-srv-'));
    app = await createApp({ dataDir: dir, net: fakeNet([]), autoSchedule: false, log: silentLog, lanInterfaces: () => ['127.0.0.2'] });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    port = app.server.address().port;
    const on = await fetch(`http://127.0.0.1:${port}/api/lan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'motdepasse-apk', enabled: true }) });
    assert.equal(on.status, 200);
  });
  after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('served with the Android type, as an attachment, version file alongside', async () => {
    const r = await get('127.0.0.1', '/apk/StatsPrivees.apk');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'application/vnd.android.package-archive');
    assert.match(r.headers.get('content-disposition'), /attachment; filename="StatsPrivees.apk"/);
    const body = Buffer.from(await r.arrayBuffer());
    assert.deepEqual(body, await readFile(APK));
    const v = await (await get('127.0.0.1', '/apk/version.json')).json();
    assert.equal(v.size, body.length);
    assert.ok(Number.isInteger(v.versionCode) && v.versionCode >= 1);
    assert.equal((await get('127.0.0.1', '/apk/StatsPrivees.apk', 'HEAD')).status, 200);
    assert.equal((await get('127.0.0.1', '/apk/StatsPrivees.apk', 'POST')).status, 405);
    assert.equal((await get('127.0.0.1', '/apk/autre.apk')).status, 404);
  });

  test('a phone on the Wi-Fi gets it before signing in; the rest still needs the password', async () => {
    assert.equal((await get('127.0.0.2', '/apk/version.json')).status, 200);
    assert.equal((await get('127.0.0.2', '/apk/StatsPrivees.apk')).status, 200);
    assert.equal((await get('127.0.0.2', '/api/accounts')).status, 401);
    assert.equal((await get('127.0.0.2', '/')).status, 302);
  });
});

describe('APK content', { skip: (!built || !toolsHere) && 'APK or Android tools missing' }, () => {
  test('package, version, Android 7+, internet and notifications only, launcher activity', async () => {
    const b = readBadging(APK);
    const v = JSON.parse(await readFile(path.join(ROOT, 'apk', 'version.json'), 'utf8'));
    assert.equal(b.package, PACKAGE);
    assert.equal(b.versionCode, v.versionCode);
    assert.equal(b.versionName, v.versionName);
    assert.equal(b.minSdk, 24);
    assert.equal(b.targetSdk, 34);
    assert.equal(b.label, 'Statistique Réseaux');
    assert.deepEqual(b.permissions, ['android.permission.INTERNET', 'android.permission.POST_NOTIFICATIONS']);
    assert.equal(b.launchable, `${PACKAGE}.MainActivity`);
  });

  test('the web app is inside, under names Android can open (forward slashes)', { skip: process.platform !== 'win32' && 'uses Windows tar' }, async () => {
    const { execFileSync } = await import('node:child_process');
    const entries = execFileSync('tar', ['-tf', APK], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
    assert.ok(!entries.some((e) => e.includes('\\')), `no backslash in names: ${entries.find((e) => e.includes('\\'))}`);
    for (const f of ['assets/web/phone.html', 'assets/web/server.js', 'assets/web/src/store.js', 'assets/web/public/app.js', 'assets/web/phone/boot.js', 'assets/web/phone/background.js', 'assets/web/phone/background.html', 'classes.dex']) {
      assert.ok(entries.includes(f), f);
    }
    assert.ok(!entries.some((e) => /signing|\.jks|^data\/|^tools\//.test(e)), 'nothing private');
  });
});

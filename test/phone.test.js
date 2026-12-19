// Standalone Android app: the phone runtime (android/web/phone/) and what goes into the APK.
// The full app was also checked in a real browser with scripts/phone-sim.mjs.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PhoneBuffer } from '../android/web/phone/buffer.js';
import phonePath from '../android/web/phone/shims/path.js';
import { createLocalApi, jsonOf } from '../android/web/phone/local.js';
import { nativeFetch } from '../android/web/phone/net.js';
import { IMPORT_MAP, phoneHtml, assetFor, webFiles } from '../scripts/phone-web.mjs';
import { sniffImage } from '../src/media.js';
import { createApp } from '../server.js';
import { fakeNet, silentLog, JPEG } from './helpers.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

describe('phone runtime: Node stand-ins', () => {
  test('Buffer: utf8, base64, ascii, concat, image detection', () => {
    const b = PhoneBuffer.from('Élan 📈');
    assert.equal(b.toString(), 'Élan 📈');
    assert.equal(PhoneBuffer.from(b.toString('base64'), 'base64').toString(), 'Élan 📈');
    assert.equal(b.toString('base64'), Buffer.from('Élan 📈').toString('base64'), 'same as Node');
    const all = PhoneBuffer.concat([PhoneBuffer.from('ab'), PhoneBuffer.from('cd')]);
    assert.equal(all.toString(), 'abcd');
    assert.equal(PhoneBuffer.from(new Uint8Array([71, 73, 70, 56]).buffer).toString('ascii', 0, 4), 'GIF8');
    assert.equal(sniffImage(PhoneBuffer.from(JPEG)), 'image/jpeg', 'media.js works with the phone Buffer');
    const webp = PhoneBuffer.from('RIFF\0\0\0\0WEBPVP8 ', 'ascii');
    assert.equal(sniffImage(webp), 'image/webp');
    assert.ok(PhoneBuffer.isBuffer(all));
  });

  test('path: the joins and splits server.js, store.js and media.js need', () => {
    assert.equal(phonePath.join('/data', 'media', 'a.img'), '/data/media/a.img');
    assert.equal(phonePath.join('/', 'public'), '/public');
    assert.equal(phonePath.dirname('/server.js'), '/');
    assert.equal(phonePath.dirname('/data/db.json'), '/data');
    assert.equal(phonePath.extname('/lib/charts.js'), '.js');
    assert.equal(phonePath.extname('/data/.hidden'), '');
    assert.equal(phonePath.normalize('/public/../server.js'), '/server.js');
    assert.equal(phonePath.basename('/data/db.json', '.json'), 'db');
    assert.equal(phonePath.resolve('/a', 'b', '../c'), '/a/c');
    assert.equal(phonePath.sep, '/');
  });

  test('every node:* import of the shared code has a phone stand-in', async () => {
    const files = [path.join(ROOT, 'server.js'), ...(await readdir(path.join(ROOT, 'src'))).map((f) => path.join(ROOT, 'src', f))];
    const used = new Set();
    for (const f of files) for (const m of (await readFile(f, 'utf8')).matchAll(/from '(node:[\w/]+)'/g)) used.add(m[1]);
    assert.ok(used.has('node:fs/promises'));
    const missing = [...used].filter((s) => !IMPORT_MAP.imports[s]);
    assert.deepEqual(missing, [], 'add a shim in android/web/phone/shims/ and IMPORT_MAP');
    for (const target of Object.values(IMPORT_MAP.imports)) {
      await readFile(path.join(ROOT, 'android', 'web', target.replace(/^\//, '')), 'utf8'); // exists
    }
  });

  test('a failed file read is not mistaken for a missing file (would start an empty database)', async () => {
    const { readFile: phoneRead } = await import('../android/web/phone/shims/fs-promises.js');
    const realWindow = globalThis.window;
    try {
      globalThis.window = { Native: { fsRead: () => '!EIO:disque occupé' } };
      await assert.rejects(phoneRead('/data/db.json', 'utf8'), { code: 'EIO' });
      globalThis.window.Native.fsRead = () => null;
      await assert.rejects(phoneRead('/data/db.json', 'utf8'), { code: 'ENOENT' });
      const java = await readFile(path.join(ROOT, 'android', 'src', 'fr', 'statsprivees', 'app', 'EngineHost.java'), 'utf8');
      assert.match(java, /return "!EIO:" \+/);
    } finally {
      globalThis.window = realWindow;
    }
  });

  test('web relay: headers passed, final address kept, no answer = network error', async () => {
    const real = globalThis.fetch;
    const seen = [];
    globalThis.fetch = async (url) => {
      seen.push([url, new URL(url, 'https://statsprivees.app').searchParams.get('h')]);
      if (url.includes('panne')) return new Response(null, { status: 502, headers: { 'x-net-error': encodeURIComponent('Délai dépassé') } });
      return new Response('<html>ok</html>', { status: 200, headers: { 'x-final-url': 'https://www.youtube.com/@x/about' } });
    };
    try {
      const r = await nativeFetch('https://www.youtube.com/@x/about?hl=en', { headers: { 'user-agent': 'UA' } });
      assert.ok(seen[0][0].startsWith(`/__net?u=${encodeURIComponent('https://www.youtube.com/@x/about?hl=en')}&h=`));
      assert.deepEqual(JSON.parse(seen[0][1]), { 'user-agent': 'UA' });
      assert.equal(r.ok, true);
      assert.equal(r.url, 'https://www.youtube.com/@x/about');
      assert.equal(await r.text(), '<html>ok</html>');
      await assert.rejects(nativeFetch('https://panne.example/'), /Délai dépassé/);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe('phone runtime: the engine without a network server', () => {
  let app;
  let dir;
  let local;
  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'statsp-phone-'));
    app = await createApp({ dataDir: dir, net: fakeNet([]), autoSchedule: false, log: silentLog, lanInterfaces: () => [] });
    local = createLocalApi(app.server.listeners('request')[0]); // the same handler the app gets
  });
  after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('JSON answers, errors and 204 come back as on the PC', async () => {
    const s = await local.request('GET', '/api/settings');
    assert.equal(s.status, 200);
    assert.ok(jsonOf(s).autoRefreshHours >= 0);
    const bad = await local.request('POST', '/api/accounts', { platform: 'myspace', input: 'x' });
    assert.equal(bad.status, 400);
    assert.match(jsonOf(bad).error, /Choisis un réseau dans la liste/);
    const put = await local.request('PUT', '/api/settings', { autoRefreshHours: 3 });
    assert.equal(jsonOf(put).autoRefreshHours, 3);
    assert.equal((await local.request('GET', '/api/nope')).status, 404);
  });

  test('downloads keep their file name (backup)', async () => {
    const r = await local.request('GET', '/api/export');
    assert.equal(r.status, 200);
    assert.match(r.headers['content-disposition'], /attachment; filename="stats-privees-\d{4}-\d{2}-\d{2}\.json"/);
    assert.ok(Array.isArray(jsonOf(r).accounts));
  });
});

describe('what goes into the APK', () => {
  test('start page: import map and phone runtime before app.js', async () => {
    const html = phoneHtml(await readFile(path.join(ROOT, 'public', 'index.html'), 'utf8'));
    const map = html.indexOf('<script type="importmap">');
    const boot = html.indexOf('/phone/boot.js');
    const appJs = html.indexOf('src="/app.js"');
    assert.ok(map > 0 && map < boot && boot < appJs, 'order: import map, boot, app');
    assert.match(html, /Sur ce téléphone/);
    assert.throws(() => phoneHtml('<html></html>'), /introuvable/);
  });

  test('addresses map to the app files; nothing outside', () => {
    assert.equal(assetFor('/'), 'phone.html');
    assert.equal(assetFor('/app.js'), 'public/app.js');
    assert.equal(assetFor('/lib/metrics.js'), 'public/lib/metrics.js');
    assert.equal(assetFor('/public/lib/metrics.js'), 'public/lib/metrics.js', 'as server.js imports it');
    assert.equal(assetFor('/server.js'), 'server.js');
    assert.equal(assetFor('/src/store.js'), 'src/store.js');
    assert.equal(assetFor('/phone/boot.js'), 'phone/boot.js');
    assert.equal(assetFor('/../data/db.json'), null);
    assert.equal(assetFor('/%2e%2e/secret'), null);
  });

  test('the APK carries the web app, the engine and the phone runtime, not the PC tools', () => {
    const dests = new Set(webFiles(ROOT).map(([, d]) => d));
    for (const f of ['server.js', 'src/store.js', 'src/tracker.js', 'src/youtube.js', 'src/tiktok.js', 'public/app.js', 'public/index.html', 'public/lib/metrics.js', 'phone/boot.js', 'phone/shims/fs-promises.js']) {
      assert.ok(dests.has(f), f);
    }
    assert.ok(![...dests].some((d) => /^(data|tools|test|scripts|android\/signing)\//.test(d)), 'no data, tools, tests or signing key');
  });
});

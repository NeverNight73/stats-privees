// Phone access over the home Wi-Fi: password, session cookie, PC-only settings.
// The "Wi-Fi address" is simulated with 127.0.0.2 so the test never touches the real network.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';
import { createAuth, readCookie, COOKIE } from '../src/auth.js';
import { createSystem, parseNetProfiles } from '../src/system.js';
import { fakeNet, silentLog } from './helpers.js';

const PASSWORD = 'motdepasse-test';
const LAN_IP = '127.0.0.2';

describe('auth module', () => {
  let dir;
  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'statsp-auth-'));
  });
  after(() => rm(dir, { recursive: true, force: true }));

  test('password rules, verify, persistence without the clear password', async () => {
    const auth = await createAuth(dir);
    assert.equal(auth.enabled, false);
    assert.equal(auth.hasPassword, false);
    await assert.rejects(auth.setEnabled(true), /mot de passe/);
    await assert.rejects(auth.setPassword('court'), /8 caractères/);
    await assert.rejects(auth.setPassword('x'.repeat(201)), /trop long/);
    await auth.setPassword(PASSWORD);
    await auth.setEnabled(true);
    assert.equal(auth.enabled, true);
    assert.equal(auth.verify(PASSWORD), true);
    assert.equal(auth.verify('mauvais-mot'), false);
    assert.equal(auth.verify(undefined), false);
    const file = await readFile(path.join(dir, 'auth.json'), 'utf8');
    assert.ok(!file.includes(PASSWORD), 'the password itself is never stored');
    const again = await createAuth(dir);
    assert.equal(again.enabled, true);
    assert.equal(again.verify(PASSWORD), true);
  });

  test('session token: valid, tampered, expired, revoked by a new password', async () => {
    let t = Date.UTC(2026, 10, 1);
    const auth = await createAuth(dir, { now: () => t });
    const { token, maxAge } = auth.issueToken();
    assert.equal(maxAge, 30 * 86400);
    assert.equal(auth.checkToken(token), true);
    assert.equal(auth.checkToken(token.slice(0, -2) + (token.endsWith('A') ? 'BB' : 'AA')), false);
    const [v, exp, sig] = token.split('.');
    assert.equal(auth.checkToken(`${v}.${Number(exp) + 1000}.${sig}`), false, 'expiry cannot be extended');
    assert.equal(auth.checkToken(''), false);
    assert.equal(auth.checkToken(null), false);
    t += 31 * 86400000;
    assert.equal(auth.checkToken(token), false, 'expired after 30 days');
    t = Date.UTC(2026, 10, 1);
    assert.equal(auth.checkToken(token), true);
    await auth.setPassword('nouveau-mot-de-passe');
    assert.equal(auth.checkToken(token), false, 'a new password signs every phone out');
  });

  test('login rate limit: 5 tries a minute per address', async () => {
    let t = 0;
    const auth = await createAuth(dir, { now: () => t });
    for (let i = 0; i < 5; i++) assert.equal(auth.allowAttempt('10.0.0.5'), true);
    assert.equal(auth.allowAttempt('10.0.0.5'), false);
    assert.equal(auth.allowAttempt('10.0.0.6'), true, 'other addresses are not affected');
    t += 61000;
    assert.equal(auth.allowAttempt('10.0.0.5'), true);
    auth.resetAttempts('10.0.0.5');
    for (let i = 0; i < 5; i++) assert.equal(auth.allowAttempt('10.0.0.5'), true);
  });

  test('readCookie', () => {
    assert.equal(readCookie('a=1; sp_session=abc.def; b=2', COOKIE), 'abc.def');
    assert.equal(readCookie('sp_session_x=1', COOKIE), null);
    assert.equal(readCookie(undefined, COOKIE), null);
    assert.equal(readCookie('broken; =x', COOKIE), null);
  });
});

describe('Windows network type', () => {
  test('profiles are parsed; a Public home network is reported (it blocks the phone)', async () => {
    const text = 'Ethernet\tPublic\t192.168.1.19\r\nWi-Fi\tPrivate\t192.168.1.42,10.0.0.5\r\n\r\nbroken line';
    assert.deepEqual(parseNetProfiles(text), [
      { alias: 'Ethernet', category: 'Public', ips: ['192.168.1.19'] },
      { alias: 'Wi-Fi', category: 'Private', ips: ['192.168.1.42', '10.0.0.5'] },
    ]);
    assert.deepEqual(parseNetProfiles(''), []);
    let calls = 0;
    const sys = createSystem({ exePath: 'x', platform: 'win32', reg: async () => ({ code: 1, stdout: '' }), netProfiles: async () => (calls++, text) });
    assert.equal((await sys.networks())[0].category, 'Public');
    await sys.networks();
    assert.equal(calls, 1, 'cached for a minute');
    assert.deepEqual(await createSystem({ exePath: 'x', platform: 'linux' }).networks(), []);
  });
});

describe('phone access API', () => {
  let app;
  let dir;
  let port;
  const calls = { autostart: 0, shutdown: 0 };
  const system = {
    info: async () => ({ autostart: false, exe: false }),
    setAutostart: async (on) => {
      calls.autostart++;
      return { autostart: on };
    },
    trayPing() {},
  };

  async function start() {
    app = await createApp({
      dataDir: dir,
      net: fakeNet([]),
      autoSchedule: false,
      log: silentLog,
      system,
      lanInterfaces: () => [LAN_IP],
      onShutdown: () => calls.shutdown++,
    });
    await new Promise((r) => app.server.listen(port ?? 0, '127.0.0.1', r));
    port = app.server.address().port;
    await app.startLan();
  }

  const call = async (host, method, p, { body, cookie, headers = {} } = {}) => {
    const res = await fetch(`http://${host}:${port}${p}`, {
      method,
      redirect: 'manual',
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const type = res.headers.get('content-type') ?? '';
    const data = type.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  };
  const pc = (...a) => call('127.0.0.1', ...a);
  const phone = (...a) => call(LAN_IP, ...a);
  /** Raw request on the Wi-Fi listener, to forge the Host header. */
  const rawPhone = (method, p, headers) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: LAN_IP, port, path: p, method, headers }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      req.end();
    });
  let cookie;

  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'statsp-lan-'));
    await start();
  });
  after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('off by default: nothing listens on the Wi-Fi address', async () => {
    const r = await pc('GET', '/api/lan');
    assert.equal(r.status, 200);
    assert.deepEqual(r.data, { enabled: false, hasPassword: false, addresses: [LAN_IP], urls: [], networks: [] });
    await assert.rejects(phone('GET', '/'));
  });

  test('switching on needs a password of 8 characters', async () => {
    assert.equal((await pc('POST', '/api/lan', { body: { enabled: true } })).status, 400);
    assert.equal((await pc('POST', '/api/lan', { body: { password: 'court', enabled: true } })).status, 400);
    const r = await pc('POST', '/api/lan', { body: { password: PASSWORD, enabled: true } });
    assert.equal(r.status, 200);
    assert.equal(r.data.enabled, true);
    assert.deepEqual(r.data.urls, [`http://${LAN_IP}:${port}`]);
  });

  test('signed out, the phone only reaches the sign-in page', async () => {
    const home = await phone('GET', '/');
    assert.equal(home.status, 302);
    assert.equal(home.headers.get('location'), '/login.html');
    assert.equal((await phone('GET', '/api/accounts')).status, 401);
    assert.equal((await phone('GET', '/app.js')).status, 302);
    assert.equal((await phone('GET', '/media/abc.img')).status, 302);
    for (const p of ['/login.html', '/login.js', '/style.css', '/favicon.svg']) assert.equal((await phone('GET', p)).status, 200, p);
  });

  test('wrong password refused, right one gives a strict HttpOnly cookie', async () => {
    const bad = await phone('POST', '/api/login', { body: { password: 'pas-le-bon' } });
    assert.equal(bad.status, 401);
    assert.match(bad.data.error, /incorrect/);
    const ok = await phone('POST', '/api/login', { body: { password: PASSWORD } });
    assert.equal(ok.status, 200);
    const set = ok.headers.get('set-cookie');
    assert.match(set, /HttpOnly/);
    assert.match(set, /SameSite=Strict/);
    assert.match(set, /Max-Age=2592000/);
    cookie = set.split(';')[0];
    assert.equal((await phone('GET', '/api/accounts', { cookie })).status, 200);
    assert.equal((await phone('GET', '/', { cookie })).status, 200);
    assert.equal((await phone('GET', '/api/accounts', { cookie: `${COOKIE}=v1.9999999999999.forgedsignature1234567` })).status, 401);
  });

  test('PC-only settings are refused from the phone, even signed in', async () => {
    assert.equal((await phone('GET', '/api/lan', { cookie })).status, 403);
    assert.equal((await phone('POST', '/api/lan', { cookie, body: { enabled: false } })).status, 403);
    assert.equal((await phone('GET', '/api/system', { cookie })).status, 403);
    assert.equal((await phone('POST', '/api/autostart', { cookie, body: { enabled: true } })).status, 403);
    assert.equal((await phone('POST', '/api/shutdown', { cookie, body: {} })).status, 403);
    assert.equal(calls.autostart, 0);
    assert.equal(calls.shutdown, 0);
    assert.equal((await pc('GET', '/api/lan')).data.enabled, true, 'still on');
  });

  test('foreign Host or Origin is blocked on the Wi-Fi listener too', async () => {
    assert.equal(await rawPhone('GET', '/login.html', { host: 'evil.example' }), 403);
    const r = await phone('POST', '/api/login', { body: { password: PASSWORD }, headers: { origin: 'http://evil.example' } });
    assert.equal(r.status, 403);
  });

  test('the PC never needs the password', async () => {
    assert.equal((await pc('GET', '/api/accounts')).status, 200);
    assert.equal((await pc('GET', '/')).status, 200);
  });

  test('a new password signs the phone out', async () => {
    const r = await pc('POST', '/api/lan', { body: { password: 'autre-mot-de-passe', enabled: true } });
    assert.equal(r.status, 200);
    assert.equal((await phone('GET', '/api/accounts', { cookie })).status, 401);
    const ok = await phone('POST', '/api/login', { body: { password: 'autre-mot-de-passe' } });
    assert.equal(ok.status, 200);
    cookie = ok.headers.get('set-cookie').split(';')[0];
  });

  test('access stays on after a restart', async () => {
    await app.close();
    await start();
    assert.equal((await pc('GET', '/api/lan')).data.enabled, true);
    assert.equal((await phone('GET', '/api/accounts', { cookie })).status, 200, 'same cookie still valid');
  });

  test('too many wrong passwords: blocked for a minute', async () => {
    for (let i = 0; i < 5; i++) assert.equal((await phone('POST', '/api/login', { body: { password: 'faux-mot-' + i } })).status, 401);
    const r = await phone('POST', '/api/login', { body: { password: 'autre-mot-de-passe' } });
    assert.equal(r.status, 429);
  });

  test('switching off closes the Wi-Fi listener; on again keeps the password', async () => {
    const off = await pc('POST', '/api/lan', { body: { enabled: false } });
    assert.equal(off.data.enabled, false);
    assert.deepEqual(off.data.urls, []);
    assert.equal(off.data.hasPassword, true);
    await assert.rejects(phone('GET', '/login.html'));
    const on = await pc('POST', '/api/lan', { body: { enabled: true } });
    assert.equal(on.data.enabled, true);
    assert.equal((await phone('GET', '/login.html')).status, 200);
  });
});

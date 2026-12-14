// Windows integration: icon file, start-with-Windows, tray heartbeat, clean shutdown.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { makeIco, renderIcon } from '../scripts/icon.mjs';
import { createSystem } from '../src/system.js';
import { createApp } from '../server.js';
import { fakeNet, silentLog } from './helpers.js';

describe('icon', () => {
  test('valid .ico with small bitmaps and a 256 px PNG', () => {
    const ico = makeIco();
    assert.equal(ico.readUInt16LE(2), 1, 'type icon');
    const count = ico.readUInt16LE(4);
    assert.equal(count, 8);
    const last = 6 + (count - 1) * 16;
    assert.equal(ico[last], 0, '256 is stored as 0');
    const off = ico.readUInt32LE(last + 12);
    assert.deepEqual([...ico.subarray(off, off + 4)], [137, 80, 78, 71], 'PNG signature');
    assert.equal(off + ico.readUInt32LE(last + 8), ico.length, 'last image ends the file');
  });
  test('logo pixels: rounded navy square, linked points, orange summit', () => {
    const S = 96; // 1 px per unit of the artwork
    const px = renderIcon(S);
    const at = (x, y, from = px) => [...from.subarray((y * S + x) * 4, (y * S + x) * 4 + 4)];
    assert.equal(at(1, 1)[3], 0, 'rounded corner is transparent');
    const back = at(48, 12);
    assert.equal(back[3], 255);
    assert.ok(back[2] > back[0] && back[0] < 60, `navy background, got ${back}`);
    assert.ok(at(22, 70).slice(0, 3).every((v) => v === 255), 'white point');
    const summit = at(74, 26);
    assert.ok(summit[0] > 240 && summit[1] > 150 && summit[2] < 100, `orange point, got ${summit}`);
    const link = at(31, 58);
    assert.ok(link[2] > 240 && link[0] < 170, `blue link, got ${link}`);
    const alone = renderIcon(S, { background: false });
    assert.equal(at(48, 12, alone)[3], 0, 'no background for the Android foreground');
    assert.equal(at(22, 70, alone)[3], 255);
  });
});

describe('start with Windows', () => {
  const fakeReg = () => {
    const calls = [];
    let value = null;
    const reg = async (args) => {
      calls.push(args);
      if (args[0] === 'query') return value ? { code: 0, stdout: `    StatsPrivees    REG_SZ    ${value}` } : { code: 1, stdout: '' };
      if (args[0] === 'add') value = args[args.indexOf('/d') + 1];
      if (args[0] === 'delete') value = null;
      return { code: 0, stdout: '' };
    };
    return {
      calls,
      reg,
      get value() {
        return value;
      },
    };
  };

  test('enable writes the per-user Run value with --silent; disable removes it', async () => {
    const f = fakeReg();
    const sys = createSystem({ exePath: 'X:\\app\\StatsPrivees.exe', reg: f.reg, platform: 'win32', exists: () => true });
    assert.equal((await sys.info()).autostart, false);
    assert.equal((await sys.setAutostart(true)).autostart, true);
    assert.equal(f.value, '"X:\\app\\StatsPrivees.exe" --silent');
    assert.ok(f.calls.some((c) => c[1] === 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'));
    assert.equal((await sys.setAutostart(false)).autostart, false);
  });
  test('refused without the exe, and outside Windows', async () => {
    const f = fakeReg();
    await assert.rejects(createSystem({ exePath: 'x', reg: f.reg, platform: 'win32', exists: () => false }).setAutostart(true), /introuvable/);
    await assert.rejects(createSystem({ exePath: 'x', reg: f.reg, platform: 'linux' }).setAutostart(true), /Windows/);
    assert.equal(f.calls.length, 0);
  });
});

describe('tray API', () => {
  test('heartbeat, autostart endpoint, shutdown only from this computer', async () => {
    let value = null;
    const reg = async (args) => {
      if (args[0] === 'query') return value ? { code: 0, stdout: 'StatsPrivees REG_SZ x' } : { code: 1, stdout: '' };
      value = args[0] === 'add' ? 'x' : null;
      return { code: 0, stdout: '' };
    };
    let stopped = 0;
    const app = await createApp({
      dataDir: await mkdtemp(path.join(tmpdir(), 'statsp-tray-')),
      net: fakeNet([]),
      autoSchedule: false,
      log: silentLog,
      system: createSystem({ exePath: 'C:\\x\\StatsPrivees.exe', reg, platform: 'win32', exists: () => true }),
      onShutdown: () => stopped++,
    });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const j = async (m, p, b, h = {}) =>
      (await fetch(base + p, { method: m, headers: { ...(b ? { 'content-type': 'application/json' } : {}), ...h }, body: b ? JSON.stringify(b) : undefined })).json();
    assert.equal((await j('GET', '/api/system')).tray, false);
    await j('GET', '/api/status', undefined, { 'x-stats-tray': '1' });
    assert.equal((await j('GET', '/api/system')).tray, true);
    assert.equal((await j('POST', '/api/autostart', { enabled: true })).autostart, true);
    assert.equal((await j('POST', '/api/autostart', { enabled: false })).autostart, false);
    const cross = await fetch(`${base}/api/shutdown`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
    assert.equal(cross.status, 403);
    assert.equal((await j('POST', '/api/shutdown', {})).stopping, true);
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(stopped, 1);
    await app.close();
  });
});

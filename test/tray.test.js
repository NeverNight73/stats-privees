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
  test('logo pixels: shield with lit bevel, dark plate, white line, red dot, soft shadow', () => {
    const S = 56; // 2 px per unit of the 28-unit artwork
    const px = renderIcon(S);
    const at = (ux, uy) => {
      const i = (Math.floor(uy * 2) * S + Math.floor(ux * 2)) * 4;
      return [...px.subarray(i, i + 4)];
    };
    const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    assert.equal(at(0.5, 0.5)[3], 0, 'outside the shield is transparent');
    assert.equal(at(27.5, 27.5)[3], 0);
    const plate = at(14, 20.5);
    assert.equal(plate[3], 255);
    assert.ok(plate[2] > plate[0] && plate[0] < 90 && plate[1] < 90, `navy plate, got ${plate}`);
    const line = at(12, 13.8);
    assert.ok(line.slice(0, 3).every((v) => v > 200), `white line, got ${line}`);
    const dot = at(19.4, 10.9);
    assert.ok(dot[0] > 180 && dot[1] < 110 && dot[3] === 255, `red dot, got ${dot}`);
    assert.ok(lum(at(4.9, 8)) > lum(at(14, 24.7)) + 30, 'bevel lit from the top left');
    const shadow = at(14, 25.8);
    assert.ok(shadow[3] > 20 && shadow[3] < 200, `soft shadow under the tip, alpha ${shadow[3]}`);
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

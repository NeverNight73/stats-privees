// Update check against GitHub releases (no network: a fake net).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isNewer, parseRelease, createUpdateChecker, REPO } from '../src/update.js';
import { VERSION } from '../public/lib/version.js';

const url = (f) => `https://github.com/${REPO}/releases/download/v9.0.0/${f}`;
const release = { tag_name: 'v9.0.0', html_url: `https://github.com/${REPO}/releases/tag/v9.0.0`, assets: [{ name: 'StatsPrivees.exe', browser_download_url: url('StatsPrivees.exe') }, { name: 'StatsPrivees.apk', browser_download_url: 'https://evil.example/x.apk' }] };

describe('updates', () => {
  it('ships the same version as package.json', () => {
    assert.equal(VERSION, JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
  });
  it('compares versions by number', () => {
    assert.ok(isNewer('1.10.0', '1.9.2'));
    assert.ok(!isNewer('1.3.0', '1.3.0'));
    assert.ok(!isNewer('1.2.9', '1.3.0'));
  });
  it('offers only a newer release, with links from this repository only', () => {
    const r = parseRelease(release, '1.3.0');
    assert.equal(r.exe, url('StatsPrivees.exe'));
    assert.equal(r.apk, null);
    assert.equal(parseRelease(release, '9.0.0'), null);
    assert.equal(parseRelease({ ...release, prerelease: true }, '1.3.0'), null);
    assert.equal(parseRelease({ message: 'Not Found' }, '1.3.0'), null);
  });
  it('asks at most every 6 h and survives an error', async () => {
    let calls = 0;
    const net = { text: async () => { calls++; if (calls === 1) throw new Error('hors ligne'); return { body: JSON.stringify(release) }; } };
    const c = createUpdateChecker({ net, current: '1.3.0', log: {} });
    assert.equal(await c.check(1e12), null);
    assert.equal(await c.check(1e12 + 1000), null);
    assert.equal((await c.check(1e12 + 7 * 3600000)).version, '9.0.0');
    assert.equal(calls, 2);
  });
});

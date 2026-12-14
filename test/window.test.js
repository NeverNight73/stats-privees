// PC app window: Statistique Réseaux opens in its own window (Edge/Chrome "app" mode, own profile),
// from start.bat --open (server.js) like from StatsPrivees.exe (launcher/StatsPrivees.cs).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { appWindowCommand } from '../server.js';

const env = { 'ProgramFiles(x86)': 'C:\\PF86', ProgramFiles: 'C:\\PF', LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' };

describe('app window', () => {
  test('Edge in app mode with its own profile per port, no tabs or address bar', () => {
    const edge = 'C:\\PF86\\Microsoft\\Edge\\Application\\msedge.exe';
    const [cmd, args] = appWindowCommand('http://127.0.0.1:4321', 4321, { env, exists: (p) => p === edge });
    assert.equal(cmd, edge);
    assert.ok(args.includes('--app=http://127.0.0.1:4321'));
    assert.ok(args.includes('--user-data-dir=C:\\Users\\x\\AppData\\Local\\StatsPrivees\\fenetre-4321'), 'separate from the usual browser');
    assert.ok(args.includes('--disable-background-mode'), 'closing the window really closes it');
  });

  test('Chrome when Edge is missing; nothing when neither is installed', () => {
    const chrome = 'C:\\PF\\Google\\Chrome\\Application\\chrome.exe';
    assert.equal(appWindowCommand('http://127.0.0.1:4398', 4398, { env, exists: (p) => p === chrome })[0], chrome);
    assert.equal(appWindowCommand('http://127.0.0.1:4321', 4321, { env, exists: () => false }), null, 'falls back to the default browser');
  });

  test('the launcher opens the same window (same profile folder and flags)', async () => {
    const cs = await readFile(new URL('../launcher/StatsPrivees.cs', import.meta.url), 'utf8');
    assert.match(cs, /Path\.Combine\(Bundle\.Home\(\), "fenetre-" \+ Tray\.Port\(\)\)/);
    assert.match(cs, /"LocalApplicationData|LocalApplicationData\), "StatsPrivees"\)/);
    assert.match(cs, /--app=\\"" \+ url \+ "\\" --user-data-dir=/);
    assert.match(cs, /--disable-background-mode/);
    assert.ok(!/OpenBrowser\(BaseUrl\(\) \+ "\/"\); }\);\s*open\.Font/.test(cs), '"Ouvrir Statistique Réseaux" uses the app window');
  });
});

// Home screen widgets of the Android app: every style drawn on the PC with the app's own code
// (android/src/…/widget), and the names the Java code, the resources and the page must share.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const APP = path.join(ROOT, 'android', 'src', 'fr', 'statsprivees', 'app');
const RES = path.join(ROOT, 'android', 'res');
const exe = process.platform === 'win32' ? '.exe' : '';
const tool = (name) => path.join(ROOT, 'tools', 'jdk17', 'bin', `${name}${exe}`);
const read = (...p) => readFile(path.join(...p), 'utf8');

test('every style, at every size, with no, one or many accounts: nothing cut, nothing over another text', { skip: !existsSync(tool('javac')) && 'no JDK in tools/' }, async () => {
  const out = await mkdtemp(path.join(tmpdir(), 'statsp-widgets-'));
  try {
    const drawing = path.join(APP, 'widget');
    const files = (await readdir(drawing)).map((f) => path.join(drawing, f));
    await run(tool('javac'), ['-encoding', 'UTF-8', '-Xlint:-options', '-d', out, ...files, path.join(ROOT, 'scripts', 'java', 'WidgetPreview.java')]);
    // Verdana: much wider letters than those of Android
    const { stdout } = await run(tool('java'), ['-Dface=Verdana', '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-cp', out, 'WidgetPreview', 'check'], { maxBuffer: 1e8 });
    assert.match(stdout.trim(), /^dessins=\d{4,} problèmes=0$/, stdout.slice(0, 2000));
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

describe('names shared by the widgets', () => {
  const strings = async (dir) => new Map([...(await read(RES, dir, 'strings.xml')).matchAll(/<string name="(\w+)">([^<]*)</g)].map((m) => [m[1], m[2]]));

  test('every text exists, in both languages, with the same places for the figures', async () => {
    const [fr, en] = [await strings('values'), await strings('values-en')];
    assert.deepEqual([...en.keys()], [...fr.keys()]);
    for (const [k, v] of fr) assert.equal(en.get(k).includes('{n}'), v.includes('{n}'), k);
    const used = new Set();
    for (const f of (await readdir(APP)).filter((n) => n.endsWith('.java') && n !== 'EngineHost.java')) {
      for (const m of (await read(APP, f)).matchAll(/\btext\((?:[^"()]*(?:\([^)]*\))?[^"()]*, )?(?:\w+ \? )?"(\w+)"(?: : "(\w+)")?\)/g)) for (const name of [m[1], m[2]]) if (name) used.add(name);
    }
    assert.ok(used.size > 35, [...used].join());
    for (const name of used) assert.ok(fr.has(name), name);
    // built from a letter or a number in WidgetConfig.java
    const families = [...(await read(APP, 'widget', 'Widget.java')).match(/FAMILIES = \{([^}]*)\}/)[1].matchAll(/"([A-Z]+)"/g)].map((m) => m[1]);
    assert.equal(families.join('').length, 15);
    families.forEach((letters, i) => {
      for (const name of [`widget_family_${i + 1}`, ...[...letters.toLowerCase()].map((l) => `widget_style_${l}`)]) assert.ok(fr.has(name) && fr.has(`${name}_about`), name);
    });
  });

  test('three widgets declared, each with its settings, its image and its receiver', async () => {
    const manifest = await read(ROOT, 'android', 'AndroidManifest.xml');
    for (const [receiver, info, kind] of [['StatsWidget', 'widget_info', 'list'], ['StatsWidgetSmall', 'widget_small_info', 'counter'], ['StatsWidgetTotal', 'widget_total_info', 'total']]) {
      assert.match(manifest, new RegExp(`android:name="\\.${receiver}"[\\s\\S]{0,400}@xml/${info}"`));
      const xml = await read(RES, 'xml', `${info}.xml`);
      assert.ok(xml.includes('android:configure="fr.statsprivees.app.WidgetConfig"'));
      assert.ok(xml.includes(`@drawable/preview_${kind}"`));
      for (const dir of ['drawable-xhdpi', 'drawable-en-xhdpi']) assert.ok(existsSync(path.join(RES, dir, `preview_${kind}.png`)));
    }
  });

  test('the page hands over every colour the drawings read', async () => {
    const wanted = [...(await read(APP, 'widget', 'Look.java')).matchAll(/colour\(vars, "([\w-]+)"/g)].map((m) => m[1]);
    const sent = (await read(ROOT, 'public', 'app.js')).match(/WIDGET_COLORS = \[([^\]]*)\]/)[1];
    assert.ok(wanted.length >= 9);
    for (const name of wanted) assert.ok(sent.includes(`'${name}'`), name);
  });
});

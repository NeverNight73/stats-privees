// npm run build:apk — builds apk/StatsPrivees.apk, the standalone Android app: the same web app
// and engine as on the PC run inside it (no PC needed). No Gradle: aapt2 (resources) + javac +
// d8 (code) + zipalign + apksigner, all from tools\ (Java 17 and the Android build-tools/platform).
//
// The version goes up by itself whenever anything inside changes (web app, engine, icon...);
// installing the new APK over the old one keeps the phone's data.
// The signing key is created once in android/signing/ and must be kept: Android only installs
// an update signed with the same key.
import { mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync, copyFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { phoneHtml, webFiles } from './phone-web.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PACKAGE = 'fr.statsprivees.app';
const MIN_SDK = 24; // Android 7
const TARGET_SDK = 34;

/** Paths of the build tools under tools\; throws a clear message when something is missing. */
export function findTools(root = ROOT) {
  const tools = path.join(root, 'tools');
  const sdk = path.join(tools, 'android-sdk');
  const bt = path.join(sdk, 'build-tools', '35.0.0');
  const exe = process.platform === 'win32' ? '.exe' : '';
  const t = {
    java: path.join(tools, 'jdk17', 'bin', `java${exe}`),
    javac: path.join(tools, 'jdk17', 'bin', `javac${exe}`),
    jar: path.join(tools, 'jdk17', 'bin', `jar${exe}`),
    keytool: path.join(tools, 'jdk17', 'bin', `keytool${exe}`),
    aapt2: path.join(bt, `aapt2${exe}`),
    zipalign: path.join(bt, `zipalign${exe}`),
    d8: path.join(bt, 'lib', 'd8.jar'),
    apksigner: path.join(bt, 'lib', 'apksigner.jar'),
    androidJar: path.join(sdk, 'platforms', 'android-35', 'android.jar'),
  };
  const missing = Object.entries(t).filter(([, p]) => !existsSync(p));
  if (missing.length) throw new Error(`Outils Android absents (${missing.map(([k]) => k).join(', ')}) : voir README, « App Android ».`);
  return t;
}

const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])) : []);

/**
 * Fingerprint of everything that ends up in the APK: a change means a new version. The whole
 * web app and engine are inside, so any change to Stats Privées gives a new APK version.
 */
export function sourceHash(root = ROOT) {
  const files = [
    path.join(root, 'android', 'AndroidManifest.xml'),
    ...walk(path.join(root, 'android', 'src')),
    ...walk(path.join(root, 'android', 'res')),
    ...webFiles(root).map(([src]) => src),
    path.join(root, 'scripts', 'icon.mjs'),
    path.join(root, 'scripts', 'build-apk.mjs'),
    path.join(root, 'scripts', 'phone-web.mjs'),
  ]
    .filter(existsSync)
    .sort();
  const h = createHash('sha256');
  for (const f of files) h.update(path.relative(root, f).replace(/\\/g, '/')).update('\0').update(readFileSync(f)).update('\0');
  return h.digest('hex');
}

/** Next version: same as last time if nothing changed, otherwise versionCode + 1. */
export function nextVersion(previous, hash) {
  if (previous && previous.sourceHash === hash && Number.isInteger(previous.versionCode)) return { ...previous, changed: false };
  const versionCode = (Number.isInteger(previous?.versionCode) ? previous.versionCode : 0) + 1;
  return { versionCode, versionName: `1.${versionCode}`, sourceHash: hash, changed: true };
}

const readJson = (f) => {
  try {
    return JSON.parse(readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};

/** Launcher icons from scripts/icon.mjs: legacy PNGs + an adaptive icon (Android 8+). */
async function writeIcons(resDir, root) {
  const { renderIcon, encodePng } = await import(pathToFileURL(path.join(root, 'scripts', 'icon.mjs')).href);
  const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
  for (const [name, d] of Object.entries(densities)) {
    const dir = path.join(resDir, `mipmap-${name}`);
    mkdirSync(dir, { recursive: true });
    const legacy = Math.round(48 * d);
    writeFileSync(path.join(dir, 'ic_launcher.png'), encodePng(legacy, renderIcon(legacy)));
    // Adaptive foreground: the logo at 66 dp centred on a 108 dp canvas (inside the safe zone).
    const canvas = Math.round(108 * d);
    const art = Math.round(66 * d);
    const logo = renderIcon(art);
    const fg = Buffer.alloc(canvas * canvas * 4);
    const off = Math.floor((canvas - art) / 2);
    for (let y = 0; y < art; y++) logo.copy(fg, ((y + off) * canvas + off) * 4, y * art * 4, (y + 1) * art * 4);
    writeFileSync(path.join(dir, 'ic_launcher_foreground.png'), encodePng(canvas, fg));
  }
  // Background: a full-square logo gives its own colour (read on both sides, away from the
  // middle); a logo with a transparent outline (the shield) sits on a light background.
  const probe = renderIcon(64);
  const at = (x, y) => [...probe.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4)];
  const sides = [at(8, 32), at(56, 32)];
  const color = sides.every((p) => p[3] >= 250)
    ? `#${[0, 1, 2].map((i) => Math.round((sides[0][i] + sides[1][i]) / 2).toString(16).padStart(2, '0')).join('')}`
    : '#e9eef6';
  mkdirSync(path.join(resDir, 'values'), { recursive: true });
  writeFileSync(path.join(resDir, 'values', 'colors.xml'), `<?xml version="1.0" encoding="utf-8"?>\n<resources><color name="ic_launcher_background">${color}</color></resources>\n`);
  mkdirSync(path.join(resDir, 'mipmap-anydpi-v26'), { recursive: true });
  writeFileSync(
    path.join(resDir, 'mipmap-anydpi-v26', 'ic_launcher.xml'),
    '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n  <background android:drawable="@color/ic_launcher_background" />\n  <foreground android:drawable="@mipmap/ic_launcher_foreground" />\n</adaptive-icon>\n',
  );
}

const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'pipe', windowsHide: true, maxBuffer: 64 * 1024 * 1024 }).toString();

/** Signing key, created once (random password kept next to it, never in the app or backups). */
function signingKey(t, root) {
  const dir = path.join(root, 'android', 'signing');
  const ks = path.join(dir, 'statsprivees.jks');
  const pw = path.join(dir, 'password.txt');
  if (!existsSync(ks)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(pw, randomBytes(18).toString('base64url'), 'utf8');
    run(t.keytool, ['-genkeypair', '-keystore', ks, '-storetype', 'PKCS12', '-alias', 'statsprivees', '-keyalg', 'RSA', '-keysize', '3072', '-validity', '10000', '-dname', 'CN=Stats Privees', '-storepass:file', pw, '-keypass:file', pw]);
  }
  // apksigner reads the keystore password on line 1 and the key password on line 2 of the
  // same file (PKCS12: both are the same).
  const secret = readFileSync(pw, 'utf8').split(/\r?\n/)[0];
  writeFileSync(pw, `${secret}\n${secret}\n`, 'utf8');
  return { ks, pw };
}

/**
 * Builds the APK. Returns { apk, versionCode, versionName, changed, size, sha256, builtAt }.
 * @param {{ root?: string, out?: string }} [opts]
 */
export async function buildApk({ root = ROOT, out = path.join(root, 'apk') } = {}) {
  const t = findTools(root);
  const build = path.join(root, 'build', 'android');
  rmSync(build, { recursive: true, force: true });
  const res = path.join(build, 'res');
  mkdirSync(res, { recursive: true });

  const versionFile = path.join(root, 'android', 'version.json');
  const version = nextVersion(readJson(versionFile), sourceHash(root));

  // The web app, the engine and the phone runtime, under assets/web/ (see scripts/phone-web.mjs).
  const assets = path.join(build, 'assets');
  for (const [src, dest] of webFiles(root)) {
    const to = path.join(assets, 'web', dest);
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(src, to);
  }
  writeFileSync(path.join(assets, 'web', 'phone.html'), phoneHtml(readFileSync(path.join(root, 'public', 'index.html'), 'utf8')));

  await writeIcons(res, root);
  const extra = path.join(root, 'android', 'res'); // the home screen widget
  for (const f of walk(extra)) {
    const to = path.join(res, path.relative(extra, f));
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(f, to);
  }
  run(t.aapt2, ['compile', '--dir', res, '-o', path.join(build, 'res.zip')]);
  const base = path.join(build, 'base.apk');
  run(t.aapt2, [
    'link',
    '-o',
    base,
    '-I',
    t.androidJar,
    '--manifest',
    path.join(root, 'android', 'AndroidManifest.xml'),
    '--min-sdk-version',
    String(MIN_SDK),
    '--target-sdk-version',
    String(TARGET_SDK),
    '--version-code',
    String(version.versionCode),
    '--version-name',
    version.versionName,
    path.join(build, 'res.zip'),
  ]);

  const classes = path.join(build, 'classes');
  mkdirSync(classes, { recursive: true });
  const sources = walk(path.join(root, 'android', 'src')).filter((f) => f.endsWith('.java'));
  run(t.javac, ['-encoding', 'UTF-8', '-source', '8', '-target', '8', '-Xlint:-options', '-bootclasspath', t.androidJar, '-d', classes, ...sources]);
  const dex = path.join(build, 'dex');
  mkdirSync(dex, { recursive: true });
  const classFiles = walk(classes).filter((f) => f.endsWith('.class'));
  run(t.java, ['-cp', t.d8, 'com.android.tools.r8.D8', '--release', '--min-api', String(MIN_SDK), '--lib', t.androidJar, '--output', dex, ...classFiles]);
  run(t.jar, ['--update', '--no-manifest', '--no-compress', '--file', base, '-C', dex, 'classes.dex']);
  // Web files: added with jar, not aapt2 -A, which on Windows names them "assets/web\x.js"
  // (Android would not find them). jar always writes "assets/web/x.js".
  run(t.jar, ['--update', '--no-manifest', '--file', base, '-C', build, 'assets']);

  const aligned = path.join(build, 'aligned.apk');
  run(t.zipalign, ['-p', '-f', '4', base, aligned]);
  const { ks, pw } = signingKey(t, root);
  mkdirSync(out, { recursive: true });
  const apk = path.join(out, 'StatsPrivees.apk');
  run(t.java, ['-jar', t.apksigner, 'sign', '--ks', ks, '--ks-key-alias', 'statsprivees', '--ks-pass', `file:${pw}`, '--key-pass', `file:${pw}`, '--v4-signing-enabled', 'false', '--out', apk, aligned]);
  run(t.java, ['-jar', t.apksigner, 'verify', apk]);

  const bytes = readFileSync(apk);
  const info = {
    versionCode: version.versionCode,
    versionName: version.versionName,
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    builtAt: new Date().toISOString(),
  };
  writeFileSync(path.join(out, 'version.json'), `${JSON.stringify(info, null, 2)}\n`);
  writeFileSync(versionFile, `${JSON.stringify({ versionCode: version.versionCode, versionName: version.versionName, sourceHash: version.sourceHash }, null, 2)}\n`);
  return { apk, changed: version.changed, ...info };
}

/** What the APK really contains (package, versions, SDK levels), read back with aapt2. */
export function readBadging(apk, root = ROOT) {
  const out = run(findTools(root).aapt2, ['dump', 'badging', apk]);
  const pkg = out.match(/package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/);
  return {
    package: pkg?.[1] ?? null,
    versionCode: pkg ? Number(pkg[2]) : null,
    versionName: pkg?.[3] ?? null,
    minSdk: Number(out.match(/minSdkVersion:'(\d+)'/)?.[1] ?? NaN),
    targetSdk: Number(out.match(/targetSdkVersion:'(\d+)'/)?.[1] ?? NaN),
    label: out.match(/application-label:'([^']*)'/)?.[1] ?? null,
    permissions: [...out.matchAll(/uses-permission: name='([^']+)'/g)].map((m) => m[1]),
    launchable: out.match(/launchable-activity: name='([^']+)'/)?.[1] ?? null,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const r = await buildApk();
    console.log(`OK : ${path.relative(ROOT, r.apk)} — version ${r.versionName} (${r.versionCode}), ${Math.round(r.size / 1024)} Ko${r.changed ? ' — nouvelle version' : ' — inchangée'}`);
  } catch (err) {
    const detail = err.stderr?.toString().trim();
    console.error(`Échec : ${err.message}${detail ? `\n${detail}` : ''}`);
    process.exit(1);
  }
}

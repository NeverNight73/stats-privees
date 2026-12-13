// npm run build:onefile — dist\StatsPrivees.exe : ONE file to send to people. Inside: the whole
// app (server.js, src/, public/), its own Node.js and the Android app, as a zip embedded in the
// launcher. On first launch the exe unpacks it to %LOCALAPPDATA%\StatsPrivees and keeps the data
// there (see Bundle in launcher/StatsPrivees.cs). Your own data is never put inside.
import { cpSync, copyFileSync, mkdirSync, rmSync, writeFileSync, existsSync, statSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildExe } from './build-exe.mjs';
import { APP_FILES } from './build-portable.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Prepares the embedded app: a folder with the app files, runtime\node.exe and apk\, zipped.
 * The id (start of the zip's SHA-256) names the unpack folder: a new build unpacks anew.
 */
export function stageOnefile({ root = ROOT, work = path.join(root, 'build', 'onefile'), node = process.execPath, nodeVersion = process.version } = {}) {
  if (!existsSync(node)) throw new Error(`Node.js introuvable : ${node}`);
  const stage = path.join(work, 'app');
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  for (const name of APP_FILES) cpSync(path.join(root, name), path.join(stage, name), { recursive: true });
  mkdirSync(path.join(stage, 'runtime'));
  copyFileSync(node, path.join(stage, 'runtime', 'node.exe'));
  writeFileSync(path.join(stage, 'runtime', 'A-PROPOS.txt'), `Node.js ${nodeVersion} — licence MIT — https://nodejs.org\r\n`);
  for (const f of ['StatsPrivees.apk', 'version.json']) {
    const src = path.join(root, 'apk', f);
    if (!existsSync(src)) continue;
    mkdirSync(path.join(stage, 'apk'), { recursive: true });
    copyFileSync(src, path.join(stage, 'apk', f));
  }
  const zip = path.join(work, 'app.zip');
  rmSync(zip, { force: true });
  // tar.exe ships with Windows 10/11; -a picks the zip format from the extension.
  execFileSync('tar', ['-a', '-c', '-f', zip, '-C', stage, ...readdirSync(stage)], { stdio: 'pipe', windowsHide: true });
  const id = createHash('sha256').update(readFileSync(zip)).digest('hex').slice(0, 16);
  const idFile = path.join(work, 'app.id');
  writeFileSync(idFile, id);
  return { zip, idFile, id, stage };
}

/** Builds dist\StatsPrivees.exe (launcher + embedded app). */
export function buildOnefile({ root = ROOT, out = path.join(root, 'dist', 'StatsPrivees.exe'), ...opts } = {}) {
  const s = stageOnefile({ root, ...opts });
  mkdirSync(path.dirname(out), { recursive: true });
  buildExe({
    out,
    resources: [
      [s.zip, 'StatsPrivees.app.zip'],
      [s.idFile, 'StatsPrivees.app.id'],
    ],
  });
  return { ...s, out, size: statSync(out).size };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.platform !== 'win32') throw new Error('Le .exe se construit sous Windows.');
    // The Android app inside is rebuilt first when its tools are here (same as build:portable).
    const { buildApk, findTools } = await import('./build-apk.mjs');
    let tools = true;
    try {
      findTools();
    } catch {
      tools = false;
    }
    if (tools) console.log(`App Android : version ${(await buildApk()).versionName}`);
    const r = buildOnefile();
    console.log(`OK : ${path.relative(ROOT, r.out)} — ${(r.size / 1048576).toFixed(1)} Mo, un seul fichier à envoyer (version ${r.id})`);
  } catch (err) {
    console.error(`Échec : ${err.message}`);
    process.exit(1);
  }
}

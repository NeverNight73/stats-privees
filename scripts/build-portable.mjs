// npm run build:portable — dist\StatsPrivees\ : the app with its own Node.js, nothing to install.
// Copy the folder (or the .zip) to a USB stick or another PC and double-click StatsPrivees.exe.
// Your data is never packed: the portable copy starts empty (bring a backup if you want it).
import { cpSync, copyFileSync, mkdirSync, rmSync, writeFileSync, existsSync, statSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildExe } from './build-exe.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** What the app needs to run. Never data/, tests, scripts or the launcher sources. */
export const APP_FILES = ['server.js', 'package.json', 'src', 'public'];
const PACKED = ['StatsPrivees.exe', 'LISEZ-MOI.txt', 'runtime', ...APP_FILES, 'apk'];

function readme(nodeVersion) {
  const { version } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const lines = [
    `Statistique Réseaux ${version} — version portable`,
    '',
    'Lancer : double-clic sur StatsPrivees.exe.',
    'Une icône apparaît près de l’horloge et le tableau de bord s’ouvre dans le navigateur.',
    'Rien à installer : Node.js est inclus (dossier runtime).',
    '',
    'Tes données sont dans le dossier « data », créé au premier lancement à côté de StatsPrivees.exe.',
    'Pour retrouver tes comptes d’un autre PC : Réglages › Sauvegarde › Télécharger une sauvegarde,',
    'puis ici Réglages › Sauvegarde › Importer la sauvegarde.',
    '',
    'Clic droit sur l’icône : Ouvrir, Tout actualiser, Alertes, Démarrer avec Windows, Quitter.',
    'Avant de déplacer ou supprimer ce dossier : Quitter, et décocher « Démarrer avec Windows » si coché.',
    '',
    'Windows peut afficher « Windows a protégé votre ordinateur » (application non signée) :',
    '« Informations complémentaires » puis « Exécuter quand même ».',
    '',
    `Inclus : Node.js ${nodeVersion} (licence MIT, https://nodejs.org).`,
  ];
  return '﻿' + lines.join('\r\n') + '\r\n'; // BOM + CRLF: opens cleanly in Notepad
}

/**
 * Builds <outDir>/StatsPrivees and, when zip is on, <outDir>/StatsPrivees-portable.zip.
 * A data/ folder already inside (portable copy in use) is left untouched and never zipped.
 */
export function buildPortable({ outDir = path.join(ROOT, 'dist'), node = process.execPath, nodeVersion = process.version, exe = true, zip = true } = {}) {
  if (!existsSync(node)) throw new Error(`Node.js introuvable : ${node}`);
  const dir = path.join(outDir, 'StatsPrivees');
  mkdirSync(dir, { recursive: true });
  for (const name of PACKED) rmSync(path.join(dir, name), { recursive: true, force: true });

  for (const name of APP_FILES) cpSync(path.join(ROOT, name), path.join(dir, name), { recursive: true });
  // The Android app, when built (npm run build:apk): phones download it from this PC.
  for (const f of ['StatsPrivees.apk', 'version.json']) {
    const src = path.join(ROOT, 'apk', f);
    if (!existsSync(src)) continue;
    mkdirSync(path.join(dir, 'apk'), { recursive: true });
    copyFileSync(src, path.join(dir, 'apk', f));
  }
  mkdirSync(path.join(dir, 'runtime'));
  copyFileSync(node, path.join(dir, 'runtime', 'node.exe'));
  writeFileSync(path.join(dir, 'LISEZ-MOI.txt'), readme(nodeVersion), 'utf8');
  if (exe) buildExe({ out: path.join(dir, 'StatsPrivees.exe') });

  let zipPath = null;
  if (zip) {
    zipPath = path.join(outDir, 'StatsPrivees-portable.zip');
    rmSync(zipPath, { force: true });
    // tar.exe ships with Windows 10/11; -a picks the format from the .zip extension.
    const entries = PACKED.filter((name) => existsSync(path.join(dir, name))).map((name) => `StatsPrivees/${name}`);
    execFileSync('tar', ['-a', '-c', '-f', zipPath, '-C', outDir, ...entries], { stdio: 'inherit', windowsHide: true });
  }
  return { dir, zip: zipPath };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.platform !== 'win32') throw new Error('La version portable se construit sous Windows.');
    // Rebuild the Android app first when its tools are here (version changes only if it changed).
    const { buildApk, findTools } = await import('./build-apk.mjs');
    let tools = false;
    try {
      findTools();
      tools = true;
    } catch {
      console.log('App Android : outils absents, l’APK existant (s’il y en a un) est repris tel quel.');
    }
    if (tools) {
      const a = await buildApk();
      console.log(`App Android : version ${a.versionName}${a.changed ? ' (nouvelle)' : ''}`);
    }
    const { dir, zip } = buildPortable();
    const mb = (p) => `${(statSync(p).size / 1048576).toFixed(1)} Mo`;
    console.log(`OK : ${path.relative(ROOT, dir)}\\ (Node.js ${process.version} inclus)`);
    console.log(`     ${path.relative(ROOT, zip)} (${mb(zip)})`);
  } catch (err) {
    console.error(`Échec : ${err.message}`);
    if (/EBUSY|EPERM/.test(err.message)) console.error('La version portable est peut-être ouverte : clic droit sur son icône › Quitter, puis relance.');
    process.exit(1);
  }
}

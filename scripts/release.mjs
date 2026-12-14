// npm run release — publishes dist/StatsPrivees.exe and apk/StatsPrivees.apk as the GitHub
// release of the current version: the apps of the users then offer this update.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../public/lib/version.js';
import { REPO } from '../src/update.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = [path.join(ROOT, 'dist', 'StatsPrivees.exe'), path.join(ROOT, 'apk', 'StatsPrivees.apk')];
const missing = files.filter((f) => !existsSync(f));
if (missing.length) throw new Error(`Fichiers à construire d'abord (npm run build:onefile) : ${missing.join(', ')}`);
const local = path.join(ROOT, 'tools', 'gh', 'bin', 'gh.exe');
const gh = existsSync(local) ? local : 'gh';
execFileSync(gh, ['release', 'create', `v${VERSION}`, ...files, '--repo', REPO, '--target', 'main', '--title', `Statistique Réseaux ${VERSION}`, '--notes', 'Windows : StatsPrivees.exe. Android : StatsPrivees.apk. Les données déjà enregistrées sont conservées.'], { stdio: 'inherit' });

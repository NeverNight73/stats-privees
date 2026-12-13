// npm run build:exe — compiles launcher/StatsPrivees.cs into StatsPrivees.exe with the C# compiler
// that ships with Windows (.NET Framework 4). Nothing to download or install.
import { writeFileSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeIco } from './icon.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function findCsc() {
  const win = process.env.WINDIR || 'C:\\Windows';
  for (const fw of ['Framework64', 'Framework']) {
    const p = path.join(win, 'Microsoft.NET', fw, 'v4.0.30319', 'csc.exe');
    if (existsSync(p)) return p;
  }
  return null;
}

/**
 * @param {{ out?: string, resources?: [file: string, name: string][] }} [o]
 *   resources: files embedded in the exe (the one-file version embeds the whole app as a zip)
 */
export function buildExe({ out = path.join(ROOT, 'StatsPrivees.exe'), resources = [] } = {}) {
  if (process.platform !== 'win32') throw new Error('Le lanceur .exe ne se compile que sous Windows.');
  const csc = findCsc();
  if (!csc) throw new Error('Compilateur C# de Windows introuvable (.NET Framework 4).');
  const ico = path.join(ROOT, 'launcher', 'app.ico');
  writeFileSync(ico, makeIco());
  execFileSync(
    csc,
    [
      '/nologo',
      '/target:winexe',
      '/optimize+',
      '/codepage:65001',
      `/out:${out}`,
      `/win32icon:${ico}`,
      '/r:System.Windows.Forms.dll',
      '/r:System.Drawing.dll',
      '/r:System.Web.Extensions.dll',
      '/r:System.Management.dll', // find the app window (AppWindow.Focus)
      '/r:System.IO.Compression.dll', // one-file version: unpack the embedded app
      '/r:System.IO.Compression.FileSystem.dll',
      ...resources.map(([file, name]) => `/resource:${file},${name}`),
      path.join(ROOT, 'launcher', 'StatsPrivees.cs'),
    ],
    { stdio: 'inherit', windowsHide: true },
  );
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const out = buildExe();
    console.log(`OK : ${path.relative(ROOT, out)} (${Math.round(statSync(out).size / 1024)} Ko)`);
  } catch (err) {
    console.error(`Échec : ${err.message}`);
    process.exit(1);
  }
}

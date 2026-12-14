// Automatic backup into a folder the user chose (for instance one that syncs to the phone).
// Two files only: the last backup and the one before it. Nothing else is ever touched.
import { readFile, writeFile, rename, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { UserError } from './util.js';

export const BACKUP_NAME = 'stats-privees-auto.json';
export const PREVIOUS_NAME = 'stats-privees-auto-precedente.json';
export const BACKUP_MODES = ['off', 'daily', 'weekly'];
const PERIOD = { daily: 24 * 3600000, weekly: 7 * 24 * 3600000 };
const SLACK = 2 * 3600000; // checked hourly: do not slip to the next day

const exists = (p) => stat(p).catch(() => null);

/** A folder of this computer: where the backup is written on the PC. */
export function folderTarget(dataDir, { env = process.env } = {}) {
  return {
    kind: 'folder',
    suggestions() {
      const roots = [env.OneDrive, env.USERPROFILE && path.join(env.USERPROFILE, 'Documents')].filter(Boolean);
      return roots.map((root) => path.join(root, 'Statistique Réseaux sauvegardes'));
    },
    /** Check a typed path; creates at most the last folder. Returns the clean path. */
    async prepare(value) {
      const typed = String(value ?? '').trim().replace(/^"|"$/g, '');
      if (!typed) return '';
      if (!path.isAbsolute(typed) || /^[\\/]{2}/.test(typed)) throw new UserError('Indique un dossier complet de cet ordinateur, par exemple C:\\Users\\moi\\Documents\\Sauvegardes.');
      const dir = path.resolve(typed);
      const inside = path.relative(path.resolve(dataDir), dir);
      if (!inside || (!inside.startsWith('..') && !path.isAbsolute(inside))) throw new UserError('Choisis un dossier en dehors du dossier « data » de l’app.');
      const found = await exists(dir);
      if (found && !found.isDirectory()) throw new UserError('Ce chemin est un fichier, pas un dossier.');
      if (!found) {
        if (!(await exists(path.dirname(dir)))) throw new UserError('Ce dossier n’existe pas.');
        await mkdir(dir);
      }
      return dir;
    },
    folder: (config) => config.dir,
    async write(text, config) {
      if (!config.dir || !(await exists(config.dir))) throw new Error('Le dossier de sauvegarde est introuvable.');
      const current = path.join(config.dir, BACKUP_NAME);
      const previous = path.join(config.dir, PREVIOUS_NAME);
      const tmp = `${current}.tmp`;
      await writeFile(tmp, text, 'utf8'); // if this fails, the two good files have not moved
      const had = await exists(current);
      if (had) await rename(current, previous);
      try {
        await rename(tmp, current);
      } catch (err) {
        if (had) await rename(previous, current).catch(() => {});
        throw err;
      }
    },
  };
}

export async function createBackup({ dataDir, store, target, log = console, now = () => Date.now() }) {
  const file = path.join(dataDir, 'backup.json');
  let config = { mode: 'off', dir: '', at: null, count: 0, error: null };
  try {
    const saved = JSON.parse(await readFile(file, 'utf8'));
    if (BACKUP_MODES.includes(saved.mode)) config.mode = saved.mode;
    if (typeof saved.dir === 'string') config.dir = saved.dir;
    if (Number.isFinite(saved.at)) config.at = saved.at;
    if (Number.isFinite(saved.count)) config.count = saved.count;
    if (typeof saved.error === 'string') config.error = saved.error;
  } catch {
    /* no settings yet */
  }
  const persist = () => writeFile(file, JSON.stringify(config), 'utf8').catch((err) => log.warn?.(err));

  const status = async () => ({
    kind: target.kind,
    mode: config.mode,
    folder: (await target.folder(config)) || '',
    at: config.at,
    error: config.error,
    suggestions: target.suggestions?.() ?? [],
  });

  async function update(patch) {
    if (patch.mode !== undefined) {
      if (!BACKUP_MODES.includes(patch.mode)) throw new UserError('Fréquence inconnue.');
      config.mode = patch.mode;
    }
    // another folder picked on the phone: the next copy is due now
    if (patch.reset) config = { ...config, at: null, count: 0, error: null };
    if (patch.dir !== undefined && target.prepare) {
      const dir = await target.prepare(patch.dir);
      if (dir !== config.dir) config = { ...config, dir, at: null, count: 0, error: null };
    }
    await persist();
  }

  let running = null;
  /** Write a backup when one is due; `force` = the "now" button, which also accepts a shrunk list. */
  async function write(force) {
    if (!force) {
      if (config.mode === 'off') return false;
      if (config.at && now() - config.at < PERIOD[config.mode] - SLACK) return false;
    }
    const data = store.exportData();
    const count = data.accounts?.length ?? 0;
    try {
      if (!(await target.folder(config))) throw new Error('Choisis d’abord un dossier.');
      if (!count) throw new Error('Aucun compte à sauvegarder.');
      // Half the accounts gone since last time may be an accident: keep the good copies.
      if (!force && count < config.count / 2) throw new Error(`Le nombre de comptes a fortement baissé (${config.count} → ${count}) : sauvegarde en pause. « Sauvegarder maintenant » la reprend.`);
      await target.write(JSON.stringify(data), config);
      config = { ...config, at: now(), count, error: null };
    } catch (err) {
      config.error = err.message;
    }
    await persist();
    return !config.error;
  }
  /** One write at a time. */
  function run({ force = false } = {}) {
    // the button must not get the result of a background copy that did not force
    if (force && running) return running.then(() => run({ force }));
    running ??= write(force).finally(() => (running = null));
    return running;
  }

  return { status, update, run };
}

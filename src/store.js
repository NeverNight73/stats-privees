// Local JSON database (data/db.json). Single process, atomic writes.
import { readFile, writeFile, rename, mkdir, copyFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { compareTitles, rateBefore, MAX_CHANGES } from '../public/lib/changes.js';

export const DEFAULT_SETTINGS = { autoRefreshHours: 6, tiktokDetailed: true, keepDays: 0, recapHour: 20, checkUpdates: true };
/** Hour of the evening recap; 0 = no recap. */
export const RECAP_HOURS = [0, 18, 19, 20, 21, 22];
export const MAX_IDEAS = 300;
export const IDEA_MAX_LEN = 500;
/** How long readings are kept, in days; 0 = forever. */
export const KEEP_DAYS = [0, 7, 30, 365];
export const STAT_KEYS = ['views', 'likes', 'comments', 'shares', 'saves'];
const SNAPSHOT_FIELDS = ['followers', 'views', 'likes', 'videos', 'following'];
const MAX_SNAPSHOTS = 20000;
const MAX_VIDEO_HISTORY = 240;
const MAX_VIDEOS = 300;
const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** Fastest automatic refresh: 30 seconds. */
export const MIN_REFRESH_HOURS = 30 / 3600;
/** An unchanged automatic reading within this delay is not stored again. */
const DEDUPE_MS = 15 * MIN;

/**
 * Keep history light when readings come every 30 s:
 * every point for 6 h, then the last point of each 10 min up to 7 days, then one per hour.
 * Manual readings are always kept.
 */
export function thinSnapshots(list, now = Date.now()) {
  const out = [];
  let lastKey = null;
  for (const s of list) {
    const t = Date.parse(s.t);
    const age = now - t;
    const size = age < 6 * HOUR ? 0 : age < 7 * DAY ? 10 * MIN : HOUR;
    const key = size && s.source !== 'manual' ? `${size}:${Math.floor(t / size)}` : null;
    if (key !== null && key === lastKey) out[out.length - 1] = s;
    else out.push(s);
    lastKey = key;
  }
  return out;
}

const SAME_FIELDS = ['followers', 'views', 'likes', 'videos', 'following'];
const sameValues = (a, b) => SAME_FIELDS.every((f) => a[f] === b[f]) && a.followersApprox === b.followersApprox;

const MEDIA_RE = /^[\w-]{1,140}\.img$/;
const byTime = (a, b) => Date.parse(a.t) - Date.parse(b.t);
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : null);
const isoOrNull = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Math.round(Number(v)));

function emptyDb() {
  return {
    version: 1,
    accounts: [],
    snapshots: {},
    videos: {},
    watch: [],
    alerts: [],
    ideas: [],
    settings: sanitizeSettings(DEFAULT_SETTINGS),
    meta: { lastAutoRun: null, alertSeq: 0 },
    health: normalizeHealth(null),
  };
}

const MAX_ALERTS = 300;
const MAX_WATCH = 50;
const MAX_WATCH_POINTS = 3000;

const statsOf = (o) => Object.fromEntries(STAT_KEYS.map((k) => [k, num(o?.[k])]));

/** Title/thumbnail changes: oldest first, capped. Absent in old backups = none. */
function normalizeChanges(list) {
  const out = [];
  for (const c of Array.isArray(list) ? list : []) {
    const t = isoOrNull(c?.t);
    if (!t || (c.kind !== 'title' && c.kind !== 'thumb')) continue;
    const value = (x) => (c.kind === 'title' ? str(x, 300) : typeof x === 'string' && MEDIA_RE.test(x) ? x : null);
    out.push({ t, kind: c.kind, from: value(c.from), to: value(c.to), views: num(c.views), before: num(c.before) });
  }
  return out.sort(byTime).slice(-MAX_CHANGES);
}

/** What the daily thumbnail comparison needs to remember (see src/tracker.js). */
function thumbState(v) {
  const out = {};
  if (typeof v.thumbHash === 'string' && /^[0-9a-f]{64}$/.test(v.thumbHash)) out.thumbHash = v.thumbHash;
  if (isoOrNull(v.thumbAt)) out.thumbAt = isoOrNull(v.thumbAt);
  if (['y', 'd', 'e'].includes(v.thumbSrc)) out.thumbSrc = v.thumbSrc;
  return out;
}

/**
 * Apply the title and thumbnail just read to a video, noting what changed.
 * Call before the new reading joins the history.
 * raw = { title?, thumb?, thumbHash?, thumbAt?, thumbSrc?, thumbChange?: {from, to}, stats? }
 */
function applyMedia(item, raw, t) {
  const views = num(raw.stats?.views) ?? item.stats?.views ?? null;
  const note = (kind, from, to) => {
    const change = { t, kind, from, to, views, before: rateBefore(item.history, t) };
    item.changes = normalizeChanges([...(item.changes ?? []), change]);
  };
  const { title, changed } = compareTitles(item.title, raw.title);
  if (changed) note('title', item.title, title);
  item.title = title;
  if (raw.thumbChange) note('thumb', raw.thumbChange.from, raw.thumbChange.to);
  item.thumb = raw.thumb ?? item.thumb ?? null;
  Object.assign(item, thumbState(raw));
  item.changes ??= [];
}

function normalizeWatch(w) {
  if (!w || typeof w.id !== 'string' || !/^(youtube|tiktok)-[\w-]{5,40}$/.test(w.id)) return null;
  if (w.platform !== 'youtube' && w.platform !== 'tiktok') return null;
  if (!w.ref || typeof w.ref.videoId !== 'string') return null;
  const err = w.lastError && typeof w.lastError.message === 'string' ? { message: w.lastError.message.slice(0, 500), at: isoOrNull(w.lastError.at) ?? new Date(0).toISOString() } : null;
  return {
    id: w.id,
    platform: w.platform,
    ref: { platform: w.platform, videoId: w.ref.videoId, user: str(w.ref.user, 60), short: Boolean(w.ref.short) },
    url: str(w.url, 500) ?? '',
    title: str(w.title, 300) ?? '',
    author: str(w.author, 200) ?? '',
    accountKey: str(w.accountKey, 80),
    published: isoOrNull(w.published),
    duration: num(w.duration),
    isShort: Boolean(w.isShort),
    thumb: typeof w.thumb === 'string' && MEDIA_RE.test(w.thumb) ? w.thumb : null,
    addedAt: isoOrNull(w.addedAt) ?? new Date().toISOString(),
    lastRefresh: isoOrNull(w.lastRefresh),
    lastError: err,
    commentsApprox: Boolean(w.commentsApprox),
    stats: statsOf(w.stats),
    history: (Array.isArray(w.history) ? w.history : [])
      .filter((h) => h && !Number.isNaN(Date.parse(h.t)))
      .map((h) => ({ t: new Date(h.t).toISOString(), ...statsOf(h) }))
      .sort(byTime),
    changes: normalizeChanges(w.changes),
    ...thumbState(w),
  };
}
const ALERT_TYPE_LIST = ['milestone', 'viral', 'drop', 'reader', 'record', 'recap', 'idea', 'update'];

/** Video ideas: text, planned day (YYYY-MM-DD or null), done. */
function normalizeIdeas(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const i of list) {
    const text = typeof i?.text === 'string' ? i.text.trim().slice(0, IDEA_MAX_LEN) : '';
    if (!text || typeof i.id !== 'string' || !/^[\w-]{1,40}$/.test(i.id) || seen.has(i.id)) continue;
    seen.add(i.id);
    const date = typeof i.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(i.date) && !Number.isNaN(Date.parse(i.date)) ? i.date : null;
    out.push({ id: i.id, text, date, done: i.done === true });
  }
  return out.slice(0, MAX_IDEAS);
}

// ---------- reader health (see src/health.js) ----------
const READER_STATUSES = ['unknown', 'ok', 'reader', 'blocked', 'offline', 'site'];
const blankReader = () => ({ status: 'unknown', failStreak: 0, lastOkAt: null, lastFailAt: null, brokenSince: null, message: null, checkedAt: null, checkOk: null });
export function normalizeHealth(raw) {
  const out = { lastCheckAt: isoOrNull(raw?.lastCheckAt) };
  for (const p of ['youtube', 'tiktok']) {
    const h = raw?.[p] ?? {};
    out[p] = {
      ...blankReader(),
      status: READER_STATUSES.includes(h.status) ? h.status : 'unknown',
      failStreak: Number.isInteger(h.failStreak) && h.failStreak > 0 ? Math.min(h.failStreak, 1000) : 0,
      lastOkAt: isoOrNull(h.lastOkAt),
      lastFailAt: isoOrNull(h.lastFailAt),
      brokenSince: isoOrNull(h.brokenSince),
      message: str(h.message, 300),
      checkedAt: isoOrNull(h.checkedAt),
      checkOk: typeof h.checkOk === 'boolean' ? h.checkOk : null,
    };
  }
  return out;
}

function normalizeAlert(a) {
  if (!a || typeof a.key !== 'string' || !ALERT_TYPE_LIST.includes(a.type) || !Number.isInteger(a.id)) return null;
  return {
    id: a.id,
    key: a.key.slice(0, 200),
    type: a.type,
    accountId: typeof a.accountId === 'string' ? a.accountId : null,
    videoId: typeof a.videoId === 'string' ? a.videoId : null,
    title: String(a.title ?? '').slice(0, 200),
    body: String(a.body ?? '').slice(0, 500),
    at: isoOrNull(a.at) ?? new Date(0).toISOString(),
    read: Boolean(a.read),
  };
}

export function sanitizeSettings(s = {}) {
  let h = Number(s.autoRefreshHours);
  if (!Number.isFinite(h) || h < 0) h = DEFAULT_SETTINGS.autoRefreshHours;
  if (h > 0 && h < MIN_REFRESH_HOURS) h = MIN_REFRESH_HOURS;
  const al = s.alerts && typeof s.alerts === 'object' ? s.alerts : {};
  return {
    autoRefreshHours: Math.min(h, 168),
    tiktokDetailed: s.tiktokDetailed !== false,
    checkUpdates: s.checkUpdates !== false,
    alerts: { milestone: al.milestone !== false, viral: al.viral !== false, drop: al.drop !== false, record: al.record !== false },
    recapHour: RECAP_HOURS.includes(Number(s.recapHour)) ? Number(s.recapHour) : DEFAULT_SETTINGS.recapHour,
    keepDays: KEEP_DAYS.includes(Number(s.keepDays)) ? Number(s.keepDays) : 0,
  };
}

/**
 * Deletes readings older than settings.keepDays (accounts, videos, followed videos).
 * The latest reading of each is always kept, so nothing turns empty. Notes, alerts and
 * accounts are not readings: they stay.
 */
export function pruneHistory(db, now = Date.now()) {
  const days = db.settings.keepDays;
  if (!days) return;
  const trim = (list) => {
    if (!list?.length) return list;
    // Counted back from the latest reading, not only from the PC clock: a date jumping
    // ahead does not wipe a history that has no new reading.
    const limit = Math.min(now, Date.parse(list[list.length - 1].t)) - days * 24 * 3600000;
    // Figures typed by hand are the user's own: never deleted.
    const kept = list.filter((p) => p.source === 'manual' || Date.parse(p.t) >= limit);
    if (kept.length === list.length) return list;
    return kept.length ? kept : [list[list.length - 1]];
  };
  for (const id of Object.keys(db.snapshots)) db.snapshots[id] = trim(db.snapshots[id]);
  for (const videos of Object.values(db.videos)) for (const v of videos) v.history = trim(v.history);
  for (const w of db.watch) w.history = trim(w.history);
}

export function normalizeSnapshot(s) {
  if (!s || Number.isNaN(Date.parse(s.t))) return null;
  const out = { t: new Date(s.t).toISOString() };
  for (const f of SNAPSHOT_FIELDS) out[f] = num(s[f]);
  out.followersApprox = Boolean(s.followersApprox);
  out.source = s.source === 'manual' ? 'manual' : 'auto';
  return out;
}

function normalizeVideo(v) {
  if (!v || typeof v.id !== 'string' || !v.id) return null;
  const stats = {};
  for (const k of STAT_KEYS) stats[k] = num(v.stats?.[k]);
  const history = (Array.isArray(v.history) ? v.history : [])
    .filter((h) => h && !Number.isNaN(Date.parse(h.t)))
    .map((h) => {
      const p = { t: new Date(h.t).toISOString() };
      for (const k of STAT_KEYS) p[k] = num(h[k]);
      return p;
    })
    .sort(byTime);
  return {
    id: v.id,
    title: String(v.title ?? ''),
    url: String(v.url ?? ''),
    isShort: Boolean(v.isShort),
    published: v.published && !Number.isNaN(Date.parse(v.published)) ? v.published : null,
    duration: num(v.duration),
    thumb: typeof v.thumb === 'string' && MEDIA_RE.test(v.thumb) ? v.thumb : null,
    stats,
    history,
    updatedAt: isoOrNull(v.updatedAt),
    changes: normalizeChanges(v.changes),
    ...thumbState(v),
  };
}

export const MAX_NOTES = 200;
export const NOTE_MAX_LEN = 140;
/** Notes pinned on the curves ("collab avec X", "vidéo sponsorisée"): oldest first, capped. */
function normalizeNotes(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const n of list) {
    const t = isoOrNull(n?.t);
    const text = typeof n?.text === 'string' ? n.text.trim().slice(0, NOTE_MAX_LEN) : '';
    if (!t || !text || typeof n.id !== 'string' || !/^[\w-]{1,40}$/.test(n.id) || seen.has(n.id)) continue;
    seen.add(n.id);
    out.push({ id: n.id, t, text });
  }
  return out.sort(byTime).slice(-MAX_NOTES);
}

/** Twitch: live or not at the last reading; null = unknown. */
function normalizeLive(l) {
  const at = isoOrNull(l?.at);
  if (!at || typeof l.online !== 'boolean') return null;
  if (!l.online) return { online: false, at };
  return { online: true, at, since: isoOrNull(l.since), viewers: num(l.viewers), title: str(l.title, 300), category: str(l.category, 300) };
}

/** Keep only known fields with the right types (protects the UI from odd/old backup files). */
function normalizeAccount(a) {
  if (!a || typeof a.id !== 'string' || !/^[\w-]{3,140}$/.test(a.id)) return null;
  if (!['youtube', 'tiktok', 'twitch'].includes(a.platform)) return null;
  if (!a.ref || typeof a.ref.kind !== 'string' || typeof a.ref.value !== 'string' || !a.ref.value) return null;
  const meta = a.meta && typeof a.meta === 'object' ? a.meta : {};
  return {
    id: a.id,
    platform: a.platform,
    key: String(a.key ?? a.ref.value),
    ref: { kind: a.ref.kind, value: a.ref.value },
    name: str(a.name, 300) || a.ref.value,
    handle: str(a.handle, 200),
    url: str(a.url, 500) ?? '',
    avatar: typeof a.avatar === 'string' && MEDIA_RE.test(a.avatar) ? a.avatar : null,
    meta: {
      country: str(meta.country, 100),
      joined: str(meta.joined, 40),
      description: str(meta.description, 5000) ?? '',
      verified: Boolean(meta.verified),
      privateAccount: Boolean(meta.privateAccount),
    },
    addedAt: isoOrNull(a.addedAt) ?? new Date().toISOString(),
    lastRefresh: isoOrNull(a.lastRefresh),
    lastError:
      a.lastError && typeof a.lastError.message === 'string'
        ? { message: a.lastError.message.slice(0, 500), at: isoOrNull(a.lastError.at) ?? new Date(0).toISOString() }
        : null,
    lastWarning: str(a.lastWarning, 500),
    lastVideoRefresh: isoOrNull(a.lastVideoRefresh),
    group: a.group === 'mine' || a.group === 'rival' ? a.group : null,
    goal:
      a.goal && Number.isFinite(Number(a.goal.target)) && Number(a.goal.target) > 0
        ? {
            metric: 'followers',
            target: Math.round(Number(a.goal.target)),
            start: Math.max(0, Math.round(Number(a.goal.start) || 0)),
            setAt: isoOrNull(a.goal.setAt) ?? new Date().toISOString(),
            reachedAt: isoOrNull(a.goal.reachedAt),
          }
        : null,
    notes: normalizeNotes(a.notes),
    ...(a.platform === 'twitch' ? { live: normalizeLive(a.live), avatarAt: isoOrNull(a.avatarAt) } : {}),
  };
}

/** Validate/clean any object into a well-formed database (used on load and import). */
export function normalizeDb(raw) {
  const db = emptyDb();
  if (!raw || typeof raw !== 'object') return db;
  const seen = new Set();
  for (const rawAccount of Array.isArray(raw.accounts) ? raw.accounts : []) {
    const a = normalizeAccount(rawAccount);
    if (!a || seen.has(a.id)) continue;
    seen.add(a.id);
    db.accounts.push(a);
    db.snapshots[a.id] = (Array.isArray(raw.snapshots?.[a.id]) ? raw.snapshots[a.id] : [])
      .map(normalizeSnapshot)
      .filter(Boolean)
      .sort(byTime);
    db.videos[a.id] = (Array.isArray(raw.videos?.[a.id]) ? raw.videos[a.id] : []).map(normalizeVideo).filter(Boolean);
  }
  db.settings = sanitizeSettings({ ...DEFAULT_SETTINGS, ...(raw.settings ?? {}) });
  db.alerts = (Array.isArray(raw.alerts) ? raw.alerts : []).map(normalizeAlert).filter(Boolean).slice(-MAX_ALERTS);
  db.ideas = normalizeIdeas(raw.ideas);
  const watchIds = new Set();
  db.watch = (Array.isArray(raw.watch) ? raw.watch : [])
    .map(normalizeWatch)
    .filter((w) => w && !watchIds.has(w.id) && watchIds.add(w.id))
    .slice(0, MAX_WATCH);
  const maxId = db.alerts.reduce((m, a) => Math.max(m, a.id), 0);
  db.meta = { lastAutoRun: raw.meta?.lastAutoRun ?? null, alertSeq: Math.max(maxId, Number.isInteger(raw.meta?.alertSeq) ? raw.meta.alertSeq : 0) };
  db.health = normalizeHealth(raw.health);
  return db;
}

async function writeAtomic(file, data) {
  const tmp = `${file}.tmp`;
  await writeFile(tmp, data, 'utf8');
  // Windows: rename can fail briefly if an antivirus/indexer holds the file.
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(tmp, file);
      return;
    } catch (err) {
      if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) {
        await unlink(tmp).catch(() => {});
        throw err;
      }
      await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
    }
  }
}

/**
 * Text of db.json, or null when there is none yet. A read error (antivirus or indexer holding
 * the file) is retried, then thrown: starting empty would overwrite the user's data.
 */
async function readDbText(file, read, retryMs) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read(file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      if (attempt >= 5) throw new Error(`Base de données illisible (${err.code ?? err.message}) : ${file}. Rien n’a été modifié.`, { cause: err });
      await new Promise((r) => setTimeout(r, retryMs * (attempt + 1)));
    }
  }
}

export async function openStore(dir, { read = readFile, copy = copyFile, retryMs = 200 } = {}) {
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, 'db.json');
  let db = emptyDb();
  const text = await readDbText(file, read, retryMs);
  if (text !== null) {
    try {
      db = normalizeDb(JSON.parse(text));
    } catch {
      // Damaged content: keep it aside before anything overwrites it. If even the copy
      // fails, this throws and the app does not start.
      await copy(file, path.join(dir, `db.corrupt-${Date.now()}.json`));
    }
  }

  let chain = Promise.resolve();
  let revision = 0;
  let laterTimer = null;
  function persist() {
    clearTimeout(laterTimer);
    laterTimer = null;
    pruneHistory(db); // every write goes through here
    const data = JSON.stringify(db);
    const p = chain.then(() => writeAtomic(file, data));
    chain = p.catch(() => {});
    return p;
  }
  /** Write now. Every change bumps `revision`, which the dashboard watches to refresh itself. */
  function save() {
    revision++;
    return persist();
  }
  /** Frequent background readings (every 30 s): write at most every `ms`, not on each one. */
  function saveLater(ms = 10000) {
    revision++;
    if (laterTimer) return;
    laterTimer = setTimeout(() => persist().catch(() => {}), ms);
    laterTimer.unref?.();
  }
  /** Write any pending change (used when the app stops). */
  function flush() {
    return laterTimer ? persist() : chain;
  }

  function mergeInto(target, incoming) {
    for (const w of incoming.watch) if (!target.watch.some((x) => x.id === w.id) && target.watch.length < MAX_WATCH) target.watch.push(w);
    for (const i of incoming.ideas) if (!target.ideas.some((x) => x.id === i.id) && target.ideas.length < MAX_IDEAS) target.ideas.push(i);
    for (const acc of incoming.accounts) {
      const existing = target.accounts.find((a) => a.id === acc.id);
      if (!existing) {
        target.accounts.push(acc);
        target.snapshots[acc.id] = incoming.snapshots[acc.id];
        target.videos[acc.id] = incoming.videos[acc.id];
        continue;
      }
      const times = new Set(target.snapshots[acc.id].map((s) => s.t));
      for (const s of incoming.snapshots[acc.id]) if (!times.has(s.t)) target.snapshots[acc.id].push(s);
      target.snapshots[acc.id].sort(byTime);
      const byId = new Map(target.videos[acc.id].map((v) => [v.id, v]));
      for (const v of incoming.videos[acc.id]) {
        const cur = byId.get(v.id);
        if (!cur) target.videos[acc.id].push(v);
        else if (v.changes.length) {
          const all = new Map([...v.changes, ...(cur.changes ?? [])].map((c) => [`${c.t}|${c.kind}`, c]));
          cur.changes = normalizeChanges([...all.values()]);
        }
      }
      existing.notes = normalizeNotes([...(existing.notes ?? []), ...acc.notes]);
    }
  }

  return {
    file,
    get settings() {
      return db.settings;
    },
    get meta() {
      return db.meta;
    },
    get health() {
      return db.health;
    },
    get revision() {
      return revision;
    },
    listAccounts: () => db.accounts,
    getAccount: (id) => db.accounts.find((a) => a.id === id) ?? null,
    addAccount(account) {
      db.accounts.push(account);
      db.snapshots[account.id] = [];
      db.videos[account.id] = [];
    },
    removeAccount(id) {
      const before = db.accounts.length;
      db.accounts = db.accounts.filter((a) => a.id !== id);
      delete db.snapshots[id];
      delete db.videos[id];
      db.alerts = db.alerts.filter((a) => a.accountId !== id);
      return db.accounts.length !== before;
    },
    snapshots: (id) => db.snapshots[id] ?? [],
    addSnapshot(id, snap) {
      const s = normalizeSnapshot(snap);
      if (!s) throw new Error('Snapshot invalide');
      let list = (db.snapshots[id] ??= []);
      const prev = list[list.length - 1];
      const gap = prev ? Date.parse(s.t) - Date.parse(prev.t) : Infinity;
      // Nothing changed since a recent automatic reading: no new point (the account's lastRefresh still moves).
      if (s.source === 'auto' && prev?.source === 'auto' && gap >= 0 && gap < DEDUPE_MS && sameValues(prev, s)) return prev;
      list.push(s);
      if (list.length > 1 && byTime(list[list.length - 2], s) > 0) list.sort(byTime);
      list = db.snapshots[id] = thinSnapshots(list, Math.max(Date.now(), Date.parse(s.t)));
      if (list.length > MAX_SNAPSHOTS) list.splice(0, list.length - MAX_SNAPSHOTS);
      return s;
    },
    removeSnapshot(id, t) {
      const list = db.snapshots[id] ?? [];
      const ms = Date.parse(t);
      const idx = list.findIndex((s) => Date.parse(s.t) === ms);
      if (idx === -1) return false;
      list.splice(idx, 1);
      return true;
    },
    videos: (id) => db.videos[id] ?? [],
    upsertVideos(id, incoming, t) {
      const list = (db.videos[id] ??= []);
      const byId = new Map(list.map((v) => [v.id, v]));
      for (const raw of incoming) {
        if (!raw?.id) continue;
        let cur = byId.get(raw.id);
        if (!cur) {
          cur = { id: raw.id, stats: {}, history: [] };
          byId.set(raw.id, cur);
          list.push(cur);
        }
        applyMedia(cur, raw, t);
        cur.url = raw.url ?? cur.url ?? '';
        cur.isShort = Boolean(raw.isShort);
        cur.published = raw.published ?? cur.published ?? null;
        cur.duration = num(raw.duration) ?? cur.duration ?? null;
        const point = { t };
        let any = false;
        for (const k of STAT_KEYS) {
          const v = num(raw.stats?.[k]);
          point[k] = v;
          if (v !== null) {
            cur.stats[k] = v;
            any = true;
          } else if (cur.stats[k] === undefined) cur.stats[k] = null;
        }
        if (any) {
          // Unchanged figures: slide the last point forward instead of adding one, keeping
          // at least one point per hour (the "video taking off" alert needs recent points).
          const [a, b] = cur.history.slice(-2);
          const flat = b && STAT_KEYS.every((k) => (a[k] ?? null) === point[k] && (b[k] ?? null) === point[k]);
          if (flat && Date.parse(t) - Date.parse(a.t) <= 60 * MIN) cur.history.pop();
          cur.history.push(point);
          if (cur.history.length > MAX_VIDEO_HISTORY) cur.history.splice(0, cur.history.length - MAX_VIDEO_HISTORY);
        }
        cur.updatedAt = t;
      }
      list.sort((a, b) => (Date.parse(b.published) || 0) - (Date.parse(a.published) || 0));
      if (list.length > MAX_VIDEOS) list.length = MAX_VIDEOS;
    },
    updateSettings(patch) {
      const alerts = patch?.alerts && typeof patch.alerts === 'object' ? { ...db.settings.alerts, ...patch.alerts } : db.settings.alerts;
      db.settings = sanitizeSettings({ ...db.settings, ...patch, alerts });
      return db.settings;
    },
    /** Store new alerts, skipping any key already raised. @returns the alerts actually added. */
    addAlerts(list, at = new Date().toISOString()) {
      const known = new Set(db.alerts.map((a) => a.key));
      const added = [];
      for (const a of list) {
        if (!a?.key || known.has(a.key)) continue;
        known.add(a.key);
        const alert = normalizeAlert({ ...a, id: ++db.meta.alertSeq, at, read: false });
        if (alert) added.push(alert);
      }
      if (added.length) {
        db.alerts.push(...added);
        if (db.alerts.length > MAX_ALERTS) db.alerts.splice(0, db.alerts.length - MAX_ALERTS);
      }
      return added;
    },
    ideas: () => db.ideas,
    addIdea(idea) {
      const [n] = normalizeIdeas([idea]);
      if (n) db.ideas.push(n);
      return n ?? null;
    },
    updateIdea(id, patch) {
      const at = db.ideas.findIndex((i) => i.id === id);
      if (at < 0) return null;
      const [n] = normalizeIdeas([{ ...db.ideas[at], ...patch, id }]);
      if (n) db.ideas[at] = n;
      return n ?? null;
    },
    removeIdea(id) {
      const before = db.ideas.length;
      db.ideas = db.ideas.filter((i) => i.id !== id);
      return db.ideas.length !== before;
    },
    watchList: () => db.watch,
    getWatch: (id) => db.watch.find((w) => w.id === id) ?? null,
    canWatchMore: () => db.watch.length < MAX_WATCH,
    addWatch(w) {
      const n = normalizeWatch(w);
      if (!n) throw new Error('Vidéo invalide');
      db.watch.unshift(n);
      return n;
    },
    removeWatch(id) {
      const before = db.watch.length;
      db.watch = db.watch.filter((w) => w.id !== id);
      return db.watch.length !== before;
    },
    /** Title and thumbnail of a followed video; call before addWatchPoint. */
    applyWatchMedia(id, raw, t) {
      const w = db.watch.find((x) => x.id === id);
      if (w) applyMedia(w, raw, t);
    },
    /** New reading of a followed video; identical readings within 15 min are not stored twice. */
    addWatchPoint(id, t, stats) {
      const w = db.watch.find((x) => x.id === id);
      if (!w) return null;
      const point = { t: new Date(t).toISOString(), ...statsOf(stats) };
      for (const k of STAT_KEYS) if (point[k] != null) w.stats[k] = point[k];
      if (!STAT_KEYS.some((k) => point[k] != null)) return null;
      const prev = w.history[w.history.length - 1];
      const gap = prev ? Date.parse(point.t) - Date.parse(prev.t) : Infinity;
      if (prev && gap >= 0 && gap < DEDUPE_MS && STAT_KEYS.every((k) => prev[k] === point[k])) return prev;
      w.history.push(point);
      w.history = thinSnapshots(w.history, Math.max(Date.now(), Date.parse(point.t)));
      if (w.history.length > MAX_WATCH_POINTS) w.history.splice(0, w.history.length - MAX_WATCH_POINTS);
      return point;
    },
    alerts: () => db.alerts,
    unreadAlerts: () => db.alerts.filter((a) => !a.read).length,
    lastAlertId: () => db.meta.alertSeq,
    markAlertsRead() {
      let n = 0;
      for (const a of db.alerts) if (!a.read) (a.read = true), n++;
      return n;
    },
    exportData: () => structuredClone(db),
    /** mode "merge" keeps current data and adds what is missing; "replace" swaps everything. */
    importData(raw, mode = 'merge') {
      const incoming = normalizeDb(raw);
      if (mode === 'replace') {
        const health = db.health; // the state of the readers on this PC, not the backup's
        // Deleting history needs the user's confirmation: a backup cannot switch it on.
        incoming.settings.keepDays = db.settings.keepDays;
        db = incoming;
        db.health = health;
      } else mergeInto(db, incoming);
      return { accounts: incoming.accounts.length };
    },
    save,
    saveLater,
    flush,
  };
}

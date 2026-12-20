// Fetch accounts, store snapshots, run the periodic auto-refresh.
import { fetchYouTube, parseYouTubeInput } from './youtube.js';
import { fetchTikTok, parseTikTokInput } from './tiktok.js';
import { fetchTwitch, parseTwitchInput } from './twitch.js';
import { fetchBluesky, parseBlueskyInput, fetchMastodon, parseMastodonInput, fetchTelegram, parseTelegramInput } from './social.js';
import { UserError, sleep } from './util.js';
import { detectAlerts, crossedMilestone, dailyRecap, ideaReminders, liveAlert, goalReminder } from './alerts.js';
import { parseVideoInput, fetchVideo } from './watch.js';
import { lastWith, followersOnly } from '../public/lib/metrics.js';
import { imageHash } from './media.js';
import { untilQuiet } from './idle.js';

const MIN = 60000;
const DAY = 86400000;
const HOUR = 3600000;
const MAX_TIMER_MS = 15 * MIN;
/** Twitch is read through a rate-limited third party: never more often than this automatically. */
export const TWITCH_MIN_MS = 5 * MIN;
/** Bluesky, Mastodon and Telegram: public pages, never read more often than this automatically. */
export const SOCIAL_MIN_MS = 2 * MIN;

/** Short, stable tag for a key (FNV-1a): keeps two ids apart when cleaning the key made them equal. */
function keyHash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
}
/**
 * decapi.me allows 100 requests per window and a reading takes up to 6: "refresh all" reads at
 * most this many Twitch accounts within TWITCH_MIN_MS, the least recently read first.
 */
export const TWITCH_PER_PASS = 15;
/** Thumbnails are compared once a day, on videos published less than 30 days ago. */
const THUMB_CHECK_MS = DAY;
const THUMB_WATCHED_MS = 30 * DAY;
/** Recent videos are re-read at most this often; readings in between only fetch the counters. */
export const VIDEO_REFRESH_MS = 30 * MIN;

/**
 * When an account is next due for an automatic refresh (ms).
 * After a failure: retry after the interval, but at least 5 min (never hammer a site
 * that just showed a captcha) and at most 1 h.
 */
export function accountDueAt(account, hours) {
  // Twitch goes through a rate-limited third party; the other followers-only sites are read gently too.
  const interval = Math.max(hours * HOUR, account.platform === 'twitch' ? TWITCH_MIN_MS : followersOnly(account.platform) ? SOCIAL_MIN_MS : 0);
  const ok = Date.parse(account.lastRefresh ?? '') || 0;
  const failed = account.lastError ? Date.parse(account.lastError.at) || 0 : 0;
  return failed > ok ? failed + Math.min(Math.max(interval, 5 * MIN), HOUR) : ok + interval;
}

/**
 * Followed videos: every 15 min during their first 48 h (the hours that decide a video's fate),
 * then every hour. Independent of the account frequency, but off when automatic readings are off.
 */
export function watchDueAt(w, now = Date.now()) {
  const young = w.published && now - Date.parse(w.published) < 2 * DAY;
  const interval = young ? 15 * MIN : HOUR;
  const ok = Date.parse(w.lastRefresh ?? '') || 0;
  const failed = w.lastError ? Date.parse(w.lastError.at) || 0 : 0;
  return Math.max(ok, failed) + interval;
}
const nf = new Intl.NumberFormat('fr-FR');

/** How early an account may be refreshed with the others in the same run. */
const dueSlack = (hours) => Math.min(60000, (hours * HOUR) / 2);
const isDue = (a, hours, now = Date.now()) => accountDueAt(a, hours) <= now + dueSlack(hours);

/** Earliest due time across accounts, or null when nothing is scheduled. */
export function nextDueAt(accounts, hours) {
  if (!hours || !accounts.length) return null;
  return Math.min(...accounts.map((a) => accountDueAt(a, hours)));
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

export function createTracker({ store, net, media, log = console, betweenAccountsMs = 2500, tiktokDelayMs = 700, onAlerts = () => {}, health = null }) {
  const listeners = new Set([onAlerts]);
  /** Newly raised alerts go to every listener; a failing one never breaks a reading. */
  const emit = (raised) => {
    if (!raised.length) return;
    for (const fn of listeners) {
      try {
        fn(raised);
      } catch (e) {
        log.error?.('[alerts]', e);
      }
    }
  };
  /** Last known live state per account: a failed live check does not forget "offline". */
  const lastLive = new Map();
  /** When refreshAll read Twitch accounts, to keep within the request window. */
  let twitchReads = [];
  /** @returns {number} 0 when a Twitch account may be read now, else when the next one may. */
  function twitchFreeAt(now = Date.now()) {
    twitchReads = twitchReads.filter((t) => now - t < TWITCH_MIN_MS);
    return twitchReads.length < TWITCH_PER_PASS ? 0 : twitchReads[0] + TWITCH_MIN_MS;
  }
  /** `list` without the Twitch accounts that have to wait for a later pass. */
  function withTwitchCap(list) {
    twitchFreeAt();
    const lastTry = (a) => Math.max(Date.parse(a.lastRefresh ?? '') || 0, Date.parse(a.lastError?.at ?? '') || 0);
    const allowed = new Set(
      list
        .filter((a) => a.platform === 'twitch')
        .sort((a, b) => lastTry(a) - lastTry(b))
        .slice(0, Math.max(0, TWITCH_PER_PASS - twitchReads.length)),
    );
    return list.filter((a) => a.platform !== 'twitch' || allowed.has(a));
  }
  const dueNow = (a, hours, now = Date.now()) => isDue(a, hours, now) && !(a.platform === 'twitch' && twitchFreeAt(now));

  /** Tell the reader monitor how a reading went (src/health.js). */
  const report = (platform, err = null) => {
    try {
      const raised = health?.record(platform, err) ?? [];
      emit(raised);
    } catch (e) {
      log.error?.('[readers]', e);
    }
  };
  const inflight = new Map();
  let running = null;
  /**
   * During a run over all the accounts the database is written once, at the end: on the phone each
   * write of the whole file stops the screen for a moment, and a run used to make one per account.
   */
  let batching = false;
  /** Counts readings started: the thumbnail sweep stops as soon as one begins. */
  let readings = 0;
  let timer = null;
  let nextRunAt = null;

  function fetchFor(platform, ref, { light = false, avatar = true } = {}) {
    if (platform === 'twitch') return fetchTwitch(ref, net, { avatar });
    if (platform === 'bluesky') return fetchBluesky(ref, net);
    if (platform === 'mastodon') return fetchMastodon(ref, net);
    if (platform === 'telegram') return fetchTelegram(ref, net);
    if (platform === 'youtube') return fetchYouTube(ref, net, { withVideos: !light });
    if (platform === 'tiktok') {
      return fetchTikTok(ref, net, { detailed: store.settings.tiktokDetailed, delayMs: tiktokDelayMs, withVideos: !light });
    }
    throw new UserError('Plateforme inconnue.');
  }

  /** Light reading = counters only, when the videos were read less than 30 min ago. */
  function wantsLight(account, full) {
    if (full) return false;
    const last = Date.parse(account.lastVideoRefresh ?? '');
    return Number.isFinite(last) && Date.now() - last < VIDEO_REFRESH_MS;
  }

  /**
   * Cached thumbnail of a video, compared by content: YouTube keeps the same address when the
   * image changes, TikTok changes the address on every reading.
   * @param prev the stored video, if any
   * @param src where the address comes from: images of different sources are never compared
   * @returns {Promise<{thumb: string|null, thumbHash?: string, thumbAt?: string, thumbSrc?: string, thumbChange?: {from: string, to: string}}>}
   */
  async function trackThumb(prev, { url, key, src, published, t }) {
    const stored = prev?.thumb && (await media.has(prev.thumb)) ? prev.thumb : null;
    const now = Date.parse(t);
    const watched = url && published && now - Date.parse(published) < THUMB_WATCHED_MS;
    const thumb = stored ?? (await media.cache(url, key));
    if (!watched || now - Date.parse(prev?.thumbAt ?? '') < THUMB_CHECK_MS) return { thumb };
    // TikTok detail page unreadable this time: its fallback cover is another image file
    if (src === 'e' && prev?.thumbSrc === 'd' && store.settings.tiktokDetailed) return { thumb };
    if (!thumb) return { thumb };
    // nothing was stored: the image just cached is this reading's one, no second request
    const fresh = stored ? await media.download(url) : (await media.read(thumb))?.buf;
    if (!fresh) return { thumb, thumbAt: t };
    const hash = await imageHash(fresh);
    const state = { thumb, thumbHash: hash, thumbAt: t, thumbSrc: src };
    const versioned = `${key}_${hash.slice(0, 12)}`;
    if (hash === prev?.thumbHash && prev.thumbSrc === src) {
      return stored ? state : { ...state, thumb: (await media.save(versioned, fresh)) ?? thumb };
    }
    // no comparable reference (older data, other source): replace the reference silently
    if (!prev?.thumbHash || prev.thumbSrc !== src) {
      // a recorded change may point to the current file: only overwrite it when none can
      return { ...state, thumb: (await media.save(prev?.thumbHash ? versioned : key, fresh)) ?? thumb };
    }
    // the old file stays, to show the image as it was before
    const next = await media.save(versioned, fresh);
    if (!next) return { thumb };
    return { ...state, thumb: next, thumbChange: { from: stored, to: next } };
  }

  /** @returns {Promise<boolean>} false when the account was deleted/replaced meanwhile (nothing written). */
  async function applyResult(account, r, t, { light = false } = {}) {
    const avatar = await media.cache(r.avatarUrl, `${account.id}_avatar`, { maxAgeMs: DAY });
    const known = new Map(store.videos(account.id).map((v) => [v.id, v]));
    const videos = await mapLimit(r.videos, 4, async ({ thumbUrl, ...v }) => {
      const prev = known.get(v.id);
      // TikTok: likes are only known when the video's own page was read
      const src = account.platform === 'youtube' ? 'y' : v.stats?.likes != null ? 'd' : 'e';
      const published = v.published ?? prev?.published;
      return { ...v, ...(await trackThumb(prev, { url: thumbUrl, key: `${account.id}_v_${v.id}`, src, published, t })) };
    });
    // Downloads take time: the account may have been deleted or replaced by an import.
    if (store.getAccount(account.id) !== account) {
      if (!store.getAccount(account.id)) {
        const keepFor = store.listAccounts().map((a) => `${a.id}_`);
        await media.removeByPrefix(`${account.id}_`, { keepFor }).catch(() => {});
      }
      return false;
    }
    account.name = r.name;
    account.handle = r.handle;
    account.url = r.url;
    account.ref = r.ref;
    account.meta = r.meta;
    account.lastRefresh = t;
    account.lastError = null;
    let wentLive = null;
    if (account.platform === 'twitch') {
      if (store.settings.alerts.live !== false) wentLive = liveAlert(account, account.live ?? lastLive.get(account.id), r.live);
      if (r.live) lastLive.set(account.id, r.live);
      account.live = r.live;
    }
    if (avatar) account.avatar = avatar;
    if (!light) {
      account.lastVideoRefresh = t;
      account.lastWarning = r.warning ?? null;
      store.upsertVideos(account.id, videos, t);
    }
    const prevFollowers = lastWith(store.snapshots(account.id), 'followers')?.followers ?? null;
    store.addSnapshot(account.id, { t, ...r.stats, source: 'auto' });
    const raised = store.addAlerts(
      detectAlerts({
        account,
        prevFollowers,
        snaps: store.snapshots(account.id),
        videos: store.videos(account.id),
        enabled: store.settings.alerts,
      }),
      t,
    );
    if (wentLive) raised.push(...store.addAlerts([wentLive], t));
    // Followers goal reached: remember when, and say it once.
    const g = account.goal;
    const followers = r.stats.followers;
    if (g && !g.reachedAt && followers != null && followers >= g.target) {
      g.reachedAt = t;
      raised.push(
        ...store.addAlerts(
          [
            {
              key: `goal:${account.id}:${g.target}`,
              type: 'milestone',
              accountId: account.id,
              title: `Objectif atteint : ${account.name} a ${nf.format(g.target)} abonnés`,
              body: `${nf.format(followers)} abonnés, objectif fixé le ${new Date(g.setAt).toLocaleDateString('fr-FR')}.`,
            },
          ],
          t,
        ),
      );
    }
    emit(raised);
    // Light readings can come every 30 s: write them to disk in batches.
    if (light || batching) store.saveLater();
    else await store.save();
    return true;
  }

  async function addAccount(platform, input) {
    readings++;
    const parse = { youtube: parseYouTubeInput, tiktok: parseTikTokInput, twitch: parseTwitchInput, bluesky: parseBlueskyInput, mastodon: parseMastodonInput, telegram: parseTelegramInput }[platform];
    if (!parse) throw new UserError('Choisis un réseau dans la liste.');
    const ref = parse(input);
    // Twitch: the login is the identifier, so no request is spent on an account already followed.
    if (platform === 'twitch' && store.getAccount(`twitch-${ref.value}`)) throw new UserError(`${ref.value} est déjà suivi.`, 409);
    let r;
    try {
      r = await fetchFor(platform, ref);
    } catch (err) {
      report(platform, err);
      throw err;
    }
    report(platform);
    let id = `${platform}-${r.key}`.replace(/[^\w-]/g, '_');
    // Check and insert with no await in between, so two parallel adds cannot duplicate.
    const taken = store.getAccount(id);
    const same = (a) => a.platform === platform && String(a.key) === String(r.key);
    if ((taken && (taken.key == null || String(taken.key) === String(r.key))) || store.listAccounts().some(same)) throw new UserError(`${r.name} est déjà suivi.`, 409);
    // A key with "@" or "." (Mastodon "user@server") can share its id with another account: tell them apart.
    // Ids are kept under 140 characters (see normalizeAccount in store.js).
    if (taken || id.length > 120) id = `${id.slice(0, 120)}-${keyHash(String(r.key))}`;
    const t = new Date().toISOString();
    const account = { id, platform, key: r.key, ref: r.ref, addedAt: t, name: r.name };
    if (platform === 'twitch') account.avatarAt = t;
    store.addAccount(account);
    try {
      await applyResult(account, r, t);
    } catch (err) {
      // Never leave a half-created account behind (it would block a retry with "déjà suivi").
      if (store.getAccount(id) === account) {
        store.removeAccount(id);
        await store.save().catch(() => {});
      }
      throw err;
    }
    return account;
  }

  // ---------- followed videos ----------
  async function applyVideo(w, r, t) {
    const src = w.platform === 'youtube' ? 'y' : 'd';
    const thumb = await trackThumb(w, { url: r.thumbUrl, key: `watch_${w.id}`, src, published: r.published ?? w.published, t });
    if (store.getWatch(w.id) !== w) return false;
    store.applyWatchMedia(w.id, { ...thumb, title: r.title, stats: r.stats }, t);
    Object.assign(w, {
      ref: r.ref,
      url: r.url,
      author: r.author,
      accountKey: r.accountKey,
      published: r.published ?? w.published,
      duration: r.duration ?? w.duration,
      isShort: r.isShort,
      commentsApprox: r.commentsApprox,
      lastRefresh: t,
      lastError: null,
    });
    const prevViews = w.history.length ? w.history[w.history.length - 1].views : null;
    store.addWatchPoint(w.id, t, r.stats);
    const m = store.settings.alerts.milestone ? crossedMilestone(prevViews, r.stats.views) : null;
    if (m && m >= 1000) {
      const account = store.listAccounts().find((a) => a.platform === w.platform && String(a.key) === String(w.accountKey));
      const raised = store.addAlerts(
        [
          {
            key: `vmilestone:${w.id}:${m}`,
            type: 'milestone',
            accountId: account?.id ?? null,
            videoId: w.id,
            title: `« ${w.title.slice(0, 60)} » a passé ${nf.format(m)} vues`,
            body: `${nf.format(r.stats.views)} vues${w.author ? `, ${w.author}` : ''}.`,
          },
        ],
        t,
      );
      emit(raised);
    }
    if (batching) store.saveLater();
    else await store.save();
    return true;
  }

  async function addVideo(input) {
    readings++;
    const ref = parseVideoInput(input);
    if (!store.canWatchMore()) throw new UserError('50 vidéos suivies au maximum : arrête d’en suivre une avant d’en ajouter.', 400);
    const r = await fetchVideo(ref, net);
    const id = `${r.platform}-${r.videoId}`;
    if (store.getWatch(id)) throw new UserError('Cette vidéo est déjà suivie.', 409);
    const t = new Date().toISOString();
    const w = store.addWatch({ id, platform: r.platform, ref: r.ref, addedAt: t, title: r.title });
    try {
      await applyVideo(w, r, t);
    } catch (err) {
      store.removeWatch(id);
      await store.save().catch(() => {});
      throw err;
    }
    return w;
  }

  function refreshVideo(id) {
    const key = `video:${id}`;
    if (inflight.has(key)) return inflight.get(key);
    readings++;
    const job = (async () => {
      const w = store.getWatch(id);
      if (!w) throw new UserError('Vidéo inconnue.', 404);
      try {
        let r;
        try {
          r = await fetchVideo(w.ref, net);
        } catch (err) {
          report(w.platform, err);
          throw err;
        }
        report(w.platform);
        return (await applyVideo(w, r, new Date().toISOString())) ? w : null;
      } catch (err) {
        if (store.getWatch(id) === w) {
          w.lastError = { message: err.message, at: new Date().toISOString() };
          if (batching) store.saveLater();
          else await store.save().catch(() => {});
        }
        throw err;
      }
    })().finally(() => inflight.delete(key));
    inflight.set(key, job);
    return job;
  }

  /** @param {{ full?: boolean }} [opts] full = also re-read the recent videos now (manual refresh). */
  function refreshAccount(id, { full = false } = {}) {
    if (inflight.has(id)) return inflight.get(id);
    readings++;
    const job = (async () => {
      const account = store.getAccount(id);
      if (!account) throw new UserError('Compte inconnu.', 404);
      try {
        const twitch = account.platform === 'twitch';
        const light = !followersOnly(account.platform) && wantsLight(account, full);
        // The picture is one more request: once a day is enough.
        const avatar = twitch && !(Date.now() - Date.parse(account.avatarAt ?? '') < DAY);
        let r;
        try {
          r = await fetchFor(account.platform, account.ref, { light, avatar });
        } catch (err) {
          report(account.platform, err);
          throw err;
        }
        report(account.platform);
        if (avatar && r.live) account.avatarAt = new Date().toISOString();
        if (String(r.key) !== String(account.key)) {
          throw new UserError(`Le pseudo ${account.handle} appartient maintenant à un autre compte. Supprime et rajoute le compte.`, 409);
        }
        if (store.getAccount(id) !== account) return null; // deleted/replaced while fetching
        return (await applyResult(account, r, new Date().toISOString(), { light })) ? account : null;
      } catch (err) {
        if (store.getAccount(id) === account) {
          account.lastError = { message: err.message, at: new Date().toISOString() };
          if (batching) store.saveLater();
          else await store.save().catch(() => {});
        }
        throw err;
      }
    })().finally(() => inflight.delete(id));
    inflight.set(id, job);
    return job;
  }

  /**
   * @param {{ onlyDue?: boolean, full?: boolean }} [opts]
   *   onlyDue = automatic run: skip accounts refreshed recently; full = also re-read videos.
   */
  function refreshAll({ onlyDue = false, full = false } = {}) {
    if (running) return running;
    running = (async () => {
      batching = true;
      const hours = store.settings.autoRefreshHours;
      const ids = withTwitchCap(store.listAccounts().filter((a) => !onlyDue || !hours || isDue(a, hours))).map((a) => a.id);
      const result = { ok: 0, failed: 0, errors: [] };
      for (let i = 0; i < ids.length; i++) {
        if (i > 0) await sleep(betweenAccountsMs);
        await untilQuiet(); // phone: not while a finger is on the screen
        if (store.getAccount(ids[i])?.platform === 'twitch') twitchReads.push(Date.now());
        try {
          if (await refreshAccount(ids[i], { full })) result.ok++;
        } catch (err) {
          result.failed++;
          result.errors.push({ id: ids[i], message: err.message });
          log.warn?.(`[refresh] ${ids[i]} : ${err.message}`);
        }
      }
      // Followed videos: all of them on a manual run, only those due on an automatic one.
      const now = Date.now();
      const vids = store.watchList().filter((w) => !onlyDue || watchDueAt(w, now) <= now + 60000).map((w) => w.id);
      for (const id of vids) {
        if (ids.length || vids.indexOf(id) > 0) await sleep(betweenAccountsMs);
        await untilQuiet();
        try {
          await refreshVideo(id);
        } catch (err) {
          result.failed++;
          result.errors.push({ id, message: err.message });
          log.warn?.(`[refresh] ${id} : ${err.message}`);
        }
      }
      store.meta.lastAutoRun = new Date().toISOString();
      if (onlyDue) store.saveLater();
      else await store.save();
      return result;
    })().finally(() => {
      running = null;
      batching = false;
    });
    return running;
  }

  let sweptAt = 0;
  /** Once a day, delete the thumbnails nothing refers to any more. Never during a reading. */
  async function sweepThumbs(now) {
    if (!media?.removeOrphans || now - sweptAt < DAY || running || inflight.size) return;
    const accounts = store.listAccounts();
    const watched = store.watchList();
    // An empty list may mean a lost database that a backup will restore: keep everything.
    if (!accounts.length && !watched.length) return;
    sweptAt = now;
    const keep = new Set();
    const use = (item) => {
      keep.add(item.thumb);
      for (const c of item.changes ?? []) if (c.kind === 'thumb') keep.add(c.from).add(c.to);
    };
    for (const a of accounts) {
      keep.add(a.avatar);
      store.videos(a.id).forEach(use);
    }
    watched.forEach(use);
    const started = readings;
    const revision = store.revision;
    await media.removeOrphans({
      keep,
      keepPrefixes: watched.map((w) => `watch_${w.id}`),
      abort: () => readings !== started || store.revision !== revision,
    });
  }

  /** Time-based alerts: the evening recap, ideas planned for today, late publishing goals. */
  async function checkDaily(now = Date.now()) {
    const items = store.listAccounts().map((account) => ({ account, snaps: store.snapshots(account.id) }));
    const goals = items.map(({ account }) => goalReminder({ account, videos: store.videos(account.id), now }));
    const due = [dailyRecap(items, now, store.settings.recapHour), ...ideaReminders(store.ideas(), now), ...goals].filter(Boolean);
    const raised = store.addAlerts(due, new Date(now).toISOString());
    if (raised.length) {
      emit(raised);
      await store.save();
    }
    await sweepThumbs(now).catch((err) => log.error?.('[media]', err));
    return raised;
  }

  let active = false;
  let dailyTimer = null;
  function schedule() {
    active = true;
    if (!dailyTimer) {
      dailyTimer = setInterval(() => checkDaily().catch((err) => log.error?.('[daily]', err)), 60000);
      dailyTimer.unref?.();
    }
    clearTimeout(timer);
    timer = null;
    nextRunAt = null;
    const hoursNow = store.settings.autoRefreshHours;
    const watch = store.watchList();
    // Twitch accounts waiting for the request window must not wake the timer every 15 s.
    const free = twitchFreeAt();
    const accounts = store.listAccounts();
    const nextAcc =
      hoursNow && accounts.length
        ? Math.min(...accounts.map((a) => Math.max(accountDueAt(a, hoursNow), a.platform === 'twitch' ? free : 0)))
        : null;
    const nextVid = hoursNow && watch.length ? Math.min(...watch.map((w) => watchDueAt(w))) : null;
    const candidates = [nextAcc, nextVid].filter((x) => x !== null);
    if (!candidates.length) return;
    const next = Math.min(...candidates);
    const delay = Math.max(15000, next - Date.now());
    nextRunAt = new Date(Date.now() + delay).toISOString();
    // Wake up at least every 15 min and re-check the clock: a long timer can drift
    // by hours if the PC goes to sleep.
    timer = setTimeout(async () => {
      const hours = store.settings.autoRefreshHours;
      const now = Date.now();
      const due =
        hours &&
        (store.listAccounts().some((a) => dueNow(a, hours)) || store.watchList().some((w) => watchDueAt(w, now) <= now + 60000));
      if (due) {
        try {
          await refreshAll({ onlyDue: true });
        } catch (err) {
          log.error?.('[auto-refresh]', err);
        }
      }
      if (active) schedule();
    }, Math.min(delay, MAX_TIMER_MS));
  }
  /** Recompute the next run after accounts/settings change (no-op until schedule() was started). */
  function reschedule() {
    if (active && !running) schedule();
  }

  return {
    /** `fn` gets the array of newly raised alerts after each raise. @returns unsubscribe. */
    onAlerts(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** Alerts raised outside the tracker (update notice): same listeners. */
    emit,
    addAccount: (platform, input) => addAccount(platform, input).finally(reschedule),
    refreshAccount: (id, opts) => refreshAccount(id, opts).finally(reschedule),
    refreshAll: (opts) => refreshAll(opts).finally(reschedule),
    addVideo: (input) => addVideo(input).finally(reschedule),
    refreshVideo: (id) => refreshVideo(id).finally(reschedule),
    schedule,
    reschedule,
    checkDaily,
    stop() {
      active = false;
      clearTimeout(timer);
      clearInterval(dailyTimer);
      dailyTimer = null;
      timer = null;
      nextRunAt = null;
    },
    isRefreshing: (id) => inflight.has(id),
    status: () => ({
      refreshingAll: Boolean(running),
      refreshing: [...inflight.keys()],
      nextRunAt,
      lastAutoRun: store.meta.lastAutoRun,
      autoRefreshHours: store.settings.autoRefreshHours,
      revision: store.revision,
      unreadAlerts: store.unreadAlerts(),
      lastAlertId: store.lastAlertId(),
      accounts: store.listAccounts().length,
      readers: health ? health.summary() : null,
    }),
  };
}

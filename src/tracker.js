// Fetch accounts, store snapshots, run the periodic auto-refresh.
import { fetchYouTube, parseYouTubeInput } from './youtube.js';
import { fetchTikTok, parseTikTokInput } from './tiktok.js';
import { UserError, sleep } from './util.js';
import { detectAlerts, crossedMilestone, dailyRecap, ideaReminders } from './alerts.js';
import { parseVideoInput, fetchVideo } from './watch.js';
import { lastWith } from '../public/lib/metrics.js';

const MIN = 60000;
const DAY = 86400000;
const HOUR = 3600000;
const MAX_TIMER_MS = 15 * MIN;
/** Recent videos are re-read at most this often; readings in between only fetch the counters. */
export const VIDEO_REFRESH_MS = 30 * MIN;

/**
 * When an account is next due for an automatic refresh (ms).
 * After a failure: retry after the interval, but at least 5 min (never hammer a site
 * that just showed a captcha) and at most 1 h.
 */
export function accountDueAt(account, hours) {
  const interval = hours * HOUR;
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
  /** Tell the reader monitor how a reading went (src/health.js). */
  const report = (platform, err = null) => {
    try {
      const raised = health?.record(platform, err) ?? [];
      if (raised.length) onAlerts(raised);
    } catch (e) {
      log.error?.('[readers]', e);
    }
  };
  const inflight = new Map();
  let running = null;
  let timer = null;
  let nextRunAt = null;

  function fetchFor(platform, ref, { light = false } = {}) {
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

  /** @returns {Promise<boolean>} false when the account was deleted/replaced meanwhile (nothing written). */
  async function applyResult(account, r, t, { light = false } = {}) {
    const avatar = await media.cache(r.avatarUrl, `${account.id}_avatar`, { maxAgeMs: DAY });
    const videos = await mapLimit(r.videos, 4, async ({ thumbUrl, ...v }) => ({
      ...v,
      thumb: await media.cache(thumbUrl, `${account.id}_v_${v.id}`),
    }));
    // Downloads take time: the account may have been deleted or replaced by an import.
    if (store.getAccount(account.id) !== account) {
      if (!store.getAccount(account.id)) await media.removeByPrefix(`${account.id}_`).catch(() => {});
      return false;
    }
    account.name = r.name;
    account.handle = r.handle;
    account.url = r.url;
    account.ref = r.ref;
    account.meta = r.meta;
    account.lastRefresh = t;
    account.lastError = null;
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
    if (raised.length) onAlerts(raised);
    // Light readings can come every 30 s: write them to disk in batches.
    if (light) store.saveLater();
    else await store.save();
    return true;
  }

  async function addAccount(platform, input) {
    if (platform !== 'youtube' && platform !== 'tiktok') throw new UserError('Choisis YouTube ou TikTok.');
    const ref = platform === 'youtube' ? parseYouTubeInput(input) : parseTikTokInput(input);
    let r;
    try {
      r = await fetchFor(platform, ref);
    } catch (err) {
      report(platform, err);
      throw err;
    }
    report(platform);
    const id = `${platform}-${r.key}`.replace(/[^\w-]/g, '_');
    // Check and insert with no await in between, so two parallel adds cannot duplicate.
    if (store.getAccount(id)) throw new UserError(`${r.name} est déjà suivi.`, 409);
    const t = new Date().toISOString();
    const account = { id, platform, key: r.key, ref: r.ref, addedAt: t, name: r.name };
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
    const thumb = await media.cache(r.thumbUrl, `watch_${w.id}`);
    if (store.getWatch(w.id) !== w) return false;
    Object.assign(w, {
      ref: r.ref,
      url: r.url,
      title: r.title,
      author: r.author,
      accountKey: r.accountKey,
      published: r.published ?? w.published,
      duration: r.duration ?? w.duration,
      isShort: r.isShort,
      commentsApprox: r.commentsApprox,
      lastRefresh: t,
      lastError: null,
    });
    if (thumb) w.thumb = thumb;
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
      if (raised.length) onAlerts(raised);
    }
    await store.save();
    return true;
  }

  async function addVideo(input) {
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
          await store.save().catch(() => {});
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
    const job = (async () => {
      const account = store.getAccount(id);
      if (!account) throw new UserError('Compte inconnu.', 404);
      try {
        const light = wantsLight(account, full);
        let r;
        try {
          r = await fetchFor(account.platform, account.ref, { light });
        } catch (err) {
          report(account.platform, err);
          throw err;
        }
        report(account.platform);
        if (String(r.key) !== String(account.key)) {
          throw new UserError(`Le pseudo ${account.handle} appartient maintenant à un autre compte. Supprime et rajoute le compte.`, 409);
        }
        if (store.getAccount(id) !== account) return null; // deleted/replaced while fetching
        return (await applyResult(account, r, new Date().toISOString(), { light })) ? account : null;
      } catch (err) {
        if (store.getAccount(id) === account) {
          account.lastError = { message: err.message, at: new Date().toISOString() };
          await store.save().catch(() => {});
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
      const hours = store.settings.autoRefreshHours;
      const ids = store
        .listAccounts()
        .filter((a) => !onlyDue || !hours || isDue(a, hours))
        .map((a) => a.id);
      const result = { ok: 0, failed: 0, errors: [] };
      for (let i = 0; i < ids.length; i++) {
        if (i > 0) await sleep(betweenAccountsMs);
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
    });
    return running;
  }

  /** Time-based alerts: the evening recap and the ideas planned for today. */
  async function checkDaily(now = Date.now()) {
    const items = store.listAccounts().map((account) => ({ account, snaps: store.snapshots(account.id) }));
    const due = [dailyRecap(items, now, store.settings.recapHour), ...ideaReminders(store.ideas(), now)].filter(Boolean);
    const raised = store.addAlerts(due, new Date(now).toISOString());
    if (raised.length) {
      onAlerts(raised);
      await store.save();
    }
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
    const nextAcc = nextDueAt(store.listAccounts(), hoursNow);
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
        (store.listAccounts().some((a) => isDue(a, hours)) || store.watchList().some((w) => watchDueAt(w, now) <= now + 60000));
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

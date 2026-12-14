// Reader health: do the YouTube and TikTok page readers still work?
// Every account reading feeds it, and once a day a large public reference account is read
// (the daily check). When a site changes its page, the user gets one clear alert instead of
// numbers that silently stop moving; another alert says when it works again.
import { FetchError } from './net.js';
import { ScrapeError } from './util.js';
import { fetchYouTube } from './youtube.js';
import { fetchTikTok } from './tiktok.js';

const HOUR = 3600000;
export const CHECK_EVERY_MS = 24 * HOUR;
/** Unreadable pages in a row (any account of the platform, or the daily check) before alerting. */
export const BROKEN_AFTER = 3;
/** Public reference accounts read by the daily check: official, huge, not going anywhere. */
export const REFERENCE = { youtube: '@YouTube', tiktok: '@tiktok' };
export const PLATFORMS = ['youtube', 'tiktok'];
const NAMES = { youtube: 'YouTube', tiktok: 'TikTok' };

/**
 * reader  = the page came back but the app could not read it (site change, or a captcha page)
 * blocked = the site refused (403/429): usually temporary
 * offline = no answer at all (no internet, timeout)
 * site    = the site answered with an error (5xx...)
 * account = about one account only (not found, renamed, private): says nothing about the reader
 */
export function classifyError(err) {
  if (err instanceof FetchError || err?.name === 'FetchError') {
    if (err.status === 429 || err.status === 403) return 'blocked';
    if (!err.status) return 'offline';
    return 'site';
  }
  if (err instanceof ScrapeError || err?.name === 'ScrapeError') return 'reader';
  return 'account';
}

/** What a good reading of a reference account must contain. */
function checkResult(platform, r) {
  if (!r?.name) return 'nom du compte introuvable dans la page';
  if (!(r.stats?.followers > 0)) return 'nombre d’abonnés illisible';
  if (platform === 'youtube' && !(r.videos?.length > 0)) return 'liste des vidéos vide';
  return null;
}

const day = (iso) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });

export function createHealth({ store, net, log = console, now = () => Date.now(), fetchers = { youtube: fetchYouTube, tiktok: fetchTikTok } }) {
  let running = null;
  let timers = [];

  /**
   * Feed one reading outcome (err = null when it worked).
   * @param {'account'|'check'} source  'check' = the daily reading of the reference account
   * @returns the alerts raised
   */
  function record(platform, err, { source = 'account' } = {}) {
    const h = store.health[platform];
    if (!h) return [];
    const t = new Date(now()).toISOString();
    const name = NAMES[platform];
    const raised = [];
    if (source === 'check') Object.assign(h, { checkedAt: t, checkOk: !err });
    if (!err) {
      if (h.status === 'reader') {
        raised.push(
          ...store.addAlerts(
            [
              {
                key: `reader-ok:${platform}:${t}`,
                type: 'reader',
                title: `Les chiffres ${name} s’actualisent de nouveau`,
                body: `L’app relit ${name} normalement${h.brokenSince ? ` (en panne depuis le ${day(h.brokenSince)})` : ''}.`,
              },
            ],
            t,
          ),
        );
      }
      Object.assign(h, { status: 'ok', failStreak: 0, lastOkAt: t, brokenSince: null, message: null });
    } else {
      const kind = classifyError(err);
      if (kind !== 'account') {
        h.lastFailAt = t;
        h.message = String(err.message ?? err).slice(0, 300);
        if (kind === 'reader') {
          h.failStreak += 1;
          if (h.failStreak >= BROKEN_AFTER && h.status !== 'reader') {
            h.status = 'reader';
            h.brokenSince = t;
            raised.push(
              ...store.addAlerts(
                [
                  {
                    key: `reader:${platform}:${t}`,
                    type: 'reader',
                    title: `Les chiffres ${name} ne s’actualisent plus`,
                    body: `${name} renvoie une page que l’app ne sait plus lire (« ${h.message.slice(0, 160)} »). Si ça dure plus d’un jour, ${name} a sans doute changé sa page : l’app doit être mise à jour. Détails dans Réglages › État des lecteurs.`,
                  },
                ],
                t,
              ),
            );
          }
        } else if (h.status !== 'reader') {
          h.status = kind; // temporary trouble: shown in Réglages, no alert
        }
      }
    }
    store.saveLater();
    return raised;
  }

  /** Daily reading of the reference accounts, for the platforms the user follows. */
  function check({ force = false } = {}) {
    if (running) return running;
    const used = new Set([...store.listAccounts().map((a) => a.platform), ...store.watchList().map((w) => w.platform)].filter((p) => PLATFORMS.includes(p)));
    const last = Date.parse(store.health.lastCheckAt ?? '');
    const due = force || !Number.isFinite(last) || now() - last >= CHECK_EVERY_MS;
    if (!due || !used.size) return Promise.resolve(store.health);
    running = (async () => {
      for (const p of PLATFORMS) {
        if (!used.has(p)) continue;
        try {
          const opts = p === 'tiktok' ? { detailed: false, delayMs: 0, withVideos: true } : { withVideos: true };
          const r = await fetchers[p](REFERENCE[p], net, opts);
          const problem = checkResult(p, r);
          record(p, problem ? new ScrapeError(`Compte de référence ${REFERENCE[p]} : ${problem}`) : null, { source: 'check' });
        } catch (err) {
          record(p, err, { source: 'check' });
        }
      }
      store.health.lastCheckAt = new Date(now()).toISOString();
      await store.save();
      return store.health;
    })()
      .catch((err) => {
        log.error?.('[readers]', err);
        return store.health;
      })
      .finally(() => {
        running = null;
      });
    return running;
  }

  return {
    record,
    check,
    get checking() {
      return Boolean(running);
    },
    /** Status of each reader, for the 30-second status poll. */
    summary: () => Object.fromEntries(PLATFORMS.map((p) => [p, store.health[p].status])),
    /** First check 2 min after start, then every hour (it runs only once a day). */
    start() {
      this.stop();
      const run = () => check().catch(() => {});
      timers = [setTimeout(run, 2 * 60000), setInterval(run, HOUR)];
      timers.forEach((x) => x.unref?.());
    },
    stop() {
      timers.forEach((x) => clearTimeout(x));
      timers = [];
    },
  };
}

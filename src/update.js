// Is there a newer Statistique Réseaux? Asks GitHub for the latest published release; nothing about
// the user is sent. The download stays manual: the app only shows the link.
export const REPO = 'NeverNight73/stats-privees';
const LATEST = `https://api.github.com/repos/${REPO}/releases/latest`;
const DOWNLOADS = `https://github.com/${REPO}/releases/`;
const TTL = 6 * 3600000;

/** True when version a ("1.10.0") is higher than b ("1.9.2"). */
export function isNewer(a, b) {
  const parts = (v) => String(v).split('.').map((n) => Number.parseInt(n, 10) || 0);
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

/** {version, page, exe, apk} when the release is newer; only links of this repository are kept. */
export function parseRelease(release, current) {
  const version = /^v?(\d+\.\d+\.\d+)$/.exec(release?.tag_name ?? '')?.[1];
  if (!version || release.draft || release.prerelease || !isNewer(version, current)) return null;
  const ours = (url) => (typeof url === 'string' && url.startsWith(DOWNLOADS) ? url : null);
  const asset = (name) => ours(release.assets?.find((a) => a.name === name)?.browser_download_url);
  return { version, page: ours(release.html_url) ?? `${DOWNLOADS}latest`, exe: asset('StatsPrivees.exe'), apk: asset('StatsPrivees.apk') };
}

/** check() -> the newer release or null; asks GitHub at most every 6 h, never throws. */
export function createUpdateChecker({ net, current, log = console }) {
  let cache = null;
  let at = 0;
  return {
    async check(now = Date.now()) {
      if (at && now - at < TTL) return cache;
      at = now;
      try {
        const res = await net.text(LATEST, { headers: { accept: 'application/vnd.github+json' } });
        cache = parseRelease(JSON.parse(res.body), current);
      } catch (err) {
        log.warn?.(`[update] ${err.message}`); // offline or no release yet: try again later
      }
      return cache;
    },
  };
}

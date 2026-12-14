// Small HTTP client: browser-like headers, timeout, one retry on transient errors.

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export class FetchError extends Error {
  constructor(message, { status = null, url = null } = {}) {
    super(message);
    this.name = 'FetchError';
    this.status = status;
    this.url = url;
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {object} [opts]
 * @param {typeof fetch} [opts.fetchImpl]
 * @param {number} [opts.timeoutMs]
 * @param {number} [opts.retries]
 */
export function createNet({ fetchImpl = globalThis.fetch, timeoutMs = 20000, retries = 1, retryDelayMs = 1200 } = {}) {
  async function request(url, { headers = {}, as = 'text', retries: max = retries } = {}) {
    let lastErr;
    for (let attempt = 0; attempt <= max; attempt++) {
      try {
        const res = await fetchImpl(url, {
          headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9', ...headers },
          redirect: 'follow',
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) {
          const err = new FetchError(httpMessage(res.status), { status: res.status, url });
          // 4xx other than 429 will not get better on retry.
          err.retryable = res.status === 429 || res.status >= 500;
          throw err;
        }
        const body = as === 'buffer' ? Buffer.from(await res.arrayBuffer()) : await res.text();
        return {
          body,
          url: res.url || url,
          status: res.status,
          contentType: res.headers?.get?.('content-type') || '',
        };
      } catch (err) {
        lastErr = err;
        const retryable = err instanceof FetchError ? err.retryable : true;
        if (!retryable || attempt === max) break;
        await wait(retryDelayMs * (attempt + 1));
      }
    }
    if (lastErr instanceof FetchError) throw lastErr;
    const timeout = lastErr?.name === 'TimeoutError' || lastErr?.name === 'AbortError';
    throw new FetchError(timeout ? 'Délai dépassé (site trop lent ou injoignable)' : `Erreur réseau : ${lastErr?.message}`, {
      url,
    });
  }

  return {
    text: (url, opts) => request(url, { ...opts, as: 'text' }),
    buffer: (url, opts) => request(url, { ...opts, as: 'buffer' }),
  };
}

function httpMessage(status) {
  if (status === 404) return 'Page introuvable (404)';
  if (status === 429) return 'Trop de requêtes : le site limite temporairement (429)';
  if (status === 403) return 'Accès refusé par le site (403)';
  return `Le site a répondu HTTP ${status}`;
}

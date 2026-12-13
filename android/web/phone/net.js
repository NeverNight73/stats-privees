// Phone runtime: web requests to YouTube/TikTok go through the app itself (/__net, served by
// MainActivity.java), because a page cannot read other sites directly (browser CORS rules).
// Returns an object shaped like fetch()'s Response, which is all src/net.js needs.

/** @param {string} url  @param {{ headers?: Record<string,string> }} [opts] */
export async function nativeFetch(url, { headers = {} } = {}) {
  // Headers travel in the address (h=): custom request headers are not always handed to the app.
  const res = await fetch(`/__net?u=${encodeURIComponent(url)}&h=${encodeURIComponent(JSON.stringify(headers))}`, { cache: 'no-store' });
  const failure = res.headers.get('x-net-error');
  if (failure) throw new TypeError(decodeURIComponent(failure)); // no answer at all: like fetch()
  return {
    ok: res.ok,
    status: res.status,
    url: res.headers.get('x-final-url') || url,
    headers: res.headers,
    text: () => res.text(),
    arrayBuffer: () => res.arrayBuffer(),
  };
}

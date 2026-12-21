// Phone runtime: calls the request handler of server.js directly, without any network server.
// The page asks local.request('POST', '/api/accounts', {...}) and gets what the PC would answer.
// Also used by the Node tests with the real handler, so both sides stay identical.

/**
 * @param {(req: object, res: object) => void} handler  the (req, res) handler created by createApp
 * @returns {{ request(method: string, url: string, body?: unknown): Promise<{status:number, headers:Record<string,string>, body:Uint8Array}> }}
 */
export function createLocalApi(handler) {
  return {
    request(method, url, body) {
      return new Promise((resolve) => {
        const bytes = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
        const req = {
          method,
          url,
          headers: {
            host: 'localhost',
            ...(bytes ? { 'content-type': 'application/json', 'content-length': String(bytes.length) } : {}),
          },
          socket: { localAddress: '127.0.0.1', remoteAddress: '127.0.0.1' },
          async *[Symbol.asyncIterator]() {
            if (bytes) yield bytes;
          },
        };
        let status = 200;
        let headers = {};
        let sent = false;
        const res = {
          get headersSent() {
            return sent;
          },
          writeHead(code, h = {}) {
            status = code;
            headers = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), String(v)]));
            sent = true;
            return this;
          },
          setHeader(k, v) {
            headers[k.toLowerCase()] = String(v);
          },
          end(data) {
            const out = data == null || data === '' ? new Uint8Array(0) : typeof data === 'string' ? Buffer.from(data) : data;
            resolve({ status, headers, body: out });
          },
        };
        handler(req, res);
      });
    },
  };
}

/** JSON body of a local answer (null when empty or not JSON). */
export function jsonOf(answer) {
  try {
    return JSON.parse(new TextDecoder().decode(answer.body));
  } catch {
    return null;
  }
}

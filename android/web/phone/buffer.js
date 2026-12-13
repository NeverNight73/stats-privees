// Phone runtime: the few Node globals the shared code (server.js, src/) relies on.
// Buffer: only what store/media/net/server use (from, concat, toString, isBuffer, alloc).
const enc = new TextEncoder();
const dec = new TextDecoder();
const toBinary = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return s;
};

export class PhoneBuffer extends Uint8Array {
  static from(value, encoding) {
    if (typeof value === 'string') {
      if (encoding === 'base64') {
        const bin = atob(value);
        const b = new PhoneBuffer(bin.length);
        for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
        return b;
      }
      if (encoding === 'ascii' || encoding === 'latin1' || encoding === 'binary') {
        const b = new PhoneBuffer(value.length);
        for (let i = 0; i < value.length; i++) b[i] = value.charCodeAt(i) & 0xff;
        return b;
      }
      const u = enc.encode(value);
      return new PhoneBuffer(u.buffer, u.byteOffset, u.byteLength);
    }
    if (value instanceof ArrayBuffer) return new PhoneBuffer(value.slice(0));
    if (ArrayBuffer.isView(value)) return new PhoneBuffer(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    if (Array.isArray(value)) return new PhoneBuffer(value);
    throw new TypeError('Buffer.from : type non pris en charge');
  }

  static concat(list) {
    const out = new PhoneBuffer(list.reduce((n, b) => n + b.length, 0));
    let at = 0;
    for (const b of list) {
      out.set(b, at);
      at += b.length;
    }
    return out;
  }

  static isBuffer(x) {
    return x instanceof PhoneBuffer;
  }

  static alloc(n) {
    return new PhoneBuffer(n);
  }

  static byteLength(s) {
    return enc.encode(String(s)).length;
  }

  toString(encoding = 'utf8', start = 0, end = this.length) {
    const part = this.subarray(start, end);
    if (encoding === 'base64') return btoa(toBinary(part));
    if (encoding === 'ascii' || encoding === 'latin1' || encoding === 'binary') return toBinary(part);
    return dec.decode(part);
  }
}

if (typeof globalThis.Buffer === 'undefined') globalThis.Buffer = PhoneBuffer;
if (typeof globalThis.process === 'undefined') {
  globalThis.process = { platform: 'android', env: {}, argv: [], version: 'phone', exitCode: 0, on() {}, exit() {} };
}

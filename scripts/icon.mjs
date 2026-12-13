// Draws the Stats Privées logo into a Windows .ico file: the textured shield of public/favicon.svg
// (drop shadow, bevelled rim lit from the top left, gradient body with fine diagonal hatching,
// embossed growth line, glossy red dot). Keep both in sync when the artwork changes.
// No dependencies: shaded per sample with 4×4 supersampling, small sizes as bitmaps, 256 px as PNG.
import { deflateSync } from 'node:zlib';

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];
const RING = hex('#111827');

/** Shield outline (28×28 grid), the path of favicon.svg flattened into a polygon. */
const SHIELD = (() => {
  const pts = [[14, 2.8], [23.6, 6.2], [23.6, 13.4]];
  const cubic = (p0, p1, p2, p3) => {
    for (let i = 1; i <= 24; i++) {
      const t = i / 24;
      const u = 1 - t;
      pts.push([0, 1].map((k) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]));
    }
  };
  cubic([23.6, 13.4], [23.6, 19.2], [19.6, 23.4], [14, 25.4]);
  cubic([14, 25.4], [8.4, 23.4], [4.4, 19.2], [4.4, 13.4]);
  pts.push([4.4, 6.2]);
  return pts;
})();
function inShield(x, y) {
  let inside = false;
  for (let i = 0, j = SHIELD.length - 1; i < SHIELD.length; j = i++) {
    const [xi, yi] = SHIELD[i];
    const [xj, yj] = SHIELD[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** Inner plate: the shield scaled by 0.86 around (14, 14.1); the ring left around it is the bevel. */
const inPlate = (x, y) => inShield(14 + (x - 14) / 0.86, 14.1 + (y - 14.1) / 0.86);

/** Colour at t (0..1) along gradient stops [[offset, rgb], ...]. */
function ramp(stops, t) {
  t = Math.min(Math.max(t, 0), 1);
  for (let i = 1; i < stops.length; i++) {
    const [o1, c1] = stops[i];
    const [o0, c0] = stops[i - 1];
    if (t <= o1) {
      const k = (t - o0) / (o1 - o0 || 1);
      return c0.map((v, j) => v + (c1[j] - v) * k);
    }
  }
  return stops.at(-1)[1];
}
const RIM = [[0, hex('#6b7fa8')], [0.45, hex('#2a3550')], [1, hex('#0a0f1a')]];
const BODY = [[0, hex('#2c3a58')], [1, hex('#111827')]];
const DOT = [[0, hex('#ff8a7e')], [0.55, hex('#e0352b')], [1, hex('#9c1d17')]];

function distToSegment(x, y, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.min(Math.max(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy), 0), 1);
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}
const distToOutline = (x, y) => Math.min(...SHIELD.map((p, i) => distToSegment(x, y, p, SHIELD[(i + 1) % SHIELD.length])));
const LINE = [[8.6, 17.2], [12, 13.8], [15, 15.8], [19.2, 10.8]];
const nearLine = (x, y, w) => LINE.slice(1).some((p, i) => distToSegment(x, y, LINE[i], p) <= w / 2);

/** Premultiplied RGBA of one point of the 28×28 logo: layers painted bottom to top, like the SVG. */
function logoAt(x, y) {
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  const paint = (c, alpha = 1) => {
    r = c[0] * alpha + r * (1 - alpha);
    g = c[1] * alpha + g * (1 - alpha);
    b = c[2] * alpha + b * (1 - alpha);
    a = alpha + a * (1 - alpha);
  };
  if (x < 3.9 || x > 24.1 || y < 2.3 || y > 26.8) return [0, 0, 0, 0]; // outside the artwork
  if (inShield(x, y - 0.9)) paint(BLACK, 0.3); // drop shadow
  const inside = inShield(x, y);
  if (inside) paint(ramp(RIM, ((x - 4.4) / 19.2 + (y - 2.8) / 22.6) / 2)); // bevel, lit top left
  if (distToOutline(x, y) <= 0.3) paint(WHITE, 0.16); // hairline: keeps the edge visible on dark taskbars
  if (inPlate(x, y)) {
    paint(ramp(BODY, (y - 4.382) / 19.436));
    if (((((x + y) / Math.SQRT2) % 1.6) + 1.6) % 1.6 < 0.45) paint(WHITE, 0.07); // diagonal hatching
  }
  if (nearLine(x, y - 0.7, 2.3)) paint(BLACK, 0.4); // line emboss shadow
  if (nearLine(x, y, 2.3)) paint(WHITE);
  const d = Math.hypot(x - 19.4, y - 10.6);
  if (Math.hypot(x - 19.4, y - 11.3) <= 2.6) paint(BLACK, 0.35); // dot shadow
  if (d <= 2.6) paint(ramp(DOT, Math.hypot(x - 18.62, y - 9.56) / 3.9));
  if (d >= 2.05 && d <= 3.15) paint(RING);
  if (((x - 18.6) / 0.9) ** 2 + ((y - 9.7) / 0.6) ** 2 <= 1) paint(WHITE, 0.75); // glint
  return [r, g, b, a];
}

/** RGBA pixels (top-down, straight alpha) of the logo at `size`×`size`. */
export function renderIcon(size) {
  const out = Buffer.alloc(size * size * 4);
  const ss = size >= 128 ? 2 : 4; // large sizes already have pixels to spare
  const n = ss * ss;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const c = logoAt(((px + (sx + 0.5) / ss) * 28) / size, ((py + (sy + 0.5) / ss) * 28) / size);
          r += c[0];
          g += c[1];
          b += c[2];
          a += c[3];
        }
      }
      const i = (py * size + px) * 4;
      if (a > 0) {
        out[i] = Math.round(r / a);
        out[i + 1] = Math.round(g / a);
        out[i + 2] = Math.round(b / a);
      }
      out[i + 3] = Math.round((a / n) * 255);
    }
  }
  return out;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
export function encodePng(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}

/** 32-bit bitmap as stored inside an .ico (bottom-up BGRA + empty AND mask). */
function encodeDib(size, rgba) {
  const header = Buffer.alloc(40);
  const maskRow = Math.ceil(size / 32) * 4;
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(size * size * 4 + maskRow * size, 20);
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const s = (y * size + x) * 4;
      const d = ((size - 1 - y) * size + x) * 4;
      pixels[d] = rgba[s + 2];
      pixels[d + 1] = rgba[s + 1];
      pixels[d + 2] = rgba[s];
      pixels[d + 3] = rgba[s + 3];
    }
  }
  return Buffer.concat([header, pixels, Buffer.alloc(maskRow * size)]);
}

export function makeIco(sizes = [16, 20, 24, 32, 40, 48, 64, 256]) {
  const images = sizes.map((s) => (s >= 256 ? encodePng(s, renderIcon(s)) : encodeDib(s, renderIcon(s))));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  sizes.forEach((s, i) => {
    const e = 6 + i * 16;
    head[e] = s >= 256 ? 0 : s;
    head[e + 1] = s >= 256 ? 0 : s;
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(images[i].length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += images[i].length;
  });
  return Buffer.concat([head, ...images]);
}

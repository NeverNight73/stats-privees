// Draws the Statistique Réseaux logo ("constellation": linked points going up) into a Windows .ico
// file and into the PNGs of the Android app. Same artwork as public/favicon.svg and the brand mark
// of public/index.html: keep them in sync. No dependencies: supersampled shapes, small sizes as
// bitmaps, 256 px as PNG.
import { deflateSync } from 'node:zlib';

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const WHITE = [255, 255, 255];
const BLUE = hex('#8fa8ff');
const ORANGE = hex('#ffb547');
const BACK = [hex('#1d2b64'), hex('#0b1030')]; // top left to bottom right

function distToSegment(x, y, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.min(Math.max(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy), 0), 1);
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}
const nearPath = (x, y, pts, w) => pts.slice(1).some((p, i) => distToSegment(x, y, pts[i], p) <= w / 2);
const inCircle = (x, y, cx, cy, r) => Math.hypot(x - cx, y - cy) <= r;
/** 96×96 square with corners of radius 22. */
const inSquare = (x, y) => x >= 0 && x <= 96 && y >= 0 && y <= 96 && Math.hypot(Math.max(22 - x, x - 74, 0), Math.max(22 - y, y - 74, 0)) <= 22;

const MAIN = [[22, 70], [40, 46], [58, 58], [74, 26]];
const SIDE = [[[40, 46], [62, 24]], [[58, 58], [76, 70]]];
const DOTS = [[22, 70, 7, WHITE], [40, 46, 7, WHITE], [58, 58, 7, WHITE], [74, 26, 10, ORANGE], [62, 24, 4, BLUE], [76, 70, 4, BLUE]];

/** Premultiplied RGBA of one point of the 96×96 logo: layers painted bottom to top, like the SVG. */
function logoAt(x, y, background) {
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
  if (background && inSquare(x, y)) paint(BACK[0].map((v, i) => v + ((BACK[1][i] - v) * (x + y)) / 192));
  if (nearPath(x, y, MAIN, 5)) paint(BLUE);
  if (SIDE.some((p) => nearPath(x, y, p, 2.5))) paint(BLUE, 0.45);
  for (const [cx, cy, radius, color] of DOTS) if (inCircle(x, y, cx, cy, radius)) paint(color);
  return [r, g, b, a];
}

/** RGBA pixels (top-down, straight alpha) at `size`×`size`; without background: the network alone. */
export function renderIcon(size, { background = true } = {}) {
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
          const c = logoAt(((px + (sx + 0.5) / ss) * 96) / size, ((py + (sy + 0.5) / ss) * 96) / size, background);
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

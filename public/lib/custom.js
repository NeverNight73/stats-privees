/** Colour maths for the "Personnaliser" page: turn any chosen colour into readable theme colours. */

/** '#abc', 'abc123' → '#aabbcc', '#abc123'; null when it is not a colour code. */
export function normalizeHex(value) {
  const m = /^\s*#?([0-9a-f]{3}|[0-9a-f]{6})\s*$/i.exec(String(value ?? ''));
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return `#${h.toLowerCase()}`;
}

/** Hex or rgb()/rgba() → [r, g, b, alpha]; null when unknown. */
export function parseColor(value) {
  const hex = normalizeHex(value);
  if (hex) return [...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), 1];
  const m = /^\s*rgba?\(([^)]+)\)/i.exec(String(value ?? ''));
  if (!m) return null;
  const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  return [r, g, b, a].every(Number.isFinite) ? [r, g, b, a] : null;
}

const toHex = (rgb) => `#${rgb.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** `amount` of colour `a` laid over colour `b`. */
export function mix(a, b, amount) {
  const [x, y] = [parseColor(a), parseColor(b)];
  return toHex([0, 1, 2].map((i) => x[i] * amount + y[i] * (1 - amount)));
}

function luminance(color) {
  const [r, g, b] = parseColor(color)
    .slice(0, 3)
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The colour, pushed towards black or white only as far as needed to reach `ratio` on every background. */
export function readable(color, backgrounds, ratio) {
  const worst = (c) => Math.min(...backgrounds.map((bg) => contrast(c, bg)));
  const target = worst('#000000') > worst('#ffffff') ? '#000000' : '#ffffff';
  for (let step = 0; step <= 20; step++) {
    const c = mix(target, color, step / 20);
    if (worst(c) >= ratio) return c;
  }
  return target;
}

/** A fully saturated-enough colour for the hue slider (0-359). */
export function hueColor(hue) {
  const s = 0.72;
  const l = 0.5;
  const f = (n) => {
    const k = (n + hue / 30) % 12;
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return toHex([f(0), f(8), f(4)]);
}

/** Theme variables for a chosen accent on a given page (`paper`) and card (`panel`) colour. */
export function accentVars(color, { paper, panel }) {
  const wash = mix(color, panel, 0.14);
  const accent = readable(color, [panel, paper], 3);
  const btn = readable(color, ['#ffffff'], 4.5);
  return {
    accent,
    'accent-hover': mix(accent, panel, 0.85),
    'accent-ink': readable(color, [panel, paper, wash], 4.5),
    'accent-wash': wash,
    'btn-fill': btn,
    'btn-fill-hover': mix('#000000', btn, 0.12),
    'series-1': accent,
  };
}

// Formatting helpers in the interface language + HTML escaping (shared by the dashboard and tests).
import { t as tr, language, locale } from './i18n.js';

const cache = new Map();
function intl(key, make) {
  const id = `${locale()} ${key}`;
  if (!cache.has(id)) cache.set(id, make(locale()));
  return cache.get(id);
}
const nf = () => intl('n', (l) => new Intl.NumberFormat(l));
const nfCompact = () => intl('c', (l) => new Intl.NumberFormat(l, { notation: 'compact', maximumFractionDigits: 1 }));
const nfPct = (digits) => intl(`p${digits}`, (l) => new Intl.NumberFormat(l, { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits }));
const rtf = () => intl('r', () => new Intl.RelativeTimeFormat(language(), { numeric: 'auto' }));

export const DASH = '—';

export function full(n) {
  return n == null || !Number.isFinite(n) ? DASH : nf().format(Math.round(n));
}

/** Full digits under 10 000, compact above ("12,3 k", "528 M", "1,5 Md"). */
export function compact(n) {
  if (n == null || !Number.isFinite(n)) return DASH;
  return Math.abs(n) < 10000 ? nf().format(Math.round(n)) : nfCompact().format(n);
}

/**
 * Axis labels that stay distinct: same unit for every tick, as many decimals as the step needs.
 * (compact() alone turns 162 850 000 and 162 900 000 into the same "162,9 M".)
 */
export function axisLabels(ticks) {
  const max = Math.max(...ticks.map((t) => Math.abs(t)));
  if (max < 10000) return ticks.map((t) => nf().format(t));
  const [div, suffix] = max >= 1e9 ? [1e9, tr(' Md')] : max >= 1e6 ? [1e6, tr(' M')] : [1e3, tr(' k')];
  for (let d = 0; d <= 4; d++) {
    const f = new Intl.NumberFormat(locale(), { minimumFractionDigits: d, maximumFractionDigits: d });
    const labels = ticks.map((t) => (t === 0 ? '0' : f.format(t / div) + suffix));
    if (new Set(labels).size === labels.length) return labels;
  }
  return ticks.map((t) => nf().format(t));
}

export function signed(n, f = compact) {
  if (n == null || !Number.isFinite(n)) return DASH;
  if (n === 0) return '±0';
  return (n > 0 ? '+' : '−') + f(Math.abs(n));
}

export function pct(x, digits = 1) {
  return x == null || !Number.isFinite(x) ? DASH : nfPct(digits).format(x);
}

export function signedPct(x, digits = 1) {
  if (x == null || !Number.isFinite(x)) return DASH;
  if (x === 0) return tr('±0 %');
  return (x > 0 ? '+' : '−') + nfPct(digits).format(Math.abs(x));
}

export function relTime(iso, now = Date.now()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return DASH;
  const s = (t - now) / 1000;
  const abs = Math.abs(s);
  if (abs < 45) return s <= 0 ? tr("à l'instant") : tr('dans un instant');
  if (abs < 3600) return rtf().format(Math.round(s / 60), 'minute');
  if (abs < 86400) return rtf().format(Math.round(s / 3600), 'hour');
  if (abs < 86400 * 30) return rtf().format(Math.round(s / 86400), 'day');
  if (abs < 86400 * 365) return rtf().format(Math.round(s / (86400 * 30.4)), 'month');
  return rtf().format(Math.round(s / (86400 * 365)), 'year');
}

export function date(iso, opts = { day: 'numeric', month: 'short', year: 'numeric' }) {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString(locale(), opts) : DASH;
}

export function dateTime(iso) {
  const t = Date.parse(iso);
  return Number.isFinite(t)
    ? new Date(t).toLocaleString(locale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : DASH;
}

export function duration(sec) {
  if (sec == null || !Number.isFinite(sec)) return '';
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
}

/** Only http(s) links survive; anything else becomes "#". */
export function safeUrl(u) {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : '#';
  } catch {
    return '#';
  }
}

/** Value for <input type="datetime-local"> in local time. */
export function toLocalInput(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

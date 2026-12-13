// Parse the count strings YouTube shows ("528M subscribers", "1,016 videos").

const MULTIPLIERS = { K: 1e3, M: 1e6, B: 1e9 };

/**
 * @returns {{ value: number, approx: boolean } | null}
 *   approx is true when the source was abbreviated (K/M/B) and so rounded.
 */
export function parseCount(input) {
  if (input === null || input === undefined) return null;
  if (typeof input === 'number') return Number.isFinite(input) ? { value: Math.round(input), approx: false } : null;
  const s = String(input).trim();
  if (!s) return null;
  if (/^no\s/i.test(s)) return { value: 0, approx: false };
  const m = s.match(/(\d[\d,  ]*(?:\.\d+)?)\s?([KMB](?![a-z]))?/i);
  if (!m) return null;
  const raw = m[1].replace(/[,  ]/g, '');
  const suffix = m[2] ? m[2].toUpperCase() : null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  if (suffix) return { value: Math.round(n * MULTIPLIERS[suffix]), approx: true };
  return { value: Math.round(n), approx: false };
}

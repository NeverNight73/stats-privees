// Title and thumbnail changes of a video: what counts as a change, and what the views did
// around it. Pure computations, shared by the store (Node, phone) and the dashboard.

export const MAX_CHANGES = 20;
const HOUR = 3600000;
const DAY = 24 * HOUR;
/** Views/day is measured over up to this long before a change, and this long after it. */
export const BEFORE_MS = 2 * DAY;
export const AFTER_MS = 7 * DAY;
/** Shorter than this, a views/day figure means nothing. */
export const MIN_SPAN_MS = 6 * HOUR;

/** Stand-ins the readers use when a page gave no title. */
const PLACEHOLDERS = new Set(['(sans description)', 'Sans titre']);
const clean = (s) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();

/** Is `short` a cut copy of `long`? (ellipsis, or a cut in the middle of a word) */
function isCut(short, long) {
  const stem = short.replace(/(…|\.{3})$/, '').trimEnd();
  if (!stem || !long.startsWith(stem) || long.length <= stem.length) return false;
  if (stem !== short) return true;
  return /[\p{L}\p{N}]/u.test(stem.at(-1)) && /[\p{L}\p{N}]/u.test(long[stem.length]);
}

/**
 * Compare the stored title with the one just read.
 * @returns {{ title: string, changed: boolean }} title = the one to keep.
 */
export function compareTitles(previous, next) {
  const a = clean(previous);
  const b = clean(next);
  if (!b || PLACEHOLDERS.has(b)) return { title: a ? previous : String(next ?? ''), changed: false };
  if (!a || PLACEHOLDERS.has(a) || a === b) return { title: next, changed: false };
  if (isCut(b, a)) return { title: previous, changed: false }; // badly read this time
  if (isCut(a, b)) return { title: next, changed: false }; // badly read last time
  return { title: next, changed: true };
}

/** Views per day between two readings {t, views}, or null when too close or unknown. */
export function viewRate(from, to) {
  if (from?.views == null || to?.views == null) return null;
  const span = Date.parse(to.t) - Date.parse(from.t);
  if (!(span >= MIN_SPAN_MS)) return null;
  return Math.max(0, to.views - from.views) / (span / DAY);
}

/** Views/day over the readings of the 2 days before `t`. Kept with the change: history gets trimmed. */
export function rateBefore(history, t) {
  const end = Date.parse(t);
  const points = (history ?? []).filter((p) => p.views != null && Date.parse(p.t) < end && Date.parse(p.t) >= end - BEFORE_MS);
  return viewRate(points[0], points.at(-1));
}

/**
 * Each change of a video with the views/day before and after it, newest first.
 * "After" runs from the change to 7 days later, or to the next change if it comes first.
 * @returns {{t:string, kind:'title'|'thumb', from:string|null, to:string|null, before:number|null, after:number|null, ratio:number|null}[]}
 */
export function changeEffects(video) {
  const changes = [...(video?.changes ?? [])].sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  const history = (video?.history ?? []).filter((p) => p.views != null);
  return changes
    .map((c) => {
      const start = Date.parse(c.t);
      // title and thumbnail changed in the same reading share one "after" period
      const next = changes.find((x) => Date.parse(x.t) > start);
      const nextMs = next ? Date.parse(next.t) : Infinity;
      const limit = Math.min(start + AFTER_MS, nextMs);
      const later = history.filter((p) => Date.parse(p.t) > start && Date.parse(p.t) <= nextMs);
      let end = later.filter((p) => Date.parse(p.t) <= limit).at(-1);
      // the next change keeps its own view count: exact even once the history is trimmed
      if (next && nextMs === limit && next.views != null) end = next;
      // readings of that week no longer kept: average since the change
      end ??= later.at(-1);
      const after = viewRate({ t: c.t, views: c.views }, end);
      const before = c.before ?? null;
      return { t: c.t, kind: c.kind, from: c.from, to: c.to, before, after, ratio: before && after != null ? after / before : null };
    })
    .reverse();
}

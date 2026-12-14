// Dependency-free SVG charts: line (with crosshair tooltip), columns (per-bar tooltip), sparkline.
// Colors come from CSS classes (.s1 … .s8 set --c), so light/dark themes swap in CSS only.
import { esc, axisLabels } from './format.js';
import { t as tr, locale } from './i18n.js';

const NS = 'http://www.w3.org/2000/svg';
const HOUR = 3600000;
const DAY = 24 * HOUR;

function svgEl(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) e.setAttribute(k, String(v));
  if (parent) parent.appendChild(e);
  return e;
}

/** Round axis bounds and ticks to clean steps (1, 2, 5 × 10^n). */
export function niceScale(min, max, count = 5, integer = true) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { lo: 0, hi: 1, ticks: [0, 1] };
  if (min === max) {
    const pad = Math.abs(min) * 0.02 || 1;
    min -= pad;
    max += pad;
  }
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  let step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  if (integer) step = Math.max(1, Math.round(step));
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let i = 0; lo + i * step <= hi + step / 2; i++) ticks.push(+(lo + i * step).toPrecision(12));
  return { lo, hi: hi === lo ? lo + step : hi, ticks };
}

function timeTicks(t0, t1, width) {
  const span = t1 - t0;
  const max = Math.max(2, Math.floor(width / 84));
  const steps = [HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY, 14 * DAY, 30 * DAY, 61 * DAY, 91 * DAY, 182 * DAY, 365 * DAY];
  const step = steps.find((s) => span / s <= max) ?? 365 * DAY;
  const out = [];
  let t;
  if (step >= DAY) {
    const d = new Date(t0);
    d.setHours(0, 0, 0, 0);
    t = d.getTime();
    if (t < t0) t += DAY;
    const days = Math.round(step / DAY);
    for (; t <= t1; ) {
      out.push(t);
      const n = new Date(t);
      n.setDate(n.getDate() + days); // DST-safe
      t = n.getTime();
    }
  } else {
    t = Math.ceil(t0 / step) * step;
    for (; t <= t1; t += step) out.push(t);
  }
  const fmt =
    step < DAY
      ? (x) => new Date(x).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })
      : span > 300 * DAY
        ? (x) => new Date(x).toLocaleDateString(locale(), { month: 'short', year: '2-digit' })
        : (x) => new Date(x).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
  return out.map((x) => ({ t: x, label: fmt(x) }));
}

/** Re-draw whenever the container width changes. */
function mount(el, draw) {
  el.__ro?.disconnect();
  let lastW = 0;
  const run = () => {
    const w = Math.floor(el.clientWidth);
    if (w > 0 && w !== lastW) {
      lastW = w;
      draw(w);
    }
  };
  const ro = new ResizeObserver(run);
  ro.observe(el);
  el.__ro = ro;
  run();
}

function placeTip(el, tip, x, y) {
  tip.hidden = false;
  const w = tip.offsetWidth;
  const max = el.clientWidth - w - 4;
  let left = x + 14;
  if (left > max) left = Math.max(4, x - w - 14);
  tip.style.left = `${left}px`;
  tip.style.top = `${Math.max(0, y)}px`;
}

function nearest(points, t) {
  let best = null;
  let bestD = Infinity;
  for (const p of points) {
    const d = Math.abs(p.t - t);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

const labelWidth = (s) => s.length * 6.6 + 4;
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
/** Tooltip lines for the notes pinned on a given day (or close to the pointer). */
const notesHtml = (list) => list.map((m) => `<div class="tip-note">${esc(m.text)}</div>`).join('');

/** Format ticks with the caller's formatter (gets the step too); fall back if labels collide. */
function formatTicks(scale, yFormat) {
  const step = scale.ticks.length > 1 ? scale.ticks[1] - scale.ticks[0] : 1;
  const labels = scale.ticks.map((v) => yFormat(v, step));
  return new Set(labels).size === labels.length ? labels : axisLabels(scale.ticks);
}

/**
 * @param {HTMLElement} el
 * @param {object} o
 * @param {{name:string, slot:number, points:{t:number,v:number}[]}[]} o.series
 * @param {(v:number)=>string} o.yFormat  axis ticks
 * @param {(v:number, p:object)=>string} o.tipFormat  tooltip values
 * @param {{t:number, text:string}[]} [o.marks]  notes drawn as vertical markers, shown in the tooltip
 */
export function lineChart(el, o) {
  const { series, height = 260, yFormat, tipFormat = yFormat, integer = true, ariaLabel = '', endLabels = false, area = true, marks = [] } = o;
  el.classList.add('chart');
  mount(el, (W) => {
    el.replaceChildren();
    const all = series.flatMap((s) => s.points);
    if (!all.length) {
      el.innerHTML = `<p class="chart-empty">${tr('Pas encore de données sur cette période.')}</p>`;
      return;
    }
    let t0 = Math.min(...all.map((p) => p.t));
    let t1 = Math.max(...all.map((p) => p.t));
    if (t1 - t0 < HOUR) {
      t0 -= 12 * HOUR;
      t1 += 12 * HOUR;
    }
    const y = niceScale(Math.min(...all.map((p) => p.v)), Math.max(...all.map((p) => p.v)), height < 200 ? 3 : 5, integer);
    const tickLabels = formatTicks(y, yFormat);
    const ML = Math.max(...tickLabels.map(labelWidth)) + 10;
    const endText = endLabels ? series.map((s) => (s.points.length ? s.name : '')) : [];
    const MR = endLabels ? Math.min(140, Math.max(...endText.map(labelWidth)) + 18) : 14;
    const MT = 10;
    const MB = 26;
    const iw = Math.max(40, W - ML - MR);
    const ih = height - MT - MB;
    const sx = (t) => ML + ((t - t0) / (t1 - t0)) * iw;
    const sy = (v) => MT + ih - ((v - y.lo) / (y.hi - y.lo)) * ih;

    const svg = svgEl('svg', { width: W, height, viewBox: `0 0 ${W} ${height}`, role: 'img', 'aria-label': ariaLabel, tabindex: 0, class: 'chart-svg' }, el);
    y.ticks.forEach((v, i) => {
      const yy = Math.round(sy(v)) + 0.5;
      svgEl('line', { x1: ML, x2: ML + iw, y1: yy, y2: yy, class: i === 0 ? 'axis' : 'grid' }, svg);
      svgEl('text', { x: ML - 8, y: yy, class: 'tick', 'text-anchor': 'end', 'dominant-baseline': 'middle' }, svg).textContent = tickLabels[i];
    });
    let lastRight = -Infinity;
    for (const tk of timeTicks(t0, t1, iw)) {
      const xx = sx(tk.t);
      const w = labelWidth(tk.label);
      if (xx - w / 2 < lastRight + 6 || xx + w / 2 > W) continue;
      lastRight = xx + w / 2;
      svgEl('text', { x: xx, y: MT + ih + 18, class: 'tick', 'text-anchor': 'middle' }, svg).textContent = tk.label;
    }

    const ends = [];
    for (const s of series) {
      if (!s.points.length) continue;
      const pts = s.points.map((p) => [sx(p.t), sy(p.v)]);
      const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');
      if (area && series.length === 1 && pts.length > 1) {
        svgEl('path', { d: `${d}L${pts[pts.length - 1][0].toFixed(1)} ${MT + ih}L${pts[0][0].toFixed(1)} ${MT + ih}Z`, class: `area s${s.slot}` }, svg);
      }
      svgEl('path', { d, class: `line s${s.slot}` }, svg);
      const last = pts[pts.length - 1];
      svgEl('circle', { cx: last[0], cy: last[1], r: 4, class: `dot s${s.slot}` }, svg);
      ends.push({ y: last[1], x: last[0], name: s.name });
    }
    if (endLabels && ends.length) {
      // Direct labels only when they do not collide; otherwise the legend carries identity.
      const ys = ends.map((e) => e.y).sort((a, b) => a - b);
      const clear = ys.every((v, i) => i === 0 || v - ys[i - 1] >= 14);
      if (clear) {
        for (const e of ends) {
          svgEl('text', { x: ML + iw + 10, y: e.y, class: 'end-label', 'dominant-baseline': 'middle' }, svg).textContent =
            e.name.length > 18 ? `${e.name.slice(0, 17)}…` : e.name;
        }
      }
    }

    const shownMarks = marks.filter((mk) => mk.t >= t0 && mk.t <= t1);
    for (const mk of shownMarks) {
      const xx = Math.round(sx(mk.t)) + 0.5;
      svgEl('line', { x1: xx, x2: xx, y1: MT + 6, y2: MT + ih, class: 'mark-line' }, svg);
      svgEl('circle', { cx: xx, cy: MT + 4, r: 4, class: 'mark-dot' }, svg);
    }

    // Hover / keyboard layer.
    const cross = svgEl('line', { y1: MT, y2: MT + ih, class: 'crosshair', visibility: 'hidden' }, svg);
    const hoverDots = series.map((s) => svgEl('circle', { r: 5, class: `dot hover s${s.slot}`, visibility: 'hidden' }, svg));
    const hit = svgEl('rect', { x: ML, y: 0, width: iw, height: MT + ih, class: 'hit' }, svg);
    const tip = document.createElement('div');
    tip.className = 'tip';
    tip.hidden = true;
    el.appendChild(tip);
    const times = [...new Set(all.map((p) => p.t))].sort((a, b) => a - b);
    let idx = times.length - 1;

    function show(t, pointerX = null) {
      const near = series.map((s) => nearest(s.points, t));
      const ref = nearest(near.filter(Boolean), t);
      if (!ref) return;
      const cx = sx(ref.t);
      cross.setAttribute('x1', cx);
      cross.setAttribute('x2', cx);
      cross.setAttribute('visibility', 'visible');
      near.forEach((p, i) => {
        const dot = hoverDots[i];
        if (!p) return dot.setAttribute('visibility', 'hidden');
        dot.setAttribute('cx', sx(p.t));
        dot.setAttribute('cy', sy(p.v));
        dot.setAttribute('visibility', 'visible');
      });
      const rows = near
        .map((p, i) => ({ p, s: series[i] }))
        .filter((r) => r.p)
        .sort((a, b) => b.p.v - a.p.v)
        .map(
          ({ p, s }) =>
            `<div class="tip-row">${series.length > 1 ? `<span class="key s${s.slot}"></span>` : ''}<span class="tip-name">${esc(s.name)}</span><b>${esc(tipFormat(p.v, p))}</b></div>`,
        )
        .join('');
      const when = new Date(ref.t).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      const pinned = shownMarks.filter((mk) => sameDay(mk.t, ref.t) || (pointerX !== null && Math.abs(sx(mk.t) - pointerX) <= 8));
      tip.innerHTML = `<div class="tip-date">${esc(when)}</div>${rows}${notesHtml(pinned)}`;
      placeTip(el, tip, cx, MT);
    }
    function hide() {
      tip.hidden = true;
      cross.setAttribute('visibility', 'hidden');
      hoverDots.forEach((d) => d.setAttribute('visibility', 'hidden'));
    }
    hit.addEventListener('pointermove', (e) => {
      const r = svg.getBoundingClientRect();
      // the Personnaliser page can enlarge the content: screen pixels are then not chart pixels
      const x = (e.clientX - r.left) / (r.width / svg.width.baseVal.value || 1);
      show(t0 + ((x - ML) / iw) * (t1 - t0), x);
    });
    hit.addEventListener('pointerleave', hide);
    svg.addEventListener('blur', hide);
    svg.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        idx = Math.min(times.length - 1, Math.max(0, idx + (e.key === 'ArrowRight' ? 1 : -1)));
        show(times[idx]);
        e.preventDefault();
      } else if (e.key === 'Escape') hide();
    });
    svg.addEventListener('focus', () => show(times[idx]));
  });
}

function barPath(x, w, yBase, yVal) {
  const h = Math.abs(yBase - yVal);
  const r = Math.min(4, w / 2, h);
  if (yVal <= yBase) {
    // positive: rounded top, square at baseline
    return `M${x} ${yBase}V${yVal + r}Q${x} ${yVal} ${x + r} ${yVal}H${x + w - r}Q${x + w} ${yVal} ${x + w} ${yVal + r}V${yBase}Z`;
  }
  return `M${x} ${yBase}V${yVal - r}Q${x} ${yVal} ${x + r} ${yVal}H${x + w - r}Q${x + w} ${yVal} ${x + w} ${yVal - r}V${yBase}Z`;
}

/**
 * Columns from a zero baseline; negative values hang below (diverging color).
 * @param {{t:number, v:number}[]} o.points
 */
export function columnChart(el, o) {
  const {
    points,
    height = 170,
    yFormat,
    tipFormat = yFormat,
    ariaLabel = '',
    slot = 1,
    labelFormat,
    emptyText = tr('Il faut au moins deux jours de relevés pour voir les gains quotidiens.'),
    marks = [],
  } = o;
  el.classList.add('chart');
  mount(el, (W) => {
    el.replaceChildren();
    if (!points.length) {
      const p = document.createElement('p');
      p.className = 'chart-empty';
      p.textContent = emptyText;
      el.appendChild(p);
      return;
    }
    const vals = points.map((p) => p.v);
    const y = niceScale(Math.min(0, ...vals), Math.max(0, ...vals), 3, true);
    const tickLabels = formatTicks(y, yFormat);
    const ML = Math.max(...tickLabels.map(labelWidth)) + 10;
    const MR = 8;
    const MT = 8;
    const MB = 24;
    const iw = Math.max(40, W - ML - MR);
    const ih = height - MT - MB;
    const sy = (v) => MT + ih - ((v - y.lo) / (y.hi - y.lo)) * ih;
    const band = iw / points.length;
    const bw = Math.max(1, Math.min(24, band - 2));
    const svg = svgEl('svg', { width: W, height, viewBox: `0 0 ${W} ${height}`, role: 'img', 'aria-label': ariaLabel, tabindex: 0, class: 'chart-svg' }, el);
    y.ticks.forEach((v, i) => {
      const yy = Math.round(sy(v)) + 0.5;
      svgEl('line', { x1: ML, x2: ML + iw, y1: yy, y2: yy, class: v === 0 ? 'axis' : 'grid' }, svg);
      svgEl('text', { x: ML - 8, y: yy, class: 'tick', 'text-anchor': 'end', 'dominant-baseline': 'middle' }, svg).textContent = tickLabels[i];
    });
    const base = sy(0);
    const fmtDay = labelFormat ?? ((t) => new Date(t).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }));
    const every = Math.max(1, Math.ceil(70 / band));
    const tip = document.createElement('div');
    tip.className = 'tip';
    tip.hidden = true;
    const bars = [];
    points.forEach((p, i) => {
      const x = ML + i * band + (band - bw) / 2;
      const yv = sy(p.v);
      const g = svgEl('g', { class: 'col' }, svg);
      if (Math.abs(base - yv) >= 0.5) svgEl('path', { d: barPath(x, bw, base, yv), class: `bar s${slot}${p.v < 0 ? ' neg' : ''}` }, g);
      const dayNotes = marks.filter((mk) => sameDay(mk.t, p.t));
      if (dayNotes.length) svgEl('circle', { cx: x + bw / 2, cy: MT + 3, r: 3.5, class: 'mark-dot' }, g);
      const hit = svgEl('rect', { x: ML + i * band, y: MT, width: band, height: ih, class: 'hit' }, g);
      const showBar = () => {
        bars.forEach((b) => b.classList.remove('active'));
        g.classList.add('active');
        tip.innerHTML = `<div class="tip-date">${esc(new Date(p.t).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' }))}</div><div class="tip-row"><b>${esc(tipFormat(p.v, p))}</b></div>${notesHtml(dayNotes)}`;
        placeTip(el, tip, x + bw / 2, MT);
      };
      hit.addEventListener('pointerenter', showBar);
      bars.push(g);
      g.__show = showBar;
      if (i % every === 0 && points.length > 1) {
        svgEl('text', { x: x + bw / 2, y: MT + ih + 17, class: 'tick', 'text-anchor': 'middle' }, svg).textContent = fmtDay(p.t);
      }
    });
    el.appendChild(tip);
    let idx = points.length - 1;
    const hide = () => {
      tip.hidden = true;
      bars.forEach((b) => b.classList.remove('active'));
    };
    svg.addEventListener('pointerleave', hide);
    svg.addEventListener('blur', hide);
    svg.addEventListener('focus', () => bars[idx].__show());
    svg.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        idx = Math.min(bars.length - 1, Math.max(0, idx + (e.key === 'ArrowRight' ? 1 : -1)));
        bars[idx].__show();
        e.preventDefault();
      } else if (e.key === 'Escape') hide();
    });
  });
}

/** Tiny trend line for cards (decorative: the numbers are printed next to it). */
export function sparkline(values, w = 112, h = 30) {
  const v = values.filter((x) => Number.isFinite(x));
  if (v.length < 2) return '';
  const min = Math.min(...v);
  const max = Math.max(...v);
  const pad = 3;
  const sx = (i) => pad + (i / (v.length - 1)) * (w - pad * 2);
  const sy = (x) => (max === min ? h / 2 : pad + (1 - (x - min) / (max - min)) * (h - pad * 2));
  const pts = v.map((x, i) => `${sx(i).toFixed(1)},${sy(x).toFixed(1)}`).join(' ');
  const lx = sx(v.length - 1).toFixed(1);
  const ly = sy(v[v.length - 1]).toFixed(1);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true" focusable="false"><polyline class="spark-line" points="${pts}"/><circle class="spark-end" cx="${lx}" cy="${ly}" r="3"/></svg>`;
}

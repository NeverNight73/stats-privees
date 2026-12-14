// "Image to share": followers and 7/30-day gains drawn on a canvas. Nothing here touches the page,
// so the whole file runs under Node for the tests.
import { t as tr, tn } from './i18n.js';
import * as F from './format.js';

const MAX_ROWS = 10;
const gainOf = (a, key) => a.summary?.deltas?.followers?.[key]?.abs ?? null;
const sum = (values) => {
  const known = values.filter((v) => v != null);
  return known.length ? known.reduce((s, v) => s + v, 0) : null;
};

/** What the image says, from account objects as the API returns them. Biggest accounts first. */
export function shareModel(accounts) {
  const rows = accounts
    .map((a) => ({
      name: a.name,
      platform: a.platform,
      followers: a.summary?.latest?.followers ?? null,
      approx: Boolean(a.summary?.latest?.followersApprox),
      d7: gainOf(a, 'd7'),
      d30: gainOf(a, 'd30'),
    }))
    .sort((x, y) => (y.followers ?? -1) - (x.followers ?? -1));
  return {
    rows: rows.slice(0, MAX_ROWS),
    hidden: Math.max(0, rows.length - MAX_ROWS),
    // totals cover every account, the hidden ones included
    total: rows.length > 1 ? { followers: sum(rows.map((r) => r.followers)), d7: sum(rows.map((r) => r.d7)), d30: sum(rows.map((r) => r.d30)), approx: rows.some((r) => r.approx) } : null,
  };
}

const cut = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/**
 * Draws `model` on `canvas` (sized here, 2x). `colors` holds paper, panel, rule, ink, ink3, up,
 * down; `labels` maps a platform to its name; `date` is the text under the title.
 */
export function drawShareImage(canvas, model, { colors, labels, date }) {
  const W = 1200;
  const rowH = 74;
  const count = model.rows.length + (model.total ? 1 : 0);
  const H = 300 + count * rowH + (model.hidden ? 34 : 0) + 80;
  canvas.width = W * 2;
  canvas.height = H * 2;
  const g = canvas.getContext('2d');
  g.scale(2, 2);
  const FIG = "Bahnschrift, 'DIN Alternate', 'Segoe UI', sans-serif";
  const TXT = "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif";
  const text = (value, x, y, font, color, align = 'left') => {
    g.font = font;
    g.fillStyle = color;
    g.textAlign = align;
    g.fillText(value, x, y);
  };
  const line = (y) => {
    g.strokeStyle = colors.rule;
    g.beginPath();
    g.moveTo(80, y);
    g.lineTo(W - 80, y);
    g.stroke();
  };
  g.fillStyle = colors.paper;
  g.fillRect(0, 0, W, H);
  g.fillStyle = colors.panel;
  g.beginPath();
  g.roundRect(40, 40, W - 80, H - 80, 18);
  g.fill();
  g.fillStyle = '#e0352b';
  g.beginPath();
  g.arc(92, 96, 8, 0, Math.PI * 2);
  g.fill();
  text(tr('Mes abonnés'), 112, 106, `700 30px ${TXT}`, colors.ink);
  text(date, 84, 142, `400 18px ${TXT}`, colors.ink3);
  const columns = [700, 910, W - 84];
  [tr('Abonnés'), tr('En 7 jours'), tr('En 30 jours')].forEach((label, i) => text(label, columns[i], 210, `400 16px ${TXT}`, colors.ink3, 'right'));
  line(228);

  const figures = (r, y) => {
    const followers = r.followers == null ? F.DASH : `${r.approx ? '≈ ' : ''}${F.full(r.followers)}`;
    text(followers, columns[0], y, `600 32px ${FIG}`, colors.ink, 'right');
    [r.d7, r.d30].forEach((gain, i) => {
      const color = !gain ? colors.ink3 : gain > 0 ? colors.up : colors.down;
      text(gain == null ? F.DASH : F.signed(gain, F.full), columns[i + 1], y, `600 32px ${FIG}`, color, 'right');
    });
  };
  model.rows.forEach((r, i) => {
    const y = 272 + i * rowH;
    text(cut(r.name, 30), 84, y, `600 22px ${TXT}`, colors.ink);
    text(labels[r.platform] ?? r.platform, 84, y + 25, `400 16px ${TXT}`, colors.ink3);
    figures(r, y + 8);
  });
  let y = 272 + model.rows.length * rowH;
  if (model.hidden) {
    text(tn(model.hidden, '+ {n} autre compte', '+ {n} autres comptes'), 84, y - 12, `400 16px ${TXT}`, colors.ink3);
    y += 34;
  }
  if (model.total) {
    line(y - 30);
    text(tr('Total'), 84, y + 8, `700 22px ${TXT}`, colors.ink);
    figures(model.total, y + 8);
  }
  text('Statistique Réseaux', 84, H - 60, `400 14px ${TXT}`, colors.ink3);
  return canvas;
}

/** Monday 00:00 of the week of `now`, local time. */
export function weekStart(now = Date.now()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

/** Weekly publishing goal: videos published since Monday, against `perWeek`. */
export function weekProgress(videos, perWeek, now = Date.now()) {
  const from = weekStart(now);
  const done = videos.filter((v) => {
    const t = Date.parse(v.published);
    return t >= from && t <= now;
  }).length;
  return { done, perWeek, left: Math.max(0, perWeek - done), pct: perWeek > 0 ? Math.min(1, done / perWeek) : 0, reached: perWeek > 0 && done >= perWeek };
}

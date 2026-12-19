// HTML of the « Bilan annuel » page (figures from yearly.js). No style="" attributes: the CSP forbids them.
import { t as tr } from './i18n.js';
import * as F from './format.js';
import { icon } from './icons.js';
import { followersOnly } from './metrics.js';

const REASONS = {
  tracking: tr('le suivi a commencé en cours d’année'),
  keepDays: tr('les anciens relevés ont été effacés (réglage « Durée de l’historique »)'),
  gap: tr('il manque des relevés en début d’année'),
};
const SCOPES = { mine: tr('Mes comptes'), all: tr('Tous les comptes hors concurrents'), rival: tr('Concurrents') };

const format = (value, kind) => (kind === 'signed' ? F.signed(value, F.full) : F.compact(value));

/** A big figure; mountYearly() counts it up from zero. */
function figure(value, kind) {
  if (value == null) return `<span class="fig">${F.DASH}</span>`;
  return `<span class="fig" data-count="${Number(value)}" data-fmt="${kind}">${format(value, kind)}</span>`;
}

const card = (cls, iconName, label, body) => `<article class="panel year-card ${cls}"><h2>${icon(iconName, 16)}<span>${label}</span></h2>${body}</article>`;

function monthsChart(months) {
  const max = Math.max(1, ...months.map((m) => Math.abs(m.gain ?? 0)));
  const hasLoss = months.some((m) => m.gain < 0);
  const base = hasLoss ? 60 : 110;
  const reach = hasLoss ? 50 : 100;
  const bars = months
    .map((m, i) => {
      const h = m.gain ? Math.max(2, (Math.abs(m.gain) / max) * reach) : 0;
      const y = m.gain < 0 ? base : base - h;
      const tip = tr('{month} : {value}', { month: m.name, value: m.gain == null ? tr('pas de mesure') : tr('{n} abonnés', { n: F.signed(m.gain, F.full) }) });
      return `<g><title>${F.esc(tip)}</title><rect class="year-bar${m.gain < 0 ? ' neg' : ''}" x="${i * 30 + 5}" y="${y.toFixed(1)}" width="20" height="${h.toFixed(1)}" rx="3"/><text x="${i * 30 + 15}" y="126">${m.name[0].toUpperCase()}</text></g>`;
    })
    .join('');
  const label = months
    .filter((m) => m.gain != null)
    .map((m) => `${m.name} ${F.signed(m.gain, F.full)}`)
    .join(', ');
  return `<svg class="year-chart" viewBox="0 0 360 132" role="img" aria-label="${F.esc(tr('Abonnés gagnés par mois : {list}', { list: label || tr('pas de mesure') }))}"><line x1="0" x2="360" y1="${base}" y2="${base}"/>${bars}</svg>`;
}

function accountsList(accounts) {
  return `<ul class="year-accounts">${accounts
    .map(
      (a) => `<li><a href="#/compte/${F.esc(encodeURIComponent(a.id))}">${icon(a.platform, 14)}<span>${F.esc(a.name)}</span></a>
      <span class="year-gain">${F.signed(a.gain, F.full)}<small>${a.pct == null ? '' : F.signedPct(a.pct)}${a.reasons.length ? ` ${a.since ? tr('depuis le {date}', { date: F.date(a.since, { day: 'numeric', month: 'short' }) }) : tr('depuis le début du suivi')}` : ''}</small></span></li>`,
    )
    .join('')}</ul>`;
}

/**
 * @param review result of yearlyReview()
 * @param {{years?:number[], base?:string}} options years offered as links (`${base}/${year}`)
 */
export function yearlyHtml(review, { years = [], base = '#/annee' } = {}) {
  const picker =
    years.length > 1
      ? `<nav class="seg year-picker" aria-label="${tr('Année')}">${years.map((y) => `<a href="${F.esc(base)}/${Number(y)}"${y === review.year ? ' aria-current="page"' : ''}>${Number(y)}</a>`).join('')}</nav>`
      : '';
  const kind = review.partial ? tr('Bilan partiel') : tr('Bilan annuel');
  const period = review.ongoing ? tr('Année en cours, chiffres au {date}.', { date: F.date(review.until) }) : tr('Année complète.');
  const head = `<header class="page-head"><div><h1>${kind} ${Number(review.year)}</h1><p class="lede">${SCOPES[review.scope]}. ${review.empty ? '' : period}</p></div>${picker}</header>`;
  if (review.empty) return `<div class="yearly">${head}<p class="panel muted">${tr('Aucun relevé ni vidéo pour {year}.', { year: Number(review.year) })}</p></div>`;

  const why = review.partial
    ? `<p class="year-partial" role="note">${icon('info', 16)}<span>${tr('Bilan partiel : {reasons}.', { reasons: review.reasons.map((r) => REASONS[r]).join(tr(' ; ')) })}${review.since ? tr(' Premiers chiffres le {date}.', { date: F.date(review.since) }) : ''}</span></p>`
    : '';
  const t = review.totals;
  const best = review.bestMonth;
  const video = review.bestVideo;
  // Only followers-only accounts (Twitch, Bluesky...): there are no videos to count.
  const videos = !review.accounts.every((a) => followersOnly(a.platform));

  return `<div class="yearly">${head}${why}
  <div class="year-grid">
    ${card('year-hero', 'users', tr('Abonnés gagnés'), `<p class="year-big">${figure(t.followers, 'signed')}</p>`)}
    ${!videos ? '' : card('', 'film', tr('Vidéos publiées'), `<p class="year-big">${figure(t.videos, 'compact')}</p><p class="year-sub">${tr('Vidéos connues de l’app.')}</p>`)}
    ${!videos ? '' : card('', 'eye', tr('Vues de ces vidéos'), `<p class="year-big">${figure(t.videoViews, 'compact')}</p><p class="year-sub">${tr('Total à ce jour.')}</p>`)}
    ${card(
      'year-wide',
      'trend',
      tr('Meilleur mois'),
      `<p class="year-mid">${best ? `${best.name} <span class="txt-up">${F.signed(best.gain, F.full)}</span>` : F.DASH}</p>${monthsChart(review.months)}`,
    )}
    ${!videos ? '' : card(
      'year-wide',
      'rocket',
      tr('Meilleure vidéo'),
      video
        ? `<p class="year-video"><a href="${F.esc(F.safeUrl(video.url))}" target="_blank" rel="noopener noreferrer">${F.esc(video.title || tr('Sans titre'))}</a></p>
           <p class="year-big">${figure(video.views, 'compact')}</p><p class="year-sub">${tr('vues')} · ${F.esc(video.account)} · ${F.date(video.published)}</p>`
        : `<p class="year-sub">${tr('Aucune vidéo publiée cette année avec un nombre de vues connu.')}</p>`,
    )}
    ${card('year-wide', 'flag', tr('Compte par compte'), accountsList(review.accounts))}
  </div>
</div>`;
}

/** Counts the big figures up; does nothing when the system asks for less motion. */
export function mountYearly(root, { duration = 900 } = {}) {
  if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const items = [...root.querySelectorAll('[data-count]')];
  if (!items.length) return;
  let start = null;
  const frame = (now) => {
    start ??= now;
    const p = Math.min(1, (now - start) / duration);
    const eased = 1 - (1 - p) ** 3;
    for (const el of items) el.textContent = format(Math.round(Number(el.dataset.count) * eased), el.dataset.fmt);
    if (p < 1 && items[0].isConnected) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// HTML of the "title and thumbnail changes" panel (figures from changes.js).
// No style="" attributes: the page's security policy refuses them. Styles in changes.css.
import { t as tr } from './i18n.js';
import * as F from './format.js';
import { changeEffects } from './changes.js';

const SHOWN = 30;

const image = (name, label, portrait) =>
  name
    ? `<img class="thumb${portrait}" src="/media/${encodeURIComponent(name)}" alt="${label}" loading="lazy">`
    : `<span class="thumb${portrait}" role="img" aria-label="${tr('{label} indisponible', { label })}"></span>`;

function whatHtml(c, portrait) {
  if (c.kind === 'thumb') {
    return `<div class="change-thumbs">${image(c.from, tr('Ancienne miniature'), portrait)}<span aria-hidden="true">→</span>${image(c.to, tr('Nouvelle miniature'), portrait)}</div>`;
  }
  return `<p class="change-old"><span class="muted">${tr('Avant :')}</span> <s>${F.esc(c.from)}</s></p><p><span class="muted">${tr('Après :')}</span> ${F.esc(c.to)}</p>`;
}

const perDay = (n) => (n == null ? F.DASH : tr('{n} vues / jour', { n: F.compact(Math.round(n)) }));

function effectHtml(c) {
  const diff =
    c.ratio == null ? '' : ` <span class="chg ${c.ratio > 1 ? 'up' : c.ratio < 1 ? 'down' : ''}">${F.signedPct(c.ratio - 1, 0)}</span>`;
  return `<p class="change-effect"><span>${tr('Avant :')} <b>${perDay(c.before)}</b></span><span>${tr('Après :')} <b>${perDay(c.after)}</b>${diff}</span></p>`;
}

/**
 * Panel for an account (its videos) or for one followed video ([w], with w.history).
 * Empty string when there is no video at all.
 * @param {{ title: string, url: string, changes?: object[], history?: object[] }[]} videos
 */
export function changesPanelHtml(videos, { platform } = {}) {
  if (!videos?.length) return '';
  const all = videos
    .flatMap((v) => changeEffects(v).map((c) => ({ ...c, video: v })))
    .sort((a, b) => Date.parse(b.t) - Date.parse(a.t))
    .slice(0, SHOWN);
  const items = all
    .map((c) => {
      const v = c.video;
      const portrait = (v.platform ?? platform) === 'tiktok' ? ' portrait' : '';
      return `<li class="change">
        <p class="change-head"><span class="tag">${c.kind === 'thumb' ? tr('Miniature') : tr('Titre')}</span> <a class="vid-title" href="${F.esc(F.safeUrl(v.url))}" target="_blank" rel="noopener noreferrer">${F.esc(v.title || tr('Sans titre'))}</a> <span class="muted small">${F.dateTime(c.t)}</span></p>
        ${whatHtml(c, portrait)}
        ${effectHtml(c)}
      </li>`;
    })
    .join('');
  const body = all.length
    ? `<ol class="change-list">${items}</ol>`
    : `<p class="hint">${tr('Aucun changement repéré depuis le début du suivi. Les miniatures sont comparées une fois par jour, pendant les 30 jours qui suivent la publication.')}</p>`;
  return `<section class="panel" id="changes"><div class="panel-head"><h2>${tr('Titres et miniatures modifiés')}</h2></div>
    <p class="panel-note">${tr('Vues par jour dans les 2 jours avant et les 7 jours après le changement. Un lien, pas une preuve : une vidéo ralentit souvent d’elle-même en vieillissant.')}</p>${body}</section>`;
}

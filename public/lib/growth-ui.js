// HTML of the growth analyses shown on an account page (figures from growth.js).
import { t as tr, tn, locale } from './i18n.js';
import * as F from './format.js';
import { noteEffect, evergreenVideos, speedAtAge, publishingRhythm, followersPerVideo } from './growth.js';
import { accountRecords } from './records.js';

const title = (v) => `<a class="vid-title" href="${F.esc(F.safeUrl(v.url))}" target="_blank" rel="noopener noreferrer">${F.esc(v.title || tr('Sans titre'))}</a>`;
const signed = (n) => (n == null ? F.DASH : F.signed(n, F.full));
const panel = (id, heading, note, body) =>
  `<section class="panel" id="${id}"><div class="panel-head"><h2>${heading}</h2></div><p class="panel-note">${note}</p>${body}</section>`;
const table = (head, rows) =>
  `<div class="table-wrap"><table><thead><tr>${head.map((h, i) => `<th scope="col"${i ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="num"' : ''}>${c}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;

/** One line under each note: what changed the 7 days before and after it. */
export function noteEffectHtml(snaps, note, { reach, reachName }) {
  const r = noteEffect(snaps, note, { reach });
  // Twitch has no reach figure: followers only.
  const part = (label, x) =>
    reach
      ? tr('{label} : {followers} abonnés, {reach} {name}', { label, followers: signed(x.followers), reach: signed(x.reach), name: reachName })
      : tr('{label} : {followers} abonnés', { label, followers: signed(x.followers) });
  if (r.before.followers == null && !r.after?.followers) return '';
  const after = r.waitDays ? tr('7 jours après : dans {n} j', { n: r.waitDays }) : part(tr('7 jours après'), r.after);
  return `<span class="note-effect">${part(tr('7 jours avant'), r.before)} · ${after}</span>`;
}

function evergreenHtml(videos) {
  const { list } = evergreenVideos(videos);
  const body = list.length
    ? table(
        [tr('Vidéo'), tr('Publiée'), tr('Vues gagnées (7 j)'), tr('Part du gain')],
        list.map((g) => [title(g.video), F.date(g.video.published), signed(g.gain), tr('{n} %', { n: Math.round(g.share * 100) })]),
      )
    : `<p class="hint">${tr('Aucune vidéo de plus de 30 jours n’a gagné de vues ces 7 derniers jours, ou le suivi est trop récent.')}</p>`;
  return panel('evergreen', tr('Vieilles vidéos qui montent encore'), tr('Vidéos de plus de 30 jours qui gagnent toujours des vues. La part compare leur gain à celui de toutes tes vidéos.'), body);
}

function speedHtml(videos) {
  const rows = speedAtAge(videos).slice(0, 8);
  const cell = (a) => (a.views == null ? F.DASH : `${F.compact(a.views)}${a.ratio == null ? '' : ` <span class="muted small">×${a.ratio.toLocaleString(locale(), { maximumFractionDigits: 1 })}</span>`}`);
  const body = rows.length
    ? table([tr('Vidéo'), tr('À 1 h'), tr('À 24 h')], rows.map((r) => [title(r.video), cell(r.ages[0]), cell(r.ages[1])]))
    : `<p class="hint">${tr('Il faut que l’app tourne autour de la publication : les prochaines vidéos apparaîtront ici.')}</p>`;
  return panel('speed', tr('Vitesse au même âge'), tr('Vues 1 h et 24 h après la publication. ×2 = deux fois plus que tes autres vidéos au même âge (dès 2 autres mesurées).'), body);
}

function rhythmHtml(snaps, videos, all) {
  const r = publishingRhythm(snaps, all);
  const week = (x) => (x.gain == null ? F.DASH : `${tr('{n} abonnés', { n: signed(x.gain) })} <span class="muted small">${tr('({n} sem.)', { n: x.weeks })}</span>`);
  const days = (n) => (n == null ? F.DASH : tr('{n} j', { n }));
  const stats = `<dl class="strip">
    <div><dt>${tr('Plus longue pause')}</dt><dd><span class="fig">${days(r.longestPauseDays)}</span></dd></div>
    <div><dt>${tr('Depuis la dernière vidéo')}</dt><dd><span class="fig">${days(r.currentPauseDays)}</span></dd></div>
    <div><dt>${tr('Semaine avec vidéo')}</dt><dd><span class="fig">${week(r.withVideo)}</span></dd></div>
    <div><dt>${tr('Semaine sans vidéo')}</dt><dd><span class="fig">${week(r.without)}</span></dd></div>
  </dl>`;
  const gains = followersPerVideo(snaps, videos);
  const perVideo = gains.length
    ? `<h3 class="chart-sub">${tr('Abonnés gagnés après une publication (48 h)')}</h3>${table(
        [tr('Vidéo'), tr('Abonnés gagnés')],
        gains.map((g) => [`${title(g.video)}${g.shared ? ` <span class="tag">${tr('gain partagé')}</span>` : ''}`, signed(g.gain)]),
      )}`
    : '';
  return panel('rhythm', tr('Publication et abonnés'), tr('Un lien, pas une preuve : d’autres choses font bouger les abonnés. YouTube les arrondit.'), stats + perVideo);
}

/** The three panels, or nothing when the account has no videos. */
export function growthPanelsHtml(snaps, current, all) {
  if (!all.length) return '';
  return evergreenHtml(current) + speedHtml(current) + rhythmHtml(snaps, current, all);
}

/** Panel « Records » of an account; empty until there is something to show. */
export function recordsPanelHtml(snaps, videos) {
  const r = accountRecords(snaps, videos);
  const cell = (label, value, note) => `<div><dt>${label}</dt><dd><span class="fig">${value}</span><span class="sub">${note}</span></dd></div>`;
  const cells = [
    r.day && cell(tr('Meilleure journée'), tr('{n} abonnés', { n: F.signed(r.day.gain, F.full) }), F.date(r.day.t)),
    r.week && cell(tr('Meilleurs 7 jours'), tr('{n} abonnés', { n: F.signed(r.week.gain, F.full) }), tr('jusqu’au {date}', { date: F.date(r.week.t) })),
    r.video && cell(tr('Vidéo la plus vue'), tr('{n} vues', { n: F.compact(r.video.views) }), title(r.video.video)),
    r.fastest && cell(tr('Démarrage le plus rapide'), tr('{n} vues en 24 h', { n: F.compact(r.fastest.views) }), title(r.fastest.video)),
  ].filter(Boolean);
  return cells.length ? panel('records', tr('Records'), tr('Tes meilleurs chiffres depuis le début du suivi.'), `<dl class="strip records">${cells.join('')}</dl>`) : '';
}

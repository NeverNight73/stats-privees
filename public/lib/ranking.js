// Ranking inside the groups « Mes comptes » and « Concurrents » (figures from /api/accounts).
import { t as tr, locale } from './i18n.js';
import * as F from './format.js';
import { icon } from './icons.js';

const GROUPS = { mine: tr('Mes comptes'), rival: tr('Concurrents') };
const PERIODS = { d7: tr('7 jours'), d30: tr('30 jours') };
let selected = 'd7';

const figures = (d) => (d ? { abs: d.abs, pct: d.pct, partial: Boolean(d.partial) } : null);

/**
 * One ranking per non-empty group, best follower gain of `period` first.
 * Accounts without a measurable gain come last, unranked. Equal gains share a rank.
 * @param {object[]} accounts as returned by GET /api/accounts
 */
export function rankGroups(accounts, period = 'd7') {
  return Object.entries(GROUPS)
    .map(([group, label]) => {
      const rows = accounts
        .filter((a) => a.group === group)
        .map((a) => ({
          id: a.id,
          name: a.name,
          platform: a.platform,
          followers: a.summary?.latest?.followers ?? null,
          d7: figures(a.summary?.deltas?.followers?.d7),
          d30: figures(a.summary?.deltas?.followers?.d30),
          rank: null,
        }))
        .sort((x, y) => (y[period]?.abs ?? -Infinity) - (x[period]?.abs ?? -Infinity) || String(x.name).localeCompare(String(y.name), locale()));
      rows.forEach((r, i) => {
        if (!r[period]) return;
        const prev = rows[i - 1];
        r.rank = prev && prev[period].abs === r[period].abs ? prev.rank : i + 1;
      });
      return { group, label, rows };
    })
    .filter((g) => g.rows.length);
}

function gainCell(d) {
  if (!d) return `<span class="muted">${F.DASH}</span>`;
  const cls = d.abs > 0 ? 'txt-up' : d.abs < 0 ? 'txt-down' : 'muted';
  const mark = d.partial ? `<span aria-label="${tr('suivi plus court que la période')}">*</span>` : '';
  return `<span class="rank-abs ${cls}">${F.signed(d.abs)}${mark}</span><span class="rank-pct">${F.signedPct(d.pct)}</span>`;
}

function groupHtml({ group, label, rows }) {
  const body = rows
    .map(
      (r) => `<tr${r.rank === 1 ? ' class="rank-first"' : ''}>
      <td class="rank-pos">${r.rank ?? F.DASH}</td>
      <th scope="row"><a href="#/compte/${F.esc(encodeURIComponent(r.id))}">${icon(['tiktok', 'twitch'].includes(r.platform) ? r.platform : 'youtube', 14)}<span>${F.esc(r.name)}</span></a><span class="rank-sub">${tr('{n} abonnés', { n: F.compact(r.followers) })}</span></th>
      <td class="num">${gainCell(r.d7)}</td>
      <td class="num">${gainCell(r.d30)}</td>
    </tr>`,
    )
    .join('');
  return `<div class="rank-group" data-rank-group="${group}">
    <h3>${label}</h3>
    <table class="rank-table">
      <thead><tr><th scope="col"><span class="sr-only">${tr('Rang')}</span></th><th scope="col">${tr('Compte')}</th><th scope="col" class="num">${tr('7 j')}</th><th scope="col" class="num">${tr('30 j')}</th></tr></thead>
      <tbody>${body}</tbody>
    </table>
  </div>`;
}

/** The panel, or '' when no account belongs to a group. */
export function rankingHtml(accounts, { period = selected } = {}) {
  const groups = rankGroups(accounts, period);
  if (!groups.length) return '';
  const partial = groups.some((g) => g.rows.some((r) => r.d7?.partial || r.d30?.partial));
  const toggle = Object.entries(PERIODS)
    .map(([k, l]) => `<button type="button" role="radio" data-rank-period="${k}" aria-checked="${k === period}">${l}</button>`)
    .join('');
  return `<section class="panel ranking" id="ranking">
    <div class="panel-head"><h2>${tr('Classement par groupe')}</h2><span class="spacer"></span><div class="seg" role="radiogroup" aria-label="${tr('Classer sur')}">${toggle}</div></div>
    <p class="panel-note">${tr('Abonnés gagnés. Le rang suit les {period}.', { period: PERIODS[period] })}</p>
    <div class="rank-groups">${groups.map(groupHtml).join('')}</div>
    ${partial ? `<p class="hint">${tr('* Suivi plus court que la période : gain compté depuis le premier relevé.')}</p>` : ''}
  </section>`;
}

/** Makes the 7 / 30 days switch work. Call after inserting rankingHtml() in `root`. */
export function mountRanking(root, accounts) {
  root.querySelector('#ranking')?.addEventListener('click', (e) => {
    const button = e.target.closest('[data-rank-period]');
    if (!button) return;
    selected = button.dataset.rankPeriod;
    e.currentTarget.outerHTML = rankingHtml(accounts);
    mountRanking(root, accounts);
    root.querySelector(`[data-rank-period="${selected}"]`)?.focus();
  });
}

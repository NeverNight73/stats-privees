// HTML of the video ideas notebook.
import * as F from './format.js';
import { icon } from './icons.js';

const row = (i, today) => {
  const late = !i.done && i.date && i.date < today;
  const when = i.date ? `<span class="note-date${late ? ' txt-down' : ''}">${i.date === today ? 'Aujourd’hui' : F.date(`${i.date}T12:00:00`)}</span>` : '';
  return `<li class="idea${i.done ? ' done' : ''}">
    <input type="checkbox" data-idea-done="${F.esc(i.id)}" ${i.done ? 'checked' : ''} aria-label="Marquer comme faite">
    <div class="note-body">${when}<span class="note-text">${F.esc(i.text)}</span></div>
    <button class="btn ghost icon" type="button" data-idea-del="${F.esc(i.id)}" title="Supprimer l’idée" aria-label="Supprimer l’idée">${icon('trash', 15)}</button>
  </li>`;
};

/** Ideas to do (dated first, soonest on top), then the finished ones. */
export function ideasHtml(ideas, today) {
  const rank = (i) => i.date ?? '9999';
  const todo = ideas.filter((i) => !i.done).sort((a, b) => rank(a).localeCompare(rank(b)));
  const done = ideas.filter((i) => i.done);
  const list = (items) => `<ul class="notes-list">${items.map((i) => row(i, today)).join('')}</ul>`;
  return `<section class="panel">
    <form class="note-form" id="idea-form" novalidate>
      <label class="sr-only" for="idea-text">Idée de vidéo</label>
      <input class="input note-input" id="idea-text" maxlength="500" placeholder="Une idée de vidéo…" autocomplete="off">
      <label class="sr-only" for="idea-date">Date prévue (facultatif)</label>
      <input class="input" type="date" id="idea-date" title="Date prévue (facultatif)">
      <button class="btn primary" type="submit">${icon('plus', 15)}Ajouter</button>
    </form>
    ${todo.length ? list(todo) : '<p class="hint">Aucune idée en attente. Ajoute la première ci-dessus ; avec une date, tu reçois un rappel ce jour-là.</p>'}
    ${done.length ? `<h3 class="chart-sub">Faites (${done.length})</h3>${list(done)}` : ''}
  </section>`;
}

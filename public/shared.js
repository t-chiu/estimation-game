import { api, h } from '/dom.js';
import { formatFactor, formatQuantity } from '/quantity.js';

export const fullNumber = (n) => (n >= 1e15 || n < 0.001 ? formatQuantity(n) : n.toLocaleString('en-US', { maximumFractionDigits: 6 }));

export const withUnit = (n, unit) => [h('span', { class: 'figure' }, fullNumber(n)), unit ? ` ${unit}` : null];

export const factorText = (factor) => (factor === null ? 'no answer' : formatFactor(factor));

export const multiplierText = (multiplier) => (multiplier === null ? '–' : formatFactor(multiplier));

export const pointsText = (points) => `${points.toFixed(1)} pts`;

const byQuestion = (rows) => {
  const sorted = [...rows].sort((x, y) => (x.factor ?? Infinity) - (y.factor ?? Infinity));
  let rank = 0;
  return sorted.map((row, i) => {
    if (i === 0 || row.factor !== sorted[i - 1].factor) rank = i + 1;
    return { ...row, rank };
  });
};

/**
 * @param {{ sort?: 'overall' | 'question', wide?: boolean, guesses?: boolean }} [options] sort 'question' orders by the revealed
 *   question's factor. wide shows both the question and overall columns, with labels. guesses adds each
 *   player's guess and drops the overall column.
 */
export function leaderboard(rows, { sort = 'overall', wide = false, guesses = false } = {}) {
  if (rows.length === 0) return h('p', { class: 'muted' }, 'Nobody has joined yet.');
  const question = sort === 'question';
  const showQuestion = question || (wide && rows.some((row) => row.factor !== null));
  const showOverall = !guesses && (wide || !question);
  const head = wide && h('li', { class: 'board-head', 'aria-hidden': 'true' },
    h('span', { class: 'rank' }),
    h('span', { class: 'who-name' }),
    guesses ? h('span', { class: 'guess' }, 'Guess') : null,
    showQuestion ? h('span', { class: 'this-q' }, 'This question') : null,
    showOverall ? h('span', { class: 'mult' }, 'Overall') : null,
    h('span', { class: 'pts' }, 'Points'),
  );
  return h('ol', { class: 'board' }, head, (question ? byQuestion(rows) : rows).map((row) => h('li', { class: row.you ? 'you' : '' },
    h('span', { class: 'num rank' }, row.rank),
    h('span', { class: 'who-name' }, row.username),
    guesses ? h('span', { class: 'num guess' }, row.guess === null ? '–' : formatQuantity(row.guess)) : null,
    showQuestion ? h('span', { class: `num this-q${question ? ' sorted' : ''}` }, factorText(row.factor)) : null,
    showOverall ? h('span', { class: `num mult${question ? '' : ' sorted'}` }, multiplierText(row.multiplier)) : null,
    h('span', { class: 'num pts' }, pointsText(row.points)),
  )));
}

export function guessToggle(on, onChange) {
  return h('div', { class: 'segments', role: 'group', 'aria-label': 'Show guesses' },
    h('button', { type: 'button', class: 'segment', 'aria-pressed': String(on), onclick: () => onChange(!on) }, 'Guesses'),
  );
}

export function sortToggle(sort, onChange) {
  const option = (value, label) => h('button', {
    type: 'button',
    class: 'segment',
    'aria-pressed': String(sort === value),
    onclick: () => sort !== value && onChange(value),
  }, label);
  return h('div', { class: 'segments', role: 'group', 'aria-label': 'Sort the leaderboard' },
    option('question', 'This question'),
    option('overall', 'Overall'),
  );
}

export function answerHero(question, { answer, note, color }) {
  const number = h('p', { class: 'hero-number num' }, withUnit(answer, question.unit));
  // Set through the CSSOM because the page's CSP blocks style attributes.
  number.style.setProperty('--figure-chars', fullNumber(answer).length);
  return h('section', { class: 'answer-hero', 'aria-label': 'Answer' },
    h('p', { class: 'count' }, 'Answer'),
    number,
    note ? h('p', { class: 'note' }, note) : null,
    color ? h('p', { class: 'color-text' }, color) : null,
  );
}

/**
 * Shows the game password form when a request was refused for lack of it.
 * @returns {boolean} whether the error was handled here
 */
export function showGate(root, err, onGranted) {
  if (err.status !== 401) return false;
  if (root.querySelector('.gate')) return true;
  const input = h('input', { type: 'password', autocomplete: 'off', 'aria-label': 'Game password', placeholder: 'Game password' });
  const error = h('p', { class: 'error', role: 'alert' });
  const button = h('button', { type: 'submit', class: 'primary' }, 'Enter');
  const form = h('form', {
    class: 'stack',
    onsubmit: async (event) => {
      event.preventDefault();
      button.disabled = true;
      error.textContent = '';
      try {
        await api('/api/access', { password: input.value });
        root.replaceChildren(h('p', { class: 'muted' }, 'Loading...'));
        await onGranted();
      } catch (e) {
        error.textContent = e.message;
        button.disabled = false;
      }
    },
  }, input, error, button);
  root.replaceChildren(h('main', { class: 'sheet narrow gate' },
    h('header', { class: 'masthead' }, h('h1', {}, 'Game password')),
    h('p', { class: 'lede' }, 'Ask the host for the password.'),
    form,
  ));
  input.focus();
  return true;
}

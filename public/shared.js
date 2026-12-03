import { h } from '/dom.js';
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
 * @param {{ sort?: 'overall' | 'question', wide?: boolean }} [options] sort 'question' orders by the revealed
 *   question's factor. wide shows both the question and overall columns, with labels.
 */
export function leaderboard(rows, { sort = 'overall', wide = false } = {}) {
  if (rows.length === 0) return h('p', { class: 'muted' }, 'Nobody has joined yet.');
  const question = sort === 'question';
  const showQuestion = question || (wide && rows.some((row) => row.factor !== null));
  const showOverall = wide || !question;
  const head = wide && h('li', { class: 'board-head', 'aria-hidden': 'true' },
    h('span', { class: 'rank' }),
    h('span', { class: 'who-name' }),
    showQuestion ? h('span', { class: 'this-q' }, 'This question') : null,
    h('span', { class: 'mult' }, 'Overall'),
    h('span', { class: 'pts' }, 'Points'),
  );
  return h('ol', { class: 'board' }, head, (question ? byQuestion(rows) : rows).map((row) => h('li', { class: row.you ? 'you' : '' },
    h('span', { class: 'num rank' }, row.rank),
    h('span', { class: 'who-name' }, row.username),
    showQuestion ? h('span', { class: `num this-q${question ? ' sorted' : ''}` }, factorText(row.factor)) : null,
    showOverall ? h('span', { class: `num mult${question ? '' : ' sorted'}` }, multiplierText(row.multiplier)) : null,
    h('span', { class: 'num pts' }, pointsText(row.points)),
  )));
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
  return h('section', { class: 'answer-hero', 'aria-label': 'Answer' },
    h('p', { class: 'count' }, 'Answer'),
    h('p', { class: 'hero-number num' }, withUnit(answer, question.unit)),
    note ? h('p', { class: 'note' }, note) : null,
    color ? h('p', { class: 'color-text' }, color) : null,
  );
}

import { h } from '/dom.js';
import { formatFactor, formatQuantity } from '/quantity.js';

export const fullNumber = (n) => (n >= 1e15 || n < 0.001 ? formatQuantity(n) : n.toLocaleString('en-US', { maximumFractionDigits: 6 }));

export const withUnit = (n, unit) => [h('span', { class: 'figure' }, fullNumber(n)), unit ? ` ${unit}` : null];

export const factorText = (factor) => (factor === null ? 'no answer' : formatFactor(factor));

export const multiplierText = (multiplier) => (multiplier === null ? '–' : formatFactor(multiplier));

export const pointsText = (points) => `${points.toFixed(1)} pts`;

/** @param {{ thisQuestion?: boolean, labels?: boolean }} [options] thisQuestion adds each player's factor on the revealed question */
export function leaderboard(rows, { thisQuestion = false, labels = false } = {}) {
  if (rows.length === 0) return h('p', { class: 'muted' }, 'Nobody has joined yet.');
  const head = labels && h('li', { class: 'board-head', 'aria-hidden': 'true' },
    h('span', { class: 'rank' }),
    h('span', { class: 'who-name' }),
    thisQuestion ? h('span', { class: 'this-q' }, 'This question') : null,
    h('span', { class: 'mult' }, 'Overall'),
    h('span', { class: 'pts' }, 'Points'),
  );
  return h('ol', { class: 'board' }, head, rows.map((row) => h('li', { class: row.you ? 'you' : '' },
    h('span', { class: 'num rank' }, row.rank),
    h('span', { class: 'who-name' }, row.username),
    thisQuestion ? h('span', { class: 'num this-q' }, factorText(row.factor)) : null,
    h('span', { class: 'num mult' }, multiplierText(row.multiplier)),
    h('span', { class: 'num pts' }, pointsText(row.points)),
  )));
}

export function answerHero(question, answer, note) {
  return h('section', { class: 'answer-hero', 'aria-label': 'Answer' },
    h('p', { class: 'count' }, 'Answer'),
    h('p', { class: 'hero-number num' }, withUnit(answer, question.unit)),
    note ? h('p', { class: 'note' }, note) : null,
  );
}

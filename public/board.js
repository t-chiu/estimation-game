import { api, h, live } from '/dom.js';
import { answerHero, guessToggle, leaderboard, showGate, sortToggle } from '/shared.js';

const root = document.getElementById('app');
let view = null;
let sort = 'overall';
let guesses = false;

const people = (n) => `${n} ${n === 1 ? 'player' : 'players'}`;

const joinHint = (v) => `${v.joinUrl ?? location.host}${v.gamePassword ? `, password ${v.gamePassword}` : ''} · `;

function stagePanel(v) {
  const q = v.question;
  if (v.stage === 'lobby') {
    return [
      h('p', { class: 'count' }, 'Join on your phone'),
      h('p', { class: 'join-url num' }, v.joinUrl ?? location.host),
      v.gamePassword ? h('p', { class: 'join-password' }, 'Password ', h('strong', { class: 'num' }, v.gamePassword)) : null,
      h('p', { class: 'lede' }, `${people(v.playing)} in. ${v.questionCount} questions coming up.`),
    ];
  }
  if (v.stage === 'finished') {
    return [h('p', { class: 'count' }, 'Final results'), h('p', { class: 'screen-prompt' }, 'That is the game. Thanks for playing.')];
  }
  return [
    h('p', { class: 'count' }, `Question ${q.number} of ${q.total}`),
    h('p', { class: 'screen-prompt' }, q.prompt, q.unit && !v.reveal ? h('span', { class: 'unit' }, ` (${q.unit})`) : null),
    v.reveal ? answerHero(q, v.reveal) : h('p', { class: 'lede waiting' }, 'Answer on your phone.'),
    h('p', { class: 'tally num' }, `${v.answered} of ${v.playing} answered`),
  ];
}

function render() {
  const v = view;
  document.title = `${v.title} leaderboard`;
  const lobby = v.stage === 'lobby';
  const revealed = v.stage === 'reveal';
  root.replaceChildren(
    h('header', { class: 'masthead' }, h('h1', {}, v.title), h('p', { class: 'who' }, lobby ? null : joinHint(v), people(v.playing))),
    h('div', { class: 'screen-grid' },
      h('main', { class: 'sheet stage-panel' }, ...stagePanel(v)),
      h('section', { class: 'sheet', 'aria-labelledby': 'board-title' },
        h('div', { class: 'board-title' },
          h('h2', { id: 'board-title' }, lobby ? 'In the room' : 'Leaderboard'),
          revealed ? h('div', { class: 'board-controls' },
            guessToggle(guesses, (next) => {
              guesses = next;
              render();
            }),
            sortToggle(sort, (next) => {
              sort = next;
              render();
            }),
          ) : null,
        ),
        lobby
          ? h('ul', { class: 'roster' }, v.leaderboard.map((row) => h('li', {}, row.username)))
          : leaderboard(v.leaderboard, { sort: revealed ? sort : 'overall', wide: true, guesses: revealed && guesses }),
      ),
    ),
  );
}

async function refresh() {
  try {
    const next = await api('/api/board');
    if (JSON.stringify(next) === JSON.stringify(view)) return;
    view = next;
    render();
  } catch (err) {
    if (showGate(root, err, refresh)) view = null;
    else if (!view) root.replaceChildren(h('p', { class: 'error' }, err.message));
  }
}

await refresh();
live(refresh);

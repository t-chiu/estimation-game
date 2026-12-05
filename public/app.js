import { api, h, live, ordinal, svg } from '/dom.js';
import { formatFactor, formatQuantity, parseQuantity } from '/quantity.js';
import { answerHero, fullNumber, leaderboard, multiplierText, pointsText, showGate, sortToggle, withUnit } from '/shared.js';

const MAGNITUDE_BUTTONS = ['thousand', 'million', 'billion', 'trillion'];
const TRAILING_MAGNITUDE = /\s*(thousand|million|billion|trillion)$/i;

const root = document.getElementById('app');
let view = null;
let sort = 'overall';

function render() {
  document.title = view.title;
  const screens = { join: renderJoin, lobby: renderLobby, question: renderQuestion, reveal: renderReveal, finished: renderFinished };
  const node = screens[view.stage](view);
  root.replaceChildren(node);
  node.querySelector('[data-autofocus]')?.focus();
}

function masthead(v) {
  return h('header', { class: 'masthead' },
    h('h1', {}, v.title),
    v.username ? h('p', { class: 'who' }, v.username) : null,
  );
}

const sheet = (v, ...children) => h('main', { class: 'sheet' },
  masthead(v),
  v.archived ? h('p', { class: 'muted' }, 'The host has taken you off the leaderboard.') : null,
  ...children,
);

const questionCount = (n) => `${n} ${n === 1 ? 'question' : 'questions'}`;

function renderJoin(v) {
  const input = h('input', {
    type: 'text', name: 'username', maxlength: '24', autocomplete: 'nickname',
    autocapitalize: 'words', placeholder: 'Your name', 'aria-label': 'Your name', 'data-autofocus': true,
  });
  const error = h('p', { class: 'error', role: 'alert' });
  const button = h('button', { type: 'submit', class: 'primary' }, 'Join');
  const form = h('form', {
    class: 'stack',
    onsubmit: async (event) => {
      event.preventDefault();
      button.disabled = true;
      error.textContent = '';
      try {
        view = await api('/api/join', { username: input.value });
        render();
      } catch (err) {
        error.textContent = err.message;
        button.disabled = false;
      }
    },
  }, input, error, button);
  return sheet(v,
    v.intro ? h('p', { class: 'lede' }, v.intro) : null,
    h('p', { class: 'count' }, questionCount(v.questionCount)),
    form,
    h('p', { class: 'muted' }, 'Already joined? Enter the same name to pick up where you left off.'),
  );
}

function renderLobby(v) {
  return sheet(v,
    h('p', { class: 'prompt' }, 'You are in.'),
    h('p', { class: 'lede waiting' }, `Waiting for the host to start. ${questionCount(v.questionCount)} coming up.`),
  );
}

function questionHead(q) {
  return [h('p', { class: 'count' }, `Question ${q.number} of ${q.total}`), h('p', { class: 'prompt' }, q.prompt)];
}

function renderQuestion(v) {
  const q = v.question;
  if (v.guess !== null) {
    return sheet(v,
      ...questionHead(q),
      h('dl', { class: 'compare' }, h('div', {}, h('dt', {}, 'Locked in'), h('dd', { class: 'num mine' }, withUnit(v.guess, q.unit)))),
      h('p', { class: 'lede waiting' }, 'Waiting for the host to reveal the answer.'),
      h('p', { class: 'count' }, `${v.answered} of ${v.playing} answered`),
    );
  }

  const input = h('input', {
    type: 'text', inputmode: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    placeholder: 'e.g. 3.5 million', 'aria-label': 'Your guess', 'aria-describedby': 'preview', 'data-autofocus': true,
  });
  const preview = h('p', { id: 'preview', class: 'preview', 'aria-live': 'polite' });
  const error = h('p', { class: 'error', role: 'alert' });
  const button = h('button', { type: 'submit', class: 'primary' });
  let busy = false;

  function update() {
    const parsed = parseQuantity(input.value);
    if (!input.value.trim()) preview.textContent = 'Type a number. 3.5 million and 365 x 24 both work.';
    else preview.textContent = parsed === null ? 'Cannot read that yet.' : `= ${fullNumber(parsed)}`;
    button.textContent = parsed === null ? 'Lock in your guess' : `Lock in ${formatQuantity(parsed)}`;
    button.disabled = busy || parsed === null;
  }

  const form = h('form', {
    class: 'stack',
    onsubmit: async (event) => {
      event.preventDefault();
      if (busy || parseQuantity(input.value) === null) return;
      busy = true;
      error.textContent = '';
      update();
      try {
        view = await api('/api/guess', { questionId: q.id, guess: input.value });
        render();
      } catch (err) {
        if (err.status === 409 || err.status === 401) return refresh();
        error.textContent = err.message;
        busy = false;
        update();
      }
    },
  },
    h('div', { class: 'guess-row' }, input, q.unit ? h('span', { class: 'unit' }, q.unit) : null),
    h('div', { class: 'chips' }, MAGNITUDE_BUTTONS.map((word) => h('button', {
      type: 'button',
      class: 'chip',
      onclick: () => {
        const number = input.value.replace(TRAILING_MAGNITUDE, '').trim() || '1';
        input.value = `${number} ${word}`;
        input.focus();
        update();
      },
    }, word))),
    preview,
    error,
    button,
    h('p', { class: 'muted' }, 'One guess. It locks when you send it.'),
  );
  input.addEventListener('input', update);
  update();

  return sheet(v, ...questionHead(q), form);
}

const verdict = (r) => (r.factor < 1.005 ? 'Spot on' : `${formatFactor(r.factor)} too ${r.guess > r.answer ? 'high' : 'low'}`);

function standingLine(s) {
  if (!s) return null;
  return h('p', { class: 'standing' }, `${ordinal(s.rank)} of ${s.of}, ${pointsText(s.points)}`);
}

function renderReveal(v) {
  const q = v.question;
  const r = v.result;
  const answered = r.guess !== null;
  return sheet(v,
    ...questionHead(q),
    answerHero(q, r),
    answered
      ? [
        h('dl', { class: 'compare' }, h('div', {}, h('dt', {}, 'Your guess'), h('dd', { class: 'num mine' }, withUnit(r.guess, q.unit)))),
        h('p', { class: 'verdict' }, verdict(r)),
        r.closerThan === null ? null : h('p', { class: 'count' }, `Closer than ${r.closerThan}% of the room.`),
        ruler(r.guess, r.answer),
      ]
      : h('p', { class: 'verdict' }, 'No answer from you. 0 for this one.'),
    h('h2', {}, 'Leaderboard'),
    standingLine(v.standing),
    sortToggle(sort, (next) => {
      sort = next;
      const top = window.scrollY;
      render();
      window.scrollTo(0, top);
    }),
    leaderboard(v.leaderboard, { sort }),
    h('p', { class: 'muted waiting' }, q.number < q.total ? 'The host will open the next question.' : 'The host will show the final results.'),
  );
}

function renderFinished(v) {
  const s = v.standing;
  return sheet(v,
    s ? h('section', { class: 'score' },
      h('p', { class: 'count' }, 'Final result'),
      h('p', { class: 'big num' }, pointsText(s.points)),
      h('p', { class: 'standing' }, `${ordinal(s.rank)} of ${s.of}, multiplier ${multiplierText(s.multiplier)}`),
    ) : null,
    h('h2', {}, 'Leaderboard'),
    leaderboard(v.leaderboard),
    h('h2', {}, 'Your answers'),
    h('ol', { class: 'answers' }, v.perQuestion.map((q) => h('li', {},
      h('p', { class: 'answer-prompt' }, q.prompt),
      h('p', { class: 'num answer-line' },
        h('span', { class: 'mine' }, q.guess === null ? 'No answer' : `You ${formatQuantity(q.guess)}`),
        h('span', {}, `Answer ${formatQuantity(q.answer)}`),
        q.guess === null ? null : h('strong', {}, verdict(q)),
      ),
    ))),
  );
}

function ruler(guess, answer) {
  const W = 320;
  const H = 126;
  const pad = 30;
  const axisY = 52;
  const lo = Math.min(guess, answer);
  const hi = Math.max(guess, answer);
  const e0 = Math.floor(Math.log10(lo));
  const e1 = Math.max(Math.ceil(Math.log10(hi)), e0 + 1);
  const x = (value) => pad + ((Math.log10(value) - e0) / (e1 - e0)) * (W - 2 * pad);
  const step = Math.ceil((e1 - e0) / 5);

  const ticks = [];
  for (let e = e0; e <= e1; e += step) {
    ticks.push(svg('line', { class: 'tick', x1: x(10 ** e), x2: x(10 ** e), y1: axisY - 6, y2: axisY + 6 }));
    ticks.push(svg('text', { class: 'tick-label', x: x(10 ** e), y: axisY + 24, 'text-anchor': 'middle' },
      '10', svg('tspan', { dy: -5, 'font-size': 8 }, String(e))));
  }

  const anchor = (px) => (px < 100 ? 'start' : px > W - 100 ? 'end' : 'middle');
  const gx = x(guess);
  const ax = x(answer);
  return svg('svg', {
    class: 'ruler', viewBox: `0 0 ${W} ${H}`, role: 'img',
    'aria-label': `Log scale. Your guess ${formatQuantity(guess)}, answer ${formatQuantity(answer)}.`,
  },
    svg('line', { class: 'axis', x1: pad - 10, x2: W - pad + 10, y1: axisY, y2: axisY }),
    ...ticks,
    svg('line', { class: 'gap', x1: gx, x2: ax, y1: axisY, y2: axisY }),
    svg('circle', { class: 'answer-dot', cx: ax, cy: axisY, r: 5 }),
    svg('line', { class: 'leader', x1: ax, x2: ax, y1: axisY + 5, y2: axisY + 52 }),
    svg('text', { class: 'answer-label', x: ax, y: axisY + 64, 'text-anchor': anchor(ax) }, `Answer ${formatQuantity(answer)}`),
    svg('circle', { class: 'guess-dot', cx: gx, cy: axisY, r: 8 }),
    svg('line', { class: 'leader', x1: gx, x2: gx, y1: axisY - 8, y2: axisY - 20 }),
    svg('text', { class: 'guess-label', x: gx, y: axisY - 26, 'text-anchor': anchor(gx) }, `You ${formatQuantity(guess)}`),
  );
}

async function refresh() {
  try {
    const next = await api('/api/state');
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

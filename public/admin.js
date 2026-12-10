import { api, h, live } from '/dom.js';
import { formatFactor, formatQuantity } from '/quantity.js';
import { fullNumber, multiplierText } from '/shared.js';

const root = document.getElementById('app');
let overview = null;
let screen = 'loading';
let offline = false;
let panelOpen = false;

async function refresh() {
  try {
    const next = await api('/api/admin/overview');
    const changed = offline || screen !== 'dashboard' || JSON.stringify(next) !== JSON.stringify(overview);
    overview = next;
    offline = false;
    if (changed) renderDashboard();
  } catch (err) {
    if (err.status === 401) {
      if (screen !== 'login') renderLogin();
    } else if (screen === 'dashboard' && !offline) {
      offline = true;
      renderDashboard();
    }
  }
}

async function act(path, body) {
  try {
    overview = await api(path, body);
    offline = false;
    renderDashboard();
  } catch (err) {
    alert(err.message);
  }
}

function renderLogin() {
  screen = 'login';
  const input = h('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Admin password', placeholder: 'Admin password' });
  const error = h('p', { class: 'error', role: 'alert' });
  const button = h('button', { type: 'submit', class: 'primary' }, 'Log in');
  const form = h('form', {
    class: 'stack',
    onsubmit: async (event) => {
      event.preventDefault();
      button.disabled = true;
      error.textContent = '';
      try {
        await api('/api/admin/login', { password: input.value });
        await refresh();
      } catch (err) {
        error.textContent = err.message;
        button.disabled = false;
      }
    },
  }, input, error, button);
  root.replaceChildren(h('main', { class: 'sheet narrow' }, h('header', { class: 'masthead' }, h('h1', {}, 'Admin')), form));
  input.focus();
}

function renderDashboard() {
  const o = overview;
  const counted = o.players.filter((p) => !p.archived);
  const archived = o.players.filter((p) => p.archived);
  const pointsTotal = counted.reduce((sum, p) => sum + p.points, 0);
  const scrollLeft = root.querySelector('.table-wrap')?.scrollLeft ?? 0;
  screen = 'dashboard';

  root.replaceChildren(h('main', { class: 'admin' },
    offline ? h('p', { class: 'error', role: 'status' }, 'Cannot reach the server. This is the last data received.') : null,
    h('header', { class: 'masthead admin-head' },
      h('h1', {}, `${o.title} admin`, h('span', { class: 'round' }, ` round ${o.round}`)),
      h('div', { class: 'actions' },
        h('a', { class: 'button', href: '/board', target: '_blank', rel: 'noopener' }, 'Open leaderboard screen'),
        h('a', { class: 'button', href: '/api/admin/export.csv', download: 'results.csv' }, 'Export CSV'),
        h('button', {
          type: 'button',
          onclick: () => {
            const kept = o.players.length ? ` This round's results are saved on the server as round-${o.round}.json.` : '';
            if (confirm(`Start a new round? Everyone is removed and has to join again.${kept}`)) act('/api/admin/new-round', {});
          },
        }, 'New round'),
        h('button', {
          type: 'button',
          onclick: async () => {
            await api('/api/admin/logout', {}).catch(() => {});
            overview = null;
            renderLogin();
          },
        }, 'Log out'),
      ),
    ),
    control(o),
    h('ul', { class: 'counts' }, [
      ['Joined', o.counts.joined],
      ['Counted', o.counts.counted],
      ['Archived', o.counts.archived],
    ].map(([label, n]) => h('li', {}, h('span', { class: 'num big-count' }, n), h('span', {}, label)))),
    h('p', { class: 'formula' },
      'Each revealed question scores 1 ÷ error factor, or 0 with no answer. Multiplier = 1 ÷ average score. ',
      'Points = 100 × (1/multiplier) ÷ Σ(1/multiplier) over counted players. ',
      pointsTotal > 0 ? `Points column sums to ${pointsTotal.toFixed(2)}.` : 'No points yet.',
    ),
    h('div', { class: 'table-wrap' }, resultsTable(o, counted, archived)),
    questionsPanel(o),
  ));
  root.querySelector('.table-wrap').scrollLeft = scrollLeft;
}

function control(o) {
  const { phase } = o;
  const q = phase.index === undefined ? null : o.questions[phase.index];
  const last = q && q.number === o.questions.length;
  const status = {
    lobby: 'Lobby. Players are joining.',
    question: 'Players are answering.',
    reveal: 'Answer is on screen.',
    finished: 'Round finished. Final results are on screen.',
  }[phase.name];
  const next = { lobby: 'Start: show question 1', reveal: last ? 'Show final results' : `Next: show question ${q?.number + 1}` }[phase.name];
  const advance = (label, enabled) => h('button', {
    type: 'button', class: 'primary', disabled: !enabled, onclick: () => act('/api/admin/advance', { from: o.phaseKey }),
  }, label);

  return h('section', { class: 'control', 'aria-label': 'Game control' },
    h('p', { class: 'count' }, q ? `Question ${q.number} of ${o.questions.length}` : `${o.questions.length} questions`),
    q ? h('p', { class: 'prompt' }, q.prompt) : null,
    q ? h('p', { class: 'num control-answer' }, `Answer: ${fullNumber(q.answer)}${q.unit ? ` ${q.unit}` : ''}`) : null,
    h('p', { class: 'lede' }, status, phase.name === 'question' ? ` ${o.counts.answered} of ${o.counts.counted} answered.` : ''),
    phase.name === 'finished' ? null : h('div', { class: 'advance' },
      advance('Reveal the answer', phase.name === 'question'),
      advance(next ?? 'Next question', Boolean(next)),
    ),
  );
}

function resultsTable(o, counted, archived) {
  const columns = 5 + o.questions.length;
  const groupRow = (label, n) => h('tr', { class: 'group' }, h('th', { colspan: columns }, `${label} (${n})`));
  const archiveButton = (p, archive) => h('td', {},
    h('button', { type: 'button', onclick: () => act(`/api/admin/players/${p.id}/archive`, { archived: archive }) }, archive ? 'Archive' : 'Restore'));
  const cells = (p) => o.questions.map((q, i) => {
    const g = p.guesses.find((x) => x.questionId === q.id);
    const revealed = i < o.revealed;
    if (!g) return h('td', { class: 'num' }, revealed ? '0' : '');
    return h('td', { class: 'num', title: `Guess: ${fullNumber(g.guess)}` }, revealed ? formatFactor(g.factor) : 'in');
  });

  return h('table', {},
    h('thead', {}, h('tr', {},
      h('th', {}, 'Rank'), h('th', {}, 'Player'), h('th', {}, 'Multiplier'), h('th', {}, 'Points'),
      o.questions.map((q) => h('th', { title: q.prompt }, `Q${q.number}`)),
      h('th', {}, h('span', { class: 'sr-only' }, 'Action')),
    )),
    h('tbody', {},
      groupRow('Counted', counted.length),
      counted.map((p) => h('tr', {},
        h('td', { class: 'num' }, p.rank),
        h('td', {}, p.username),
        h('td', { class: 'num' }, multiplierText(p.multiplier)),
        h('td', { class: 'num' }, p.points.toFixed(2)),
        cells(p),
        archiveButton(p, true),
      )),
      groupRow('Archived', archived.length),
      archived.map((p) => h('tr', { class: 'dim' },
        h('td', {}),
        h('td', {}, p.username),
        h('td', {}),
        h('td', {}),
        cells(p),
        archiveButton(p, false),
      )),
    ),
  );
}

function questionsPanel(o) {
  return h('details', {
    class: 'questions-panel',
    open: panelOpen,
    ontoggle: (event) => {
      panelOpen = event.currentTarget.open;
    },
  },
    h('summary', {}, 'Questions and answers'),
    h('ol', {}, o.questions.map((q) => h('li', {},
      h('span', {}, q.prompt),
      ' ',
      h('strong', { class: 'num' }, `${formatQuantity(q.answer)}${q.unit ? ` ${q.unit}` : ''}`),
    ))),
  );
}

await refresh();
live(refresh);

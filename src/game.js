/** @typedef {import('./config.js').Question} Question */
/** @typedef {import('./config.js').GameConfig} GameConfig */
/** @typedef {{ id: string, token: string, username: string, joinedAt: string, guesses: Record<string, number>, archived: boolean }} Player */
/** @typedef {{ name: 'lobby' } | { name: 'question', index: number } | { name: 'reveal', index: number } | { name: 'finished' }} Phase */
/** @typedef {{ round: number, phase: Phase, players: Player[] }} State */
/** @typedef {{ player: Player, score: number, multiplier: number | null, points: number, rank: number }} Standing */

const TIE_TOLERANCE = 1e-12;

/** @returns {{ username: string } | { error: string }} */
export function parseUsername(raw) {
  if (typeof raw !== 'string') return { error: 'Pick a name to play under.' };
  const username = raw.trim().replace(/\s+/g, ' ');
  if (/\p{C}/u.test(username)) return { error: 'Names cannot contain control characters.' };
  const length = [...username].length;
  if (length < 2 || length > 24) return { error: 'Names are 2 to 24 characters long.' };
  return { username };
}

export function errorFactor(guess, answer) {
  return Math.max(guess / answer, answer / guess);
}

export const hasGuess = (player, question) => Object.hasOwn(player.guesses, question.id);

/** @param {Phase} phase @returns {Phase} */
export function nextPhase(phase, total) {
  switch (phase.name) {
    case 'lobby':
      return { name: 'question', index: 0 };
    case 'question':
      return { name: 'reveal', index: phase.index };
    case 'reveal':
      return phase.index + 1 < total ? { name: 'question', index: phase.index + 1 } : { name: 'finished' };
    default:
      return phase;
  }
}

/** @param {Phase} phase */
export const phaseKey = (phase) => (phase.index === undefined ? phase.name : `${phase.name}:${phase.index}`);

/** How many questions have had their answer shown. @param {Phase} phase */
export function revealedCount(phase, total) {
  return { lobby: 0, question: phase.index, reveal: phase.index + 1, finished: total }[phase.name];
}

function answerFor(player, question) {
  if (!hasGuess(player, question)) return { guess: null, factor: null };
  const guess = player.guesses[question.id];
  return { guess, factor: errorFactor(guess, question.answer) };
}

/**
 * A question scores 1/factor, and 0 when unanswered. A player's score is the mean over the
 * revealed questions, and their multiplier is 1/score.
 * @param {Player[]} players
 * @param {Question[]} questions
 * @param {number} revealed
 * @returns {Standing[]}
 */
export function standings(players, questions, revealed) {
  const scored = questions.slice(0, revealed);
  const rows = players
    .filter((p) => !p.archived)
    .map((player) => {
      const sum = scored.reduce((total, q) => total + (hasGuess(player, q) ? 1 / errorFactor(player.guesses[q.id], q.answer) : 0), 0);
      return { player, score: scored.length ? sum / scored.length : 0 };
    })
    .sort((a, b) => b.score - a.score || a.player.joinedAt.localeCompare(b.player.joinedAt));
  const total = rows.reduce((sum, row) => sum + row.score, 0);
  let rank = 0;
  return rows.map((row, i) => {
    if (i === 0 || rows[i - 1].score - row.score > TIE_TOLERANCE) rank = i + 1;
    return {
      ...row,
      multiplier: row.score > 0 ? 1 / row.score : null,
      points: total > 0 ? (100 * row.score) / total : 0,
      rank,
    };
  });
}

/** @returns {number | null} share of the other counted answers that were further off */
export function closerThan(state, question, player) {
  if (!hasGuess(player, question)) return null;
  const own = errorFactor(player.guesses[question.id], question.answer);
  const others = state.players.filter((p) => p.id !== player.id && !p.archived && hasGuess(p, question));
  if (others.length === 0) return null;
  const beaten = others.filter((p) => errorFactor(p.guesses[question.id], question.answer) > own);
  return Math.round((100 * beaten.length) / others.length);
}

function leaderboard(state, config, viewer) {
  const { phase } = state;
  const current = phase.name === 'reveal' ? config.questions[phase.index] : null;
  return standings(state.players, config.questions, revealedCount(phase, config.questions.length)).map((row) => ({
    rank: row.rank,
    username: row.player.username,
    multiplier: row.multiplier,
    points: row.points,
    ...(current ? answerFor(row.player, current) : { guess: null, factor: null }),
    you: row.player.id === viewer?.id,
  }));
}

const publicQuestion = (q, questions) => ({ id: q.id, number: questions.indexOf(q) + 1, total: questions.length, prompt: q.prompt, unit: q.unit });

function answerCounts(state, question) {
  const playing = state.players.filter((p) => !p.archived);
  return { answered: playing.filter((p) => hasGuess(p, question)).length, playing: playing.length };
}

/**
 * @param {State} state
 * @param {GameConfig} config
 * @param {Player | null} player
 */
export function playerView(state, config, player) {
  const { title, intro, questions } = config;
  const { phase } = state;
  if (!player) return { stage: 'join', title, intro, questionCount: questions.length };
  const base = { title, username: player.username, archived: player.archived };
  if (phase.name === 'lobby') {
    return { ...base, stage: 'lobby', questionCount: questions.length };
  }
  if (phase.name === 'question') {
    const question = questions[phase.index];
    const guess = answerFor(player, question).guess;
    // Counts are left out until the player has answered, so other people's answers do not redraw a half-typed guess.
    return { ...base, stage: 'question', question: publicQuestion(question, questions), guess, ...(guess === null ? {} : answerCounts(state, question)) };
  }
  const board = leaderboard(state, config, player);
  const own = board.find((row) => row.you) ?? null;
  const standing = own && { rank: own.rank, of: board.length, multiplier: own.multiplier, points: own.points };
  if (phase.name === 'reveal') {
    const question = questions[phase.index];
    return {
      ...base,
      stage: 'reveal',
      question: publicQuestion(question, questions),
      result: { ...answerFor(player, question), answer: question.answer, note: question.note, color: question.color, closerThan: closerThan(state, question, player) },
      standing,
      leaderboard: board,
    };
  }
  return {
    ...base,
    stage: 'finished',
    standing,
    perQuestion: questions.map((q) => ({ prompt: q.prompt, unit: q.unit, answer: q.answer, ...answerFor(player, q) })),
    leaderboard: board,
  };
}

/** The public big-screen view. @param {State} state @param {GameConfig} config */
export function boardView(state, config) {
  const { phase } = state;
  const { questions } = config;
  const question = phase.index === undefined ? null : questions[phase.index];
  return {
    title: config.title,
    stage: phase.name,
    questionCount: questions.length,
    question: question && publicQuestion(question, questions),
    reveal: phase.name === 'reveal' ? { answer: question.answer, note: question.note, color: question.color } : null,
    ...(question ? answerCounts(state, question) : { answered: 0, playing: state.players.filter((p) => !p.archived).length }),
    leaderboard: leaderboard(state, config, null).map(({ you, ...row }) => row),
  };
}

/** @param {State} state @param {GameConfig} config */
export function adminView(state, config) {
  const { questions } = config;
  const { phase } = state;
  const revealed = revealedCount(phase, questions.length);
  const scored = new Map(standings(state.players, questions, revealed).map((row) => [row.player.id, row]));
  const current = phase.index === undefined ? null : questions[phase.index];
  const players = state.players.map((player) => {
    const standing = scored.get(player.id);
    return {
      id: player.id,
      username: player.username,
      joinedAt: player.joinedAt,
      archived: player.archived,
      multiplier: standing ? standing.multiplier : null,
      points: standing ? standing.points : null,
      rank: standing ? standing.rank : null,
      answeredCurrent: current ? hasGuess(player, current) : null,
      guesses: questions.filter((q) => hasGuess(player, q)).map((q) => ({ questionId: q.id, ...answerFor(player, q) })),
    };
  });
  players.sort((a, b) => a.archived - b.archived || (a.rank ?? 0) - (b.rank ?? 0) || a.joinedAt.localeCompare(b.joinedAt));
  const counted = players.filter((p) => !p.archived);
  return {
    title: config.title,
    round: state.round,
    phase,
    phaseKey: phaseKey(phase),
    revealed,
    questions: questions.map((q, i) => ({ id: q.id, number: i + 1, prompt: q.prompt, answer: q.answer, unit: q.unit })),
    counts: {
      joined: players.length,
      counted: counted.length,
      archived: players.length - counted.length,
      answered: counted.filter((p) => p.answeredCurrent).length,
    },
    players,
  };
}

function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** @param {ReturnType<typeof adminView>} view */
export function toCsv(view) {
  const header = ['rank', 'username', 'status', 'multiplier', 'points', 'joined', ...view.questions.map((q) => `Q${q.number}: ${q.prompt}`)];
  const lines = view.players.map((row) => {
    const byQuestion = new Map(row.guesses.map((g) => [g.questionId, g.guess]));
    return [
      row.rank,
      row.username,
      row.archived ? 'archived' : 'counted',
      row.multiplier === null ? '' : row.multiplier.toFixed(4),
      row.points === null ? '' : row.points.toFixed(2),
      row.joinedAt,
      ...view.questions.map((q) => byQuestion.get(q.id)),
    ];
  });
  return [header, ...lines].map((cells) => cells.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

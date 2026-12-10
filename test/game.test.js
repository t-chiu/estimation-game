import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminView, boardView, closerThan, errorFactor, nextPhase, parseUsername, phaseKey, playerView, revealedCount, standings, toCsv } from '../src/game.js';

const questions = [
  { id: 'a', prompt: 'First?', answer: 100, unit: 'u', note: 'n1', color: 'c1' },
  { id: 'b', prompt: 'Second?', answer: 1000, unit: '', note: 'n2', color: 'c2' },
];
const config = { title: 'T', intro: 'I', questions };

let seq = 0;
const player = (username, guesses = {}, extra = {}) => ({
  id: `id-${username}`,
  token: `tok-${username}`,
  username,
  joinedAt: `2030-01-01T00:00:${String(seq++).padStart(2, '0')}.000Z`,
  guesses,
  archived: false,
  ...extra,
});

const state = (phase, players) => ({ round: 1, phase, players });
const approx = (actual, expected, eps = 1e-9) => assert.ok(Math.abs(actual - expected) < eps, `${actual} vs ${expected}`);

test('usernames are trimmed, collapsed and length-checked', () => {
  assert.deepEqual(parseUsername('  Ann   Lee '), { username: 'Ann Lee' });
  assert.deepEqual(parseUsername('😀😀'), { username: '😀😀' });
  for (const bad of ['a', 'x'.repeat(25), 'a\u0000b', '', 7, null]) assert.ok('error' in parseUsername(bad), String(bad));
});

test('error factor is symmetric and at least 1', () => {
  assert.equal(errorFactor(200, 100), 2);
  assert.equal(errorFactor(50, 100), 2);
  assert.equal(errorFactor(100, 100), 1);
});

test('phases run lobby, question, reveal for each question, then finished', () => {
  const seen = [];
  let phase = { name: 'lobby' };
  for (let i = 0; i < 7; i++) {
    seen.push(`${phaseKey(phase)}=${revealedCount(phase, 2)}`);
    phase = nextPhase(phase, 2);
  }
  assert.deepEqual(seen, ['lobby=0', 'question:0=0', 'reveal:0=1', 'question:1=1', 'reveal:1=2', 'finished=2', 'finished=2']);
});

test('standings: a question scores 1/factor, no answer scores 0, points share out 100', () => {
  const exact = player('exact', { a: 100, b: 1000 });
  const double = player('double', { a: 200, b: 500 });
  const half = player('half', { a: 100 });
  const silent = player('silent');
  const ghost = player('ghost', { a: 100, b: 1000 }, { archived: true });

  const rows = standings([silent, half, ghost, double, exact], questions, 2);
  assert.deepEqual(rows.map((r) => [r.player.username, r.rank]), [['exact', 1], ['double', 2], ['half', 2], ['silent', 4]]);
  assert.deepEqual(rows.map((r) => r.multiplier), [1, 2, 2, null]);
  assert.deepEqual(rows.map((r) => r.points), [50, 25, 25, 0]);

  const afterOne = standings([exact, double, half, silent], questions, 1);
  approx(afterOne.find((r) => r.player.username === 'half').points, 40);
  approx(afterOne.reduce((sum, r) => sum + r.points, 0), 100);
});

test('standings before any reveal, and when nobody scored, give 0 points without dividing by zero', () => {
  for (const revealed of [0, 1]) {
    const rows = standings([player('p1'), player('p2')], questions, revealed);
    assert.deepEqual(rows.map((r) => [r.rank, r.multiplier, r.points]), [[1, null, 0], [1, null, 0]]);
  }
});

test('points follow 100 × (1/multiplier) ÷ Σ(1/multiplier)', () => {
  const rows = standings([player('p1', { a: 300, b: 1000 }), player('p2', { a: 100, b: 250 }), player('p3', { a: 1000 })], questions, 2);
  const inverse = rows.map((r) => 1 / r.multiplier);
  const total = inverse.reduce((a, b) => a + b, 0);
  rows.forEach((r, i) => approx(r.points, (100 * inverse[i]) / total));
});

test('closerThan compares against the other counted answers', () => {
  const me = player('me', { a: 150 });
  const s = state({ name: 'reveal', index: 0 }, [me, player('far', { a: 900 }), player('near', { a: 101 }), player('none'), player('arch', { a: 9999 }, { archived: true })]);
  assert.equal(closerThan(s, questions[0], me), 50);
  assert.equal(closerThan(state(s.phase, [me]), questions[0], me), null);
  assert.equal(closerThan(s, questions[1], me), null);
});

test('player view per stage never carries an unrevealed answer', () => {
  const me = player('me', { a: 200 });
  const other = player('other', { a: 100 });
  const players = [me, other];

  assert.deepEqual(playerView(state({ name: 'question', index: 0 }, players), config, null), { stage: 'join', title: 'T', intro: 'I', questionCount: 2 });
  assert.equal(playerView(state({ name: 'lobby' }, players), config, me).stage, 'lobby');

  const waiting = playerView(state({ name: 'question', index: 0 }, players), config, me);
  assert.deepEqual([waiting.guess, waiting.answered, waiting.playing], [200, 2, 2]);
  assert.deepEqual(waiting.question, { id: 'a', number: 1, total: 2, prompt: 'First?', unit: 'u' });

  const typing = playerView(state({ name: 'question', index: 1 }, players), config, me);
  assert.equal(typing.guess, null);
  assert.ok(!('answered' in typing));
  assert.doesNotMatch(JSON.stringify(typing), /1000|n2|c2/);

  const reveal = playerView(state({ name: 'reveal', index: 0 }, players), config, me);
  assert.deepEqual(reveal.result, { guess: 200, factor: 2, answer: 100, note: 'n1', color: 'c1', closerThan: 0 });
  assert.deepEqual(reveal.leaderboard.map((r) => [r.username, r.factor, r.guess, r.you]), [['other', 1, 100, false], ['me', 2, 200, true]]);
  assert.equal(reveal.standing.rank, 2);
  assert.doesNotMatch(JSON.stringify(reveal), /1000|n2|c2|tok-/);

  const finished = playerView(state({ name: 'finished' }, players), config, me);
  assert.deepEqual(finished.perQuestion.map((q) => [q.answer, q.guess, q.factor]), [[100, 200, 2], [1000, null, null]]);
});

test('an archived player still sees the game but has no standing', () => {
  const me = player('me', { a: 100 }, { archived: true });
  const view = playerView(state({ name: 'reveal', index: 0 }, [me, player('other', { a: 100 })]), config, me);
  assert.equal(view.archived, true);
  assert.equal(view.standing, null);
  assert.deepEqual(view.leaderboard.map((r) => r.username), ['other']);
});

test('board view shows the question, then the answer, and counts who answered', () => {
  const players = [player('x', { a: 100 }), player('y'), player('z', { a: 5 }, { archived: true })];
  const lobby = boardView(state({ name: 'lobby' }, players), config);
  assert.deepEqual([lobby.stage, lobby.question, lobby.reveal, lobby.playing], ['lobby', null, null, 2]);

  const open = boardView(state({ name: 'question', index: 0 }, players), config);
  assert.deepEqual([open.answered, open.playing, open.reveal], [1, 2, null]);
  assert.doesNotMatch(JSON.stringify(open), /"answer"|n1|c1/);
  assert.ok(open.leaderboard.every((r) => r.guess === null && r.factor === null));

  const shown = boardView(state({ name: 'reveal', index: 0 }, players), config);
  assert.deepEqual(shown.reveal, { answer: 100, note: 'n1', color: 'c1' });
  assert.deepEqual(shown.leaderboard, [
    { rank: 1, username: 'x', multiplier: 1, points: 100, guess: 100, factor: 1 },
    { rank: 2, username: 'y', multiplier: null, points: 0, guess: null, factor: null },
  ]);
});

test('admin view ranks counted players first and reports the current question', () => {
  const players = [player('late', { a: 400 }), player('gone', { a: 100 }, { archived: true }), player('best', { a: 100, b: 1000 })];
  const view = adminView(state({ name: 'question', index: 1 }, players), config);
  assert.deepEqual(view.players.map((p) => [p.username, p.rank, p.answeredCurrent]), [['best', 1, true], ['late', 2, false], ['gone', null, false]]);
  assert.deepEqual(view.counts, { joined: 3, counted: 2, archived: 1, answered: 1 });
  assert.deepEqual([view.phaseKey, view.revealed, view.round], ['question:1', 1, 1]);
  assert.doesNotMatch(JSON.stringify(view), /tok-/);
});

test('csv has one row per player and guards formula cells', () => {
  const players = [player('=SUM(A1)', { a: 100 }), player('a "quoted", name', {}, { archived: true })];
  const lines = toCsv(adminView(state({ name: 'finished' }, players), config)).split('\r\n');
  assert.equal(lines[0], 'rank,username,status,multiplier,points,joined,Q1: First?,Q2: Second?');
  assert.match(lines[1], /^1,'=SUM\(A1\),counted,2\.0000,100\.00,[^,]+,100,$/);
  assert.match(lines[2], /^,"a ""quoted"", name",archived,,,[^,]+,,$/);
});

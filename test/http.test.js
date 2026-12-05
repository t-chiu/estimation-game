import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/http.js';
import { openStore } from '../src/store.js';

const PASSWORD = 'test-password';
const config = {
  title: 'Test Game',
  intro: 'Guess.',
  questions: [
    { id: 'q1', prompt: 'First?', answer: 48611, unit: 'things', note: 'NOTE-ALPHA', color: 'COLOR-ALPHA' },
    { id: 'q2', prompt: 'Second?', answer: 7300000, unit: '', note: 'NOTE-BETA', color: 'COLOR-BETA' },
    { id: 'q3', prompt: 'Third?', answer: 29, unit: 'm', note: 'NOTE-GAMMA', color: '' },
  ],
};

async function boot(t, dataDir, gamePassword = null) {
  const dir = dataDir ?? mkdtempSync(join(tmpdir(), 'estimation-http-'));
  const store = openStore(dir);
  const server = createServer(createApp({ config, store, adminPassword: PASSWORD, gamePassword }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const stop = () => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  });
  t.after(async () => {
    await stop();
    if (!dataDir) rmSync(dir, { recursive: true, force: true });
  });
  return { base, dir, store, stop };
}

function client(base) {
  const jar = new Map();
  async function call(method, path, body, headers = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    for (const cookie of res.headers.getSetCookie()) {
      const [pair] = cookie.split(';');
      const eq = pair.indexOf('=');
      const value = pair.slice(eq + 1);
      if (value) jar.set(pair.slice(0, eq), value);
      else jar.delete(pair.slice(0, eq));
    }
    const text = await res.text();
    const isJson = res.headers.get('content-type')?.includes('json');
    return { status: res.status, text, headers: res.headers, json: isJson ? JSON.parse(text) : null };
  }
  return {
    jar,
    get: (path) => call('GET', path),
    post: (path, body = {}, headers) => call('POST', path, body, headers),
  };
}

async function loginAdmin(base) {
  const admin = client(base);
  const res = await admin.post('/api/admin/login', { password: PASSWORD });
  assert.equal(res.status, 204);
  return admin;
}

const advance = async (admin) => {
  const { phaseKey } = (await admin.get('/api/admin/overview')).json;
  return admin.post('/api/admin/advance', { from: phaseKey });
};

async function joined(base, username) {
  const player = client(base);
  const res = await player.post('/api/join', { username });
  assert.equal(res.status, 200);
  return player;
}

const guess = (player, questionId, value) => player.post('/api/guess', { questionId, guess: value });

test('joining lands in the lobby, and bad names are refused', async (t) => {
  const { base } = await boot(t);
  const first = client(base);
  assert.deepEqual((await first.get('/api/state')).json, { stage: 'join', title: 'Test Game', intro: 'Guess.', questionCount: 3 });

  const res = await first.post('/api/join', { username: '  Ann   Lee ' });
  assert.equal(res.json.stage, 'lobby');
  assert.equal(res.json.username, 'Ann Lee');
  assert.match(res.headers.get('set-cookie'), /^player=[0-9a-f]{64}; HttpOnly; SameSite=Lax; Path=\/;/);

  const other = client(base);
  assert.equal((await other.post('/api/join', { username: 'a' })).status, 400);
  assert.equal((await other.post('/api/join', { username: 'x'.repeat(25) })).status, 400);
  assert.equal((await other.post('/api/join', {})).status, 400);
  assert.equal((await other.get('/api/state')).json.stage, 'join');
});

test('joining with a name already in the round resumes that player', async (t) => {
  const { base, store } = await boot(t);
  const admin = await loginAdmin(base);
  const phone = await joined(base, 'Ann Lee');
  await advance(admin);
  await guess(phone, 'q1', '50000');

  const laptop = client(base);
  const resumed = await laptop.post('/api/join', { username: 'ann  LEE' });
  assert.equal(resumed.json.username, 'Ann Lee');
  assert.equal(resumed.json.stage, 'question');
  assert.equal(resumed.json.guess, 50000);
  assert.equal(store.state.players.length, 1);
});

test('a late joiner gets in and scores 0 for what they missed', async (t) => {
  const { base } = await boot(t);
  const admin = await loginAdmin(base);
  const ann = await joined(base, 'Ann');
  await advance(admin);
  await guess(ann, 'q1', '48611');
  await advance(admin);

  const late = client(base);
  const res = await late.post('/api/join', { username: 'Latecomer' });
  assert.equal(res.json.stage, 'reveal');
  assert.deepEqual([res.json.result.guess, res.json.standing.points], [null, 0]);
});

test('guesses are taken only for the open question, once', async (t) => {
  const { base } = await boot(t);
  const admin = await loginAdmin(base);
  const ann = await joined(base, 'Ann');

  assert.equal((await guess(client(base), 'q1', '5')).status, 401);
  assert.equal((await guess(ann, 'q1', '5')).status, 409);

  await advance(admin);
  assert.equal((await guess(ann, 'q2', '5')).status, 409);
  assert.equal((await guess(ann, 'q1', 'lots')).status, 400);
  assert.equal((await guess(ann, 'q1', '0')).status, 400);

  const locked = await guess(ann, 'q1', '48.611 thousand');
  assert.equal(locked.json.guess, 48611);
  assert.deepEqual([locked.json.answered, locked.json.playing], [1, 1]);
  assert.equal((await guess(ann, 'q1', '7')).json.guess, 48611);

  await advance(admin);
  assert.equal((await guess(ann, 'q1', '9')).status, 409);
});

test('answers stay hidden until the host reveals them', async (t) => {
  const { base } = await boot(t);
  const admin = await loginAdmin(base);
  const ann = await joined(base, 'Ann');
  await advance(admin);
  await guess(ann, 'q1', '100');

  for (const path of ['/api/state', '/api/board']) {
    const { text } = await ann.get(path);
    assert.doesNotMatch(text, /48611|NOTE-ALPHA|COLOR-ALPHA|7300000|NOTE-BETA/, path);
  }

  await advance(admin);
  const state = (await ann.get('/api/state')).json;
  assert.equal(state.stage, 'reveal');
  assert.equal(state.result.answer, 48611);
  assert.equal(state.result.note, 'NOTE-ALPHA');
  const board = await ann.get('/api/board');
  assert.deepEqual(board.json.reveal, { answer: 48611, note: 'NOTE-ALPHA', color: 'COLOR-ALPHA' });
  assert.doesNotMatch(board.text, /7300000|NOTE-BETA|COLOR-BETA|"token"/);
});

test('a full game: no answer scores 0 and points add up to 100', async (t) => {
  const { base } = await boot(t);
  const admin = await loginAdmin(base);
  const ann = await joined(base, 'Ann');
  const bob = await joined(base, 'Bob');

  await advance(admin);
  await guess(ann, 'q1', '48611');
  await guess(bob, 'q1', String(48611 * 2));
  await advance(admin);

  const annReveal = (await ann.get('/api/state')).json;
  assert.equal(annReveal.result.factor, 1);
  assert.deepEqual(annReveal.leaderboard.map((r) => [r.rank, r.username, r.you]), [[1, 'Ann', true], [2, 'Bob', false]]);
  assert.ok(Math.abs(annReveal.standing.points - 100 / 1.5) < 1e-9);

  await advance(admin);
  await guess(ann, 'q2', '7300000');
  await advance(admin);
  const bobReveal = (await bob.get('/api/state')).json;
  assert.deepEqual([bobReveal.result.guess, bobReveal.result.factor], [null, null]);
  assert.ok(Math.abs(bobReveal.standing.multiplier - 4) < 1e-9);

  await advance(admin);
  await advance(admin);
  const done = await advance(admin);
  assert.equal(done.json.phaseKey, 'finished');

  const final = (await ann.get('/api/state')).json;
  assert.equal(final.stage, 'finished');
  assert.equal(final.perQuestion.length, 3);
  const total = final.leaderboard.reduce((sum, r) => sum + r.points, 0);
  assert.ok(Math.abs(total - 100) < 1e-9);
  assert.equal((await advance(admin)).json.phaseKey, 'finished');
});

test('advance ignores a stale or repeated click', async (t) => {
  const { base } = await boot(t);
  const admin = await loginAdmin(base);
  assert.equal((await admin.post('/api/admin/advance', { from: 'lobby' })).json.phaseKey, 'question:0');
  assert.equal((await admin.post('/api/admin/advance', { from: 'lobby' })).json.phaseKey, 'question:0');
  assert.equal((await admin.post('/api/admin/advance', {})).json.phaseKey, 'question:0');
});

test('admin routes need the admin login', async (t) => {
  const { base } = await boot(t);
  const stranger = await joined(base, 'Stranger');
  assert.equal((await stranger.get('/api/admin/overview')).status, 401);
  assert.equal((await stranger.post('/api/admin/advance', { from: 'lobby' })).status, 401);
  assert.equal((await stranger.post('/api/admin/new-round')).status, 401);
  assert.equal((await stranger.get('/api/admin/export.csv')).status, 401);
  assert.equal((await stranger.post('/api/admin/login', { password: 'nope' })).status, 401);
  assert.equal((await stranger.get('/api/state')).json.stage, 'lobby');

  const admin = await loginAdmin(base);
  assert.equal((await admin.get('/api/admin/overview')).status, 200);
  await admin.post('/api/admin/logout');
  assert.equal((await admin.get('/api/admin/overview')).status, 401);
});

test('archiving takes a player out of the points and off the board', async (t) => {
  const { base } = await boot(t);
  const admin = await loginAdmin(base);
  const ann = await joined(base, 'Ann');
  const gate = await joined(base, 'Gatecrasher');
  await advance(admin);
  await guess(ann, 'q1', '48611');
  await guess(gate, 'q1', '48611');
  await advance(admin);

  const before = (await admin.get('/api/admin/overview')).json;
  assert.deepEqual(before.players.map((p) => p.points), [50, 50]);
  const id = before.players.find((p) => p.username === 'Gatecrasher').id;

  const after = (await admin.post(`/api/admin/players/${id}/archive`, { archived: true })).json;
  assert.deepEqual(after.players.map((p) => [p.username, p.archived, p.points]), [['Ann', false, 100], ['Gatecrasher', true, null]]);
  assert.deepEqual((await ann.get('/api/board')).json.leaderboard.map((r) => r.username), ['Ann']);
  assert.equal((await gate.get('/api/state')).json.archived, true);

  const restored = (await admin.post(`/api/admin/players/${id}/archive`, { archived: false })).json;
  assert.deepEqual(restored.players.map((p) => p.points), [50, 50]);
  assert.equal((await admin.post('/api/admin/players/nope/archive', { archived: true })).status, 404);
  assert.equal((await admin.post(`/api/admin/players/${id}/archive`, { archived: 'yes' })).status, 400);
});

test('a new round keeps the old results in a file and empties the room', async (t) => {
  const { base, dir } = await boot(t);
  const admin = await loginAdmin(base);
  const ann = await joined(base, 'Ann');
  await advance(admin);
  await guess(ann, 'q1', '5');

  const fresh = (await admin.post('/api/admin/new-round')).json;
  assert.deepEqual([fresh.round, fresh.phaseKey, fresh.players.length], [2, 'lobby', 0]);
  const kept = JSON.parse(readFileSync(join(dir, 'round-1.json'), 'utf8'));
  assert.deepEqual(kept.players.map((p) => [p.username, p.guesses]), [['Ann', { q1: 5 }]]);

  assert.equal((await ann.get('/api/state')).json.stage, 'join');
  assert.equal((await ann.post('/api/join', { username: 'Ann' })).json.stage, 'lobby');

  await admin.post('/api/admin/new-round');
  await admin.post('/api/admin/new-round');
  assert.equal(existsSync(join(dir, 'round-3.json')), false);
});

test('the game survives a restart mid-round', async (t) => {
  const first = await boot(t);
  const admin = await loginAdmin(first.base);
  const ann = await joined(first.base, 'Ann');
  await advance(admin);
  await guess(ann, 'q1', '50000');
  await first.stop();

  const second = await boot(t, first.dir);
  const back = client(second.base);
  for (const [k, v] of ann.jar) back.jar.set(k, v);
  const state = (await back.get('/api/state')).json;
  assert.deepEqual([state.stage, state.username, state.guess], ['question', 'Ann', 50000]);
});

test('the event stream announces every change', async (t) => {
  const { base } = await boot(t);
  const res = await fetch(`${base}/api/events`);
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  const reader = res.body.getReader();
  t.after(() => reader.cancel());
  const decoder = new TextDecoder();
  const readUntil = async (pattern) => {
    let text = '';
    while (!pattern.test(text)) text += decoder.decode((await reader.read()).value);
    return text;
  };
  await readUntil(/retry/);
  await joined(base, 'Ann');
  assert.match(await readUntil(/data: update\n\n/), /data: update/);
});

test('csv export lists everyone and defuses spreadsheet formulas', async (t) => {
  const { base } = await boot(t);
  const admin = await loginAdmin(base);
  const evil = await joined(base, '=HYPERLINK("x")');
  await advance(admin);
  await guess(evil, 'q1', '48611');
  await advance(admin);

  const res = await admin.get('/api/admin/export.csv');
  assert.match(res.headers.get('content-type'), /text\/csv/);
  const [header, row] = res.text.trim().split('\r\n');
  assert.match(header, /^rank,username,status,multiplier,points,joined,Q1: First\?,Q2: Second\?,Q3: Third\?$/);
  assert.match(row, /^1,"'=HYPERLINK\(""x""\)",counted,1\.0000,100\.00,[^,]+,48611,,$/);
});

test('pages, bad bodies and unknown paths', async (t) => {
  const { base } = await boot(t);
  const c = client(base);
  for (const path of ['/', '/admin', '/board']) {
    const res = await c.get(path);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.ok(res.headers.get('content-security-policy'));
  }
  for (const path of ['/app.js', '/admin.js', '/board.js', '/shared.js', '/dom.js', '/quantity.js', '/styles.css']) {
    assert.equal((await c.get(path)).status, 200, path);
  }
  assert.equal((await c.get('/nope')).status, 404);
  assert.equal((await c.get('/../server.js')).status, 404);
  assert.equal((await c.post('/api/join', '{not json')).status, 400);
  assert.equal((await c.post('/api/join', { username: 'Ann' }, { 'content-type': 'text/plain' })).status, 415);
});

test('with a game password, nothing about the game is served until it is entered', async (t) => {
  const { base } = await boot(t, undefined, 'open-sesame');
  const visitor = client(base);

  for (const path of ['/api/state', '/api/board', '/api/events']) {
    const res = await visitor.get(path);
    assert.equal(res.status, 401, path);
    assert.doesNotMatch(res.text, /Test Game|First\?|48611/);
  }
  assert.equal((await visitor.post('/api/join', { username: 'Ann' })).status, 401);
  assert.equal((await visitor.post('/api/guess', { questionId: 'q1', guess: '5' })).status, 401);
  for (const path of ['/', '/board', '/app.js', '/shared.js']) {
    assert.doesNotMatch((await visitor.get(path)).text, /Test Game|First\?|48611|open-sesame/, path);
  }

  assert.equal((await visitor.post('/api/access', { password: 'nope' })).status, 401);
  assert.equal((await visitor.post('/api/access', {})).status, 401);
  assert.equal((await visitor.get('/api/state')).status, 401);

  const granted = await visitor.post('/api/access', { password: 'open-sesame' });
  assert.equal(granted.status, 204);
  assert.match(granted.headers.get('set-cookie'), /^access=[0-9a-f]{64}; HttpOnly; SameSite=Lax; Path=\/;/);
  assert.equal((await visitor.get('/api/state')).json.title, 'Test Game');
  assert.equal((await visitor.post('/api/join', { username: 'Ann' })).json.stage, 'lobby');
  assert.equal((await visitor.get('/api/board')).json.gamePassword, 'open-sesame');
});

test('the admin login also opens the player and screen pages', async (t) => {
  const { base } = await boot(t, undefined, 'open-sesame');
  const admin = await loginAdmin(base);
  assert.equal((await admin.get('/api/board')).status, 200);
  assert.equal((await admin.get('/api/admin/overview')).status, 200);

  const player = client(base);
  await player.post('/api/access', { password: 'open-sesame' });
  assert.equal((await player.get('/api/admin/overview')).status, 401);
});

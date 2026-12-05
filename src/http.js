import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { adminView, boardView, hasGuess, nextPhase, parseUsername, phaseKey, playerView, toCsv } from './game.js';
import { parseQuantity } from './quantity.js';
import { StoreError } from './store.js';

const SRC_DIR = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(SRC_DIR, '..', 'public');

const HTML = 'text/html; charset=utf-8';
const JS = 'text/javascript; charset=utf-8';
const STATIC = {
  '/': [join(PUBLIC_DIR, 'index.html'), HTML],
  '/admin': [join(PUBLIC_DIR, 'admin.html'), HTML],
  '/board': [join(PUBLIC_DIR, 'board.html'), HTML],
  '/board.js': [join(PUBLIC_DIR, 'board.js'), JS],
  '/shared.js': [join(PUBLIC_DIR, 'shared.js'), JS],
  '/app.js': [join(PUBLIC_DIR, 'app.js'), JS],
  '/admin.js': [join(PUBLIC_DIR, 'admin.js'), JS],
  '/dom.js': [join(PUBLIC_DIR, 'dom.js'), JS],
  '/styles.css': [join(PUBLIC_DIR, 'styles.css'), 'text/css; charset=utf-8'],
  '/quantity.js': [join(SRC_DIR, 'quantity.js'), JS],
};

const BODY_LIMIT = 10 * 1024;
const PLAYER_COOKIE_AGE = 60 * 60 * 24 * 30;
const ADMIN_COOKIE_AGE = 60 * 60 * 24;
const BAD_LOGIN_DELAY_MS = 400;
const STREAM_KEEPALIVE_MS = 20000;
const CSP = "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'";

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** @param {{ config: import('./config.js').GameConfig, store: ReturnType<typeof import('./store.js').openStore>, adminPassword: string, gamePassword?: string | null, joinUrl?: string | null }} deps gamePassword null leaves the player and screen pages open */
export function createApp({ config, store, adminPassword, gamePassword = null, joinUrl = null }) {
  const adminToken = createHmac('sha256', adminPassword).update('admin-session').digest('hex');
  const accessToken = gamePassword === null ? null : createHmac('sha256', gamePassword).update('game-access').digest('hex');

  const isAdmin = (req) => safeEqual(cookies(req).admin, adminToken);
  const playerOf = (req) => store.findByToken(cookies(req).player);
  const viewFor = (player) => playerView(store.state, config, player);

  const hasAccess = (req) => accessToken === null || isAdmin(req) || safeEqual(cookies(req).access, accessToken);
  const gated = (handler) => (ctx) => {
    if (!hasAccess(ctx.req)) throw new HttpError(401, 'Enter the game password.');
    return handler(ctx);
  };

  const admin = (handler) => (ctx) => {
    if (!isAdmin(ctx.req)) throw new HttpError(401, 'Admin login required.');
    return handler(ctx);
  };

  const streams = new Set();
  store.onChange(() => {
    for (const stream of streams) stream.write('data: update\n\n');
  });
  // Proxies drop a silent connection, so each stream gets a comment line every so often.
  setInterval(() => {
    for (const stream of streams) stream.write(': keep-alive\n\n');
  }, STREAM_KEEPALIVE_MS).unref();

  const routes = [
    ['POST', /^\/api\/access$/, async ({ req, res }) => {
      const body = await readJson(req);
      if (accessToken !== null && (typeof body.password !== 'string' || !safeEqual(sha256(body.password), sha256(gamePassword)))) {
        await new Promise((resolve) => setTimeout(resolve, BAD_LOGIN_DELAY_MS));
        throw new HttpError(401, 'Wrong password.');
      }
      res.writeHead(204, accessToken === null ? {} : { 'Set-Cookie': `access=${accessToken}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${PLAYER_COOKIE_AGE}` });
      res.end();
    }],

    ['GET', /^\/api\/state$/, gated(({ req, res }) => json(res, 200, viewFor(playerOf(req))))],

    ['GET', /^\/api\/board$/, gated(({ res }) => json(res, 200, { ...boardView(store.state, config), joinUrl, gamePassword }))],

    ['GET', /^\/api\/events$/, gated(({ req, res }) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      res.write('retry: 2000\n\n');
      streams.add(res);
      req.on('close', () => streams.delete(res));
    })],

    ['POST', /^\/api\/join$/, gated(async ({ req, res }) => {
      const body = await readJson(req);
      const existing = playerOf(req);
      if (existing) return json(res, 200, viewFor(existing));
      const parsed = parseUsername(body.username);
      if ('error' in parsed) throw new HttpError(400, parsed.error);
      const player = store.join(parsed.username);
      const cookie = `player=${player.token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${PLAYER_COOKIE_AGE}`;
      json(res, 200, viewFor(player), { 'Set-Cookie': cookie });
    })],

    ['POST', /^\/api\/guess$/, gated(async ({ req, res }) => {
      const body = await readJson(req);
      const player = playerOf(req);
      if (!player) throw new HttpError(401, 'Join the game first.');
      const { phase } = store.state;
      const open = phase.name === 'question' ? config.questions[phase.index] : null;
      if (!open || open.id !== body.questionId) throw new HttpError(409, 'That question is not open for answers.');
      if (!hasGuess(player, open)) {
        const guess = parseQuantity(body.guess);
        if (guess === null) throw new HttpError(400, 'That is not a number I can read. Try 3500000 or "3.5 million".');
        store.recordGuess(player.id, open.id, guess);
      }
      json(res, 200, viewFor(player));
    })],

    ['POST', /^\/api\/admin\/login$/, async ({ req, res }) => {
      const body = await readJson(req);
      if (typeof body.password !== 'string' || !safeEqual(sha256(body.password), sha256(adminPassword))) {
        await new Promise((resolve) => setTimeout(resolve, BAD_LOGIN_DELAY_MS));
        throw new HttpError(401, 'Wrong password.');
      }
      res.writeHead(204, { 'Set-Cookie': `admin=${adminToken}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${ADMIN_COOKIE_AGE}` });
      res.end();
    }],

    ['POST', /^\/api\/admin\/logout$/, async ({ req, res }) => {
      await readJson(req);
      res.writeHead(204, { 'Set-Cookie': 'admin=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' });
      res.end();
    }],

    ['GET', /^\/api\/admin\/overview$/, admin(({ res }) => json(res, 200, adminView(store.state, config)))],

    ['POST', /^\/api\/admin\/advance$/, admin(async ({ req, res }) => {
      const body = await readJson(req);
      // A second click or a stale tab sends the phase it saw, so it cannot skip a step.
      if (body.from === phaseKey(store.state.phase)) store.setPhase(nextPhase(store.state.phase, config.questions.length));
      json(res, 200, adminView(store.state, config));
    })],

    ['POST', /^\/api\/admin\/new-round$/, admin(async ({ req, res }) => {
      await readJson(req);
      store.newRound();
      json(res, 200, adminView(store.state, config));
    })],

    ['POST', /^\/api\/admin\/players\/([^/]+)\/archive$/, admin(async ({ req, res, params }) => {
      const body = await readJson(req);
      if (typeof body.archived !== 'boolean') throw new HttpError(400, '"archived" must be true or false.');
      store.setArchived(params[0], body.archived);
      json(res, 200, adminView(store.state, config));
    })],

    ['GET', /^\/api\/admin\/export\.csv$/, admin(({ res }) => {
      send(res, 200, toCsv(adminView(store.state, config)), {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="results.csv"',
      });
    })],
  ];

  async function route(req, res) {
    const { pathname } = new URL(req.url, 'http://localhost');
    if ((req.method === 'GET' || req.method === 'HEAD') && Object.hasOwn(STATIC, pathname)) {
      const [file, type] = STATIC[pathname];
      const headers = { 'Content-Type': type };
      if (type === HTML) headers['Content-Security-Policy'] = CSP;
      return send(res, 200, await readFile(file), headers);
    }
    for (const [method, pattern, handler] of routes) {
      const match = req.method === method && pattern.exec(pathname);
      if (match) return handler({ req, res, params: match.slice(1).map(decodeURIComponent) });
    }
    throw new HttpError(404, 'Not found.');
  }

  return async (req, res) => {
    try {
      await route(req, res);
    } catch (err) {
      if (res.headersSent) return res.end();
      if (err instanceof HttpError || err instanceof StoreError) return json(res, err.status, { error: err.message });
      console.error(err);
      json(res, 500, { error: 'Something went wrong on the server.' });
    }
  };
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}

function json(res, status, value, headers = {}) {
  send(res, status, JSON.stringify(value), { 'Content-Type': 'application/json; charset=utf-8', ...headers });
}

function cookies(req) {
  const jar = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) jar[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return jar;
}

const sha256 = (text) => createHash('sha256').update(text).digest();

function safeEqual(a, b) {
  if (a === undefined || b === undefined) return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function readJson(req) {
  if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw new HttpError(415, 'Send the request as application/json.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw new HttpError(413, 'That request is too large.');
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'The request body is not valid JSON.');
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'The request body must be a JSON object.');
  }
  return body;
}

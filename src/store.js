import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

/** @typedef {import('./game.js').Player} Player */
/** @typedef {import('./game.js').Phase} Phase */
/** @typedef {import('./game.js').State} State */

export class StoreError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/** @param {string} dataDir */
export function openStore(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'game.json');
  /** @type {State} */
  const state = readState(file);
  const listeners = new Set();

  function commit() {
    const temp = `${file}.tmp`;
    writeFileSync(temp, JSON.stringify(state));
    renameSync(temp, file);
    for (const listener of listeners) listener();
  }

  function player(id) {
    const found = state.players.find((p) => p.id === id);
    if (!found) throw new StoreError('No such player.', 404);
    return found;
  }

  return {
    get state() {
      return state;
    },

    /** @param {() => void} listener called after every saved change */
    onChange(listener) {
      listeners.add(listener);
    },

    /**
     * Returns the player already using this name in the round, or creates one.
     * @param {string} username already normalised
     */
    join(username) {
      const existing = state.players.find((p) => p.username.toLowerCase() === username.toLowerCase());
      if (existing) return existing;
      /** @type {Player} */
      const created = {
        id: randomBytes(8).toString('hex'),
        token: randomBytes(32).toString('hex'),
        username,
        joinedAt: new Date().toISOString(),
        guesses: {},
        archived: false,
      };
      state.players.push(created);
      commit();
      return created;
    },

    findByToken(token) {
      return typeof token === 'string' && token ? state.players.find((p) => p.token === token) ?? null : null;
    },

    recordGuess(playerId, questionId, value) {
      if (!Number.isFinite(value) || value <= 0) throw new StoreError('A guess must be a positive number.', 400);
      player(playerId).guesses[questionId] = value;
      commit();
    },

    setArchived(playerId, archived) {
      player(playerId).archived = archived;
      commit();
    },

    /** @param {Phase} phase */
    setPhase(phase) {
      state.phase = phase;
      commit();
    },

    /** Keeps the finished round as round-N.json, then starts an empty one. */
    newRound() {
      if (state.players.length) copyFileSync(file, join(dataDir, `round-${state.round}.json`));
      state.round += 1;
      state.phase = { name: 'lobby' };
      state.players = [];
      commit();
    },
  };
}

function readState(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { round: 1, phase: { name: 'lobby' }, players: [] };
    throw new Error(`Cannot read ${file}: ${err.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`${file} is corrupt (${err.message}). Fix or delete it, then start again.`);
  }
  if (!parsed || !Array.isArray(parsed.players)) {
    throw new Error(`${file} is not a game snapshot. Fix or delete it, then start again.`);
  }
  return { round: parsed.round ?? 1, phase: parsed.phase ?? { name: 'lobby' }, players: parsed.players };
}

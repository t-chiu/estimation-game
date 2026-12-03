import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseQuantity } from './quantity.js';

/** @typedef {{ id: string, prompt: string, answer: number, unit: string, note: string, color: string }} Question */
/** @typedef {{ title: string, intro: string, questions: Question[] }} GameConfig */

const DEFAULT_TITLE = 'Estimation game';

/** @param {string} path @returns {GameConfig} */
export function loadConfig(path) {
  const file = basename(path);
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    throw new Error(`${file}: cannot read the file (${err.code ?? err.message}).`);
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`${file}: this is not valid JSON (${err.message}).`);
  }
  return parseConfig(raw, file);
}

function parseConfig(raw, file) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${file}: the top level must be an object with a "questions" list.`);
  }
  if (!Array.isArray(raw.questions) || raw.questions.length === 0) {
    throw new Error(`${file}: "questions" must be a list with at least one question.`);
  }
  const questions = raw.questions.map((entry, i) => parseQuestion(entry, i, file));
  const seen = new Map();
  questions.forEach((q, i) => {
    if (seen.has(q.id)) {
      throw new Error(`${file}: question ${i + 1} reuses the id "${q.id}" from question ${seen.get(q.id) + 1}. Ids must be unique.`);
    }
    seen.set(q.id, i);
  });
  return {
    title: textOr(raw.title, DEFAULT_TITLE),
    intro: textOr(raw.intro, ''),
    questions,
  };
}

function parseQuestion(entry, i, file) {
  const position = i + 1;
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error(`${file}: question ${position} must be an object.`);
  }
  const prompt = textOr(entry.question, '');
  if (!prompt) throw new Error(`${file}: question ${position} has no question text.`);
  const answer = parseQuantity(entry.answer);
  if (answer === null) {
    const shown = entry.answer === undefined ? '(missing)' : JSON.stringify(entry.answer);
    throw new Error(
      `${file}: question ${position} (${JSON.stringify(shorten(prompt))}) has no usable answer: ${shown}. Use a positive number like 2500000 or "2.5 million".`,
    );
  }
  return {
    id: textOr(entry.id, `q${position}`),
    prompt,
    answer,
    unit: textOr(entry.unit, ''),
    note: textOr(entry.note, ''),
    color: textOr(entry.color, ''),
  };
}

function textOr(value, fallback) {
  if (typeof value !== 'string') return fallback;
  return value.trim() || fallback;
}

function shorten(text) {
  return text.length > 30 ? `${text.slice(0, 30)}...` : text;
}

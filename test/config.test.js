import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.js';

const dir = mkdtempSync(join(tmpdir(), 'estimation-config-'));
after(() => rmSync(dir, { recursive: true, force: true }));

let n = 0;
function load(contents) {
  const path = join(dir, `${n++}-questions.json`);
  writeFileSync(path, typeof contents === 'string' ? contents : JSON.stringify(contents));
  return () => loadConfig(path);
}

const q = (extra) => ({ question: 'How many?', answer: 10, ...extra });

test('applies defaults for title, intro, ids, unit, note and color', () => {
  const config = load({ questions: [q(), q({ answer: '2.5 million', unit: 'x', note: 'why', color: 'wow' })] })();
  assert.equal(config.title, 'Estimation game');
  assert.equal(config.intro, '');
  assert.deepEqual(config.questions.map((x) => x.id), ['q1', 'q2']);
  assert.equal(config.questions[0].unit, '');
  assert.equal(config.questions[1].answer, 2.5e6);
  assert.equal(config.questions[1].note, 'why');
  assert.deepEqual(config.questions.map((x) => x.color), ['', 'wow']);
});

test('keeps explicit ids, title and intro', () => {
  const config = load({ title: 'Party', intro: 'Hi', questions: [q({ id: 'pool' })] })();
  assert.equal(config.title, 'Party');
  assert.equal(config.intro, 'Hi');
  assert.equal(config.questions[0].id, 'pool');
});

test('the shipped questions file is valid', () => {
  const config = loadConfig(new URL('../questions.json', import.meta.url).pathname);
  assert.equal(config.questions.length, 7);
  assert.equal(config.questions[1].answer, 2.9e9);
});

test('invalid JSON includes the parser message', () => {
  assert.throws(load('{ nope'), /questions\.json: this is not valid JSON \(.+\)/);
});

test('a missing file is reported by name', () => {
  assert.throws(() => loadConfig(join(dir, 'absent.json')), /absent\.json: cannot read the file/);
});

test('needs at least one question', () => {
  assert.throws(load({ questions: [] }), /"questions" must be a list with at least one question/);
  assert.throws(load({}), /"questions" must be a list/);
});

test('empty question text names the position', () => {
  assert.throws(load({ questions: [q(), q({ question: '  ' })] }), /question 2 has no question text/);
});

test('an unusable answer names the question and shows the value', () => {
  assert.throws(
    load({ questions: [q(), q(), q({ question: 'How many things are there in the world?', answer: 'lots' })] }),
    /^Error: .*questions\.json: question 3 \("How many things are there in t\.\.\."\) has no usable answer: "lots"\. Use a positive number like 2500000 or "2\.5 million"\.$/,
  );
  assert.throws(load({ questions: [{ question: 'Q?' }] }), /has no usable answer: \(missing\)/);
});

test('answers of zero or below are rejected', () => {
  assert.throws(load({ questions: [q({ answer: 0 })] }), /has no usable answer: 0/);
  assert.throws(load({ questions: [q({ answer: -4 })] }), /has no usable answer: -4/);
  assert.throws(load({ questions: [q({ answer: '-4' })] }), /has no usable answer: "-4"/);
});

test('duplicate ids are rejected', () => {
  assert.throws(load({ questions: [q({ id: 'a' }), q({ id: 'a' })] }), /question 2 reuses the id "a" from question 1/);
  assert.throws(load({ questions: [q(), q({ id: 'q1' })] }), /question 2 reuses the id "q1"/);
});

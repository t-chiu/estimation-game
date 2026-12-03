import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatFactor, formatQuantity, parseQuantity } from '../src/quantity.js';

const accepted = [
  ['1234', 1234],
  ['1,234,567', 1234567],
  ['0.5', 0.5],
  ['.5', 0.5],
  ['  42  ', 42],
  ['1.5e9', 1.5e9],
  ['8e9', 8e9],
  ['10^9', 1e9],
  ['1.5 x 10^9', 1.5e9],
  ['1.5*10^9', 1.5e9],
  ['1.5 × 10^9', 1.5e9],
  ['3.72 X 10 ^ 13', 3.72e13],
  ['2k', 2000],
  ['3 thousand', 3000],
  ['2.5 million', 2.5e6],
  ['2.5Million', 2.5e6],
  ['4m', 4e6],
  ['4 mil', 4e6],
  ['2.9 billion', 2.9e9],
  ['1b', 1e9],
  ['1 bn', 1e9],
  ['37 trillion', 37e12],
  ['37T', 37e12],
  ['2 tn', 2e12],
  ['1.1 quadrillion', 1.1e15],
  ['3 quintillion', 3e18],
  ['1.1 thousand', 1100],
  ['1.1 x 10^3', 1100],
  ['10^-3', 0.001],
  ['365*24*3600', 31536000],
  ['365 x 24 x 3600', 31536000],
  ['50 × 25 × 2 × 1000', 2500000],
  ['2 million / 4', 500000],
  ['1 million + 500k', 1500000],
  ['8 billion ÷ 2', 4e9],
  ['2^10', 1024],
  ['2^3^2', 512],
  ['(1 + 2) * 3', 9],
  ['10 - 4', 6],
  [31536000, 31536000],
];

const rejected = ['', '   ', '-5', '0', '0.0', 'abc', '12 apples', 'Infinity', '1e999', '1,2', '12 constructor', '10^', 'million', '1..5', '5e', '2 *', '* 2', '(2', '2)', '()', '5 - 10', '1/0', '2 3', '2 million 3', '2 million million', '2 x', '3 ^', '1 + abc', null, undefined, {}, -3, 0, NaN, Infinity];

test('parseQuantity accepts common notations', () => {
  for (const [text, expected] of accepted) {
    assert.equal(parseQuantity(text), expected, `parse ${JSON.stringify(text)}`);
  }
});

test('parseQuantity rejects everything else', () => {
  for (const text of rejected) {
    assert.equal(parseQuantity(text), null, `reject ${JSON.stringify(text)}`);
  }
});

test('formatQuantity reads naturally', () => {
  const cases = [
    [1234, '1,234'],
    [50000, '50,000'],
    [999999.6, '1 million'],
    [2.5e6, '2.5 million'],
    [2.9e9, '2.9 billion'],
    [37e12, '37 trillion'],
    [1.234e6, '1.23 million'],
    [999.9e6, '1 billion'],
    [0.004, '0.004'],
    [3.14159, '3.14'],
    [250, '250'],
    [999.7, '1,000'],
    [3.2e21, '3.2 × 10^21'],
    [1e-7, '1 × 10^-7'],
  ];
  for (const [n, expected] of cases) assert.equal(formatQuantity(n), expected, `format ${n}`);
});

test('formatting then parsing returns the same value to 3 significant digits', () => {
  for (const text of ['2.5 million', '37 trillion', '50,000', '0.004', '8e9', '3 quintillion', '3.2 × 10^22']) {
    const original = parseQuantity(text);
    const again = parseQuantity(formatQuantity(original));
    assert.ok(Math.abs(again - original) / original < 0.005, `${text} -> ${formatQuantity(original)}`);
  }
});

test('formatFactor reads as a number of times', () => {
  assert.equal(formatFactor(1), '1.00×');
  assert.equal(formatFactor(2.4), '2.40×');
  assert.equal(formatFactor(45.67), '45.7×');
  assert.equal(formatFactor(2500000), '2.5 million×');
});

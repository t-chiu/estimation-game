const MAGNITUDE_EXPONENTS = {
  k: 3, thousand: 3,
  m: 6, mil: 6, million: 6,
  b: 9, bn: 9, billion: 9,
  t: 12, tn: 12, trillion: 12,
  quadrillion: 15,
  quintillion: 18,
};

const TOKEN = /\s*(?:(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)(?:e([+-]?\d+))?|([a-z]+)|([-+*/^()×÷]))/y;
const OPERATOR_ALIASES = { x: '*', '×': '*', '÷': '/' };

/** @param {string | number} input @returns {number | null} */
export function parseQuantity(input) {
  let value;
  if (typeof input === 'number') value = input;
  else if (typeof input === 'string') value = evaluate(input.trim().toLowerCase());
  else return null;
  if (!Number.isFinite(value) || value <= 0) return null;
  // Arithmetic leaves float noise, so 1.1 x 10^3 would come out as 1100.0000000000002.
  return Number(value.toPrecision(15));
}

function tokenize(text) {
  const tokens = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const match = TOKEN.exec(text);
    if (!match) return null;
    const [, digits, exponent = '0', word, symbol] = match;
    if (digits !== undefined) tokens.push({ digits: digits.replaceAll(',', ''), exponent: Number(exponent) });
    else if (symbol !== undefined || Object.hasOwn(OPERATOR_ALIASES, word)) tokens.push({ op: OPERATOR_ALIASES[symbol ?? word] ?? symbol });
    else tokens.push({ word });
  }
  return tokens;
}

function evaluate(text) {
  const tokens = tokenize(text);
  if (!tokens) return NaN;
  let i = 0;
  const take = (...ops) => (ops.includes(tokens[i]?.op) ? tokens[i++].op : null);

  function sum() {
    let value = product();
    for (let op = take('+', '-'); op; op = take('+', '-')) value = op === '+' ? value + product() : value - product();
    return value;
  }
  function product() {
    let value = signed();
    for (let op = take('*', '/'); op; op = take('*', '/')) value = op === '*' ? value * signed() : value / signed();
    return value;
  }
  function signed() {
    if (take('-')) return -signed();
    if (take('+')) return signed();
    const base = atom();
    return take('^') ? base ** signed() : base;
  }
  function atom() {
    const token = tokens[i++];
    if (token?.op === '(') {
      const value = sum();
      return take(')') ? value : NaN;
    }
    if (token?.digits === undefined) return NaN;
    const word = tokens[i]?.word;
    const magnitude = word !== undefined && Object.hasOwn(MAGNITUDE_EXPONENTS, word);
    if (magnitude) i++;
    // Shifting the exponent keeps 1.1 thousand exactly 1100.
    return Number(`${token.digits}e${token.exponent + (magnitude ? MAGNITUDE_EXPONENTS[word] : 0)}`);
  }

  const value = sum();
  return i === tokens.length ? value : NaN;
}

const WORD_UNITS = [
  [1e18, 'quintillion'],
  [1e15, 'quadrillion'],
  [1e12, 'trillion'],
  [1e9, 'billion'],
  [1e6, 'million'],
];

/** @param {number} n */
export function formatQuantity(n) {
  if (!Number.isFinite(n) || n <= 0) return String(n);
  if (n >= 1e21 || n < 1e-6) return scientific(n);
  if (n >= 1e6) return formatWords(n);
  if (n >= 1000) {
    const rounded = Math.round(n);
    return rounded >= 1e6 ? '1 million' : rounded.toLocaleString('en-US');
  }
  const rounded = Number(n.toPrecision(3));
  return rounded >= 1000 ? '1,000' : String(rounded);
}

function formatWords(n) {
  const i = WORD_UNITS.findIndex(([size]) => n >= size);
  const [size, name] = WORD_UNITS[i];
  const scaled = Number((n / size).toPrecision(3));
  if (scaled < 1000) return `${scaled} ${name}`;
  return i === 0 ? scientific(n) : `1 ${WORD_UNITS[i - 1][1]}`;
}

function scientific(n) {
  const [mantissa, exponent] = n.toExponential(2).split('e');
  return `${Number(mantissa)} × 10^${Number(exponent)}`;
}

/** @param {number} factor */
export function formatFactor(factor) {
  if (factor < 10) return `${factor.toFixed(2)}×`;
  if (factor < 100) return `${factor.toFixed(1)}×`;
  return `${formatQuantity(factor)}×`;
}

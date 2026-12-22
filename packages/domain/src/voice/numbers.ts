/**
 * Deterministic English number-word parser for the supported voice grammar.
 * Handles values like "sixty-two point five" and "one hundred and thirty-five".
 * Returns null for malformed or ambiguous input; never guesses.
 */
const UNITS: Record<string, number> = {
  zero: 0,
  oh: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};

const TENS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

function normalize(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/[.,!?;:]/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter((t) => t.length > 0);
}

type LastKind = 'unit' | 'tens' | 'scale' | 'start';

function parseIntegerTokens(tokens: readonly string[]): number | null {
  if (tokens.length === 0) return null;
  let total = 0;
  let current = 0;
  let sawNumber = false;
  let lastKind: LastKind = 'start';
  let groupScaled = false;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] ?? '';
    if (token === 'and') {
      if (!sawNumber) return null;
      continue;
    }
    if (token === 'a' || token === 'an') {
      const next = tokens[i + 1];
      if (next !== 'hundred' && next !== 'thousand') return null;
      current += 1;
      sawNumber = true;
      lastKind = 'unit';
      continue;
    }
    if (token in UNITS) {
      if (lastKind === 'unit') return null;
      current += UNITS[token] ?? 0;
      sawNumber = true;
      lastKind = 'unit';
      continue;
    }
    if (token in TENS) {
      if (lastKind === 'unit' || lastKind === 'tens') return null;
      current += TENS[token] ?? 0;
      sawNumber = true;
      lastKind = 'tens';
      continue;
    }
    if (token === 'hundred') {
      if (lastKind === 'tens' || groupScaled) return null;
      current = Math.max(1, current) * 100;
      sawNumber = true;
      lastKind = 'scale';
      groupScaled = true;
      continue;
    }
    if (token === 'thousand') {
      if (groupScaled && current === 0) return null;
      total += Math.max(1, current) * 1000;
      current = 0;
      sawNumber = true;
      lastKind = 'scale';
      groupScaled = false;
      continue;
    }
    if (/^\d+$/.test(token)) {
      if (lastKind === 'unit' || lastKind === 'tens') return null;
      current += Number(token);
      sawNumber = true;
      lastKind = 'unit';
      continue;
    }
    return null;
  }
  if (!sawNumber) return null;
  return total + current;
}

export function parseEnglishNumber(input: string): number | null {
  const raw = input.trim();
  if (raw.length === 0) return null;
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  const tokens = normalize(raw);
  if (tokens.length === 0) return null;
  const pointIndex = tokens.indexOf('point');
  if (pointIndex === -1) return parseIntegerTokens(tokens);
  const intPart = parseIntegerTokens(tokens.slice(0, pointIndex));
  const decTokens = tokens.slice(pointIndex + 1);
  if (intPart === null || intPart < 0 || decTokens.length === 0) return null;
  let decStr = '';
  for (const token of decTokens) {
    if (token in UNITS && (UNITS[token] ?? 0) < 10) {
      decStr += String(UNITS[token]);
    } else if (/^\d$/.test(token)) {
      decStr += token;
    } else {
      return null;
    }
  }
  if (decStr.length === 0) return null;
  return Number(`${intPart}.${decStr}`);
}

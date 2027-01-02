/**
 * Dice Roller Parser
 * Dice Roller Parser Specification
 *
 * Supports:
 * - Basic notation: 1d20, 2d6+3, 3d10-2
 * - Multiple dice: 2d6+1d4+3
 * - Keep highest/lowest: 4d6kh3, 2d20kl1
 * - Drop lowest: 4d6dl1
 * - Percentile: d% is d100
 * - Advantage/Disadvantage: adv, dis (2d20kh1, 2d20kl1), or either word
 *   after a roll with one d20 (d20+5 adv), which rolls that d20 twice
 * - Counting successes: 6d6>=5 and 6d6<=2 count the dice at or above, or at
 *   or below, a number; 10d6=2,4,6x2 counts the dice showing a listed face,
 *   a face with x2 counting twice. The term stands in the roll as its count
 * - Operators: +, -, *, /, and a sign before any term; multiplication and
 *   division first, then left to right, and a fractional total rounded down
 *
 * Anti-abuse limits:
 * - Max 100 dice per expression
 * - Max die size: d1000
 * - Max modifier: ±9999
 * - Expression max length: 200 chars
 * - Every total it could give fits the dice log's 32-bit integer, and it can
 *   never divide by zero
 *
 * The same file is in backend/src/utils and frontend/src/utils, byte for byte
 * (visionParity.test.ts): the server rolls by it, and so does a paused table
 * in the browser, so the two cannot read an expression differently. It
 * imports nothing, which is what lets both use it.
 */

// Limits
const MAX_DICE = 100;
const MAX_DIE_SIZE = 1000;
const MAX_MODIFIER = 9999;
export const MAX_EXPRESSION_LENGTH = 200;
/** The dice log stores a total as a 32-bit integer. */
const MIN_TOTAL = -2147483648;
const MAX_TOTAL = 2147483647;
const MAX_COUNTED_FACES = 20;
/**
 * What a number of more than nine digits, after its leading zeros, is read
 * as: past every limit, and still a whole number.
 */
const PAST_EVERY_LIMIT = 1_000_000_000;

const OPERATORS = ['+', '-', '*', '/'];

const SUCCESS_FORM = 'A success count is written with >=, <= or = and no spaces, as in "6d6>=5" or "6d6=2,4,6"';
const KEEP_OR_COUNT = 'A term either keeps or drops dice or counts successes, one of the two';
/**
 * The single signs a font draws for >= and <=, and the full-width >, < and =
 * an input method may type: a player who read the joined sign types it.
 */
const SINGLE_SIGNS = /[\u2264\u2265\uff1c\uff1d\uff1e]/;
const SINGLE_SIGN = 'Write >= or <= with two characters, as in "6d6>=5"';

// Interfaces

export const SUCCESS_COMPARISONS = ['>=', '<=', '='] as const;
export type SuccessComparison = (typeof SUCCESS_COMPARISONS)[number];
/** One listed face of an `=` term, and how many successes a die showing it is. */
export interface CountedFace { face: number; counts: 1 | 2 }

export interface DiceRoll {
  type: 'dice' | 'modifier';
  notation?: string;
  count?: number;
  sides?: number;
  /** Every die, in the order rolled. */
  results?: number[];
  /** The dice that make the total; for a term that counts, each die that counted, once each, in the order rolled. */
  kept?: number[];
  /** The kept dice added up; for a term that counts, how many successes, a face with x2 counting two. */
  total?: number;
  value?: number; // For modifiers
  modifier?: 'kh' | 'kl' | 'dl'; // Keep highest, keep lowest, drop lowest
  modifierCount?: number;
  /** For a term that counts successes: how a die is compared. */
  compare?: SuccessComparison;
  /** For >= and <=: the number a die is compared with. */
  threshold?: number;
  /** For =: the faces that count, in the order written. */
  faces?: CountedFace[];
}

export interface RollResult {
  expression: string;
  rolls: DiceRoll[];
  total: number;
  formula: string;
}

export class DiceParserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DiceParserError';
  }
}

/** How a term that counts successes counts each die. */
export type Success = { compare: '>=' | '<='; threshold: number } | { compare: '='; faces: CountedFace[] };

/** One dice term, read and checked but not yet rolled. */
interface DiceTerm {
  notation: string;
  count: number;
  sides: number;
  modifier?: 'kh' | 'kl' | 'dl';
  modifierCount?: number;
  success?: Success;
}

/** What follows a term's dice, read for its form; its numbers are checked once the die's size is known. */
type TermForm =
  | { kind: 'sum' }
  | { kind: 'keep'; modifier: 'kh' | 'kl' | 'dl'; modifierCount: number }
  | { kind: 'threshold'; compare: '>=' | '<='; digits: string }
  | { kind: 'faces'; faces: { digits: string; counts: 1 | 2 }[] };

/** The keep that "adv" and "dis" give a d20 rolled twice, or undefined for any other word. */
function rollTwiceKeep(word: string): 'kh' | 'kl' | undefined {
  const lower = word.toLowerCase();
  if (lower === 'adv') return 'kh';
  if (lower === 'dis') return 'kl';
  return undefined;
}

/** One d20 rolled twice, keeping the higher (kh) or the lower (kl). */
function rolledTwice(keep: 'kh' | 'kl'): DiceTerm {
  return { notation: `2d20${keep}1`, count: 2, sides: 20, modifier: keep, modifierCount: 1 };
}

/** Whether a token names dice: "2d6", "d%", "6d6>=5". */
function namesDice(token: string): boolean {
  return /d(\d|%)/i.test(token);
}

/** Whether a token is a dice term, to be read by readDiceTerm: "2d6", "d%", "adv". */
function isDiceToken(token: string): boolean {
  return namesDice(token) || rollTwiceKeep(token) !== undefined;
}

/** Whether text holds <, > or =, which only a count writes. */
function hasComparison(text: string): boolean {
  return /[<>=]/.test(text);
}

/** Whether a character is <, > or =. */
function isComparison(char: string | undefined): boolean {
  return char === '<' || char === '>' || char === '=';
}

/** Whether a character is x, in either case. */
function isTimes(char: string | undefined): boolean {
  return char === 'x' || char === 'X';
}

/** The digits 0 to 9 at the start of text, read one character at a time. */
function leadingDigits(text: string): string {
  let end = 0;
  while (end < text.length && text[end] >= '0' && text[end] <= '9') end += 1;
  return text.slice(0, end);
}

/** Whether text starts with kh, kl or dl, in either case. */
function startsWithKeep(text: string): boolean {
  return /^(kh|kl|dl)/i.test(text);
}

/**
 * A run of digits as a number, judged by its length first: one of more than
 * nine digits after its leading zeros is past every limit, so two hundred
 * nines read as PAST_EVERY_LIMIT and never as Infinity or a rounded number.
 */
function wholeNumber(digits: string): number {
  let start = 0;
  while (start < digits.length - 1 && digits[start] === '0') start += 1;
  const significant = digits.slice(start);
  return significant.length > 9 ? PAST_EVERY_LIMIT : Number(significant);
}

/**
 * Whether a token is a list of faces that ends in a plain face, as "6d6=2,4"
 * does and "6d6=6x2" does not. A minus and a digit straight after it would
 * read as a range of faces, which the list does not have.
 */
function endsInListedFace(token: string): boolean {
  if (!namesDice(token)) return false;
  const equals = token.indexOf('=');
  if (equals <= 0 || isComparison(token[equals - 1])) return false;
  const last = token.slice(Math.max(equals, token.lastIndexOf(',')) + 1);
  return last !== '' && leadingDigits(last) === last;
}

/**
 * Whether a space has split a count, as in "6d6 >=5", "6d6>= 5", "6d6=2 ,4"
 * or "6d6=6 x2": `before` is the dice term before the space, `after` what
 * follows it.
 */
function spaceInCount(before: string, after: string): boolean {
  if (!namesDice(before)) return false;
  const last = before[before.length - 1];
  const first = after[0];
  if (isComparison(last) || last === ',' || isComparison(first) || first === ',') return true;
  return hasComparison(before) && (isTimes(last) || isTimes(first));
}

/**
 * A roll followed by a space and "adv" or "dis", such as "d20+5 adv": the
 * roll, and the word, read from the end of the text. A word after an
 * operator ("5+adv") is a term of its own, and is left in the roll.
 */
function splitRollTwice(expression: string): { roll: string; twice?: { word: string; keep: 'kh' | 'kl' } } {
  const trimmed = expression.trimEnd();
  const word = trimmed.slice(-3);
  const keep = rollTwiceKeep(word);
  if (keep === undefined) return { roll: expression };
  const before = trimmed.slice(0, -3);
  const roll = before.trimEnd();
  if (roll.length === before.length || roll.length === 0 || OPERATORS.includes(roll[roll.length - 1])) {
    return { roll: expression };
  }
  return { roll, twice: { word, keep } };
}

/**
 * Roll a single die
 */
function rollDie(sides: number): number {
  return Math.floor(Math.random() * sides) + 1;
}

/**
 * What follows a term's dice: nothing, a keep or drop ("kh3"), or a count
 * (">=5", "<=2", "=2,4,6x2"). Read by hand, one piece at a time, and the
 * list of faces split on its commas; only the form is checked here.
 */
function readTermForm(rest: string, token: string): TermForm {
  if (rest === '') return { kind: 'sum' };

  if (startsWithKeep(rest)) {
    const digits = leadingDigits(rest.slice(2));
    const after = rest.slice(2 + digits.length);
    if (isComparison(after[0])) throw new DiceParserError(KEEP_OR_COUNT);
    if (digits === '' || after !== '') throw new DiceParserError(`Invalid dice notation: ${token}`);
    return { kind: 'keep', modifier: rest.slice(0, 2).toLowerCase() as 'kh' | 'kl' | 'dl', modifierCount: parseInt(digits, 10) };
  }

  if (!isComparison(rest[0])) throw new DiceParserError(`Invalid dice notation: ${token}`);

  if (rest[0] === '=') {
    const body = rest.slice(1);
    if (hasComparison(body)) throw new DiceParserError(SUCCESS_FORM);
    const faces = body.split(',').map(readCountedFace);
    if (faces.length > MAX_COUNTED_FACES) throw new DiceParserError(`At most ${MAX_COUNTED_FACES} faces may follow =`);
    return { kind: 'faces', faces };
  }

  // ">" or "<" on its own is not taken: ">=6" says "more than 5".
  if (rest[1] !== '=') throw new DiceParserError(SUCCESS_FORM);
  const body = rest.slice(2);
  if (hasComparison(body)) throw new DiceParserError(SUCCESS_FORM);
  const digits = leadingDigits(body);
  const after = body.slice(digits.length);
  if (digits !== '' && startsWithKeep(after)) throw new DiceParserError(KEEP_OR_COUNT);
  if (digits === '' || after !== '') throw new DiceParserError(SUCCESS_FORM);
  return { kind: 'threshold', compare: rest[0] === '>' ? '>=' : '<=', digits };
}

/** One face of a list after =: its digits, then nothing or x2. */
function readCountedFace(piece: string): { digits: string; counts: 1 | 2 } {
  const digits = leadingDigits(piece);
  if (digits === '') throw new DiceParserError(SUCCESS_FORM);
  const after = piece.slice(digits.length);
  if (after === '') return { digits, counts: 1 };
  if (startsWithKeep(after)) throw new DiceParserError(KEEP_OR_COUNT);
  if (!isTimes(after[0])) throw new DiceParserError(SUCCESS_FORM);
  const times = after.slice(1);
  if (times === '2') return { digits, counts: 2 };
  if (startsWithKeep(times.slice(leadingDigits(times).length))) throw new DiceParserError(KEEP_OR_COUNT);
  throw new DiceParserError('Only x2 may follow a face, to count it twice');
}

/**
 * Read a single dice term like "2d6", "4d6kh3", "2d20kl1", "4d6dl1", "d%",
 * "6d6>=5", "10d6=2,4,6x2" or "adv". Its notation is written in lower case,
 * with d% as d100.
 */
function readDiceTerm(token: string): DiceTerm {
  const keep = rollTwiceKeep(token);
  if (keep) return rolledTwice(keep);

  // The count and the die (2d6, d20, d%), then whatever follows them.
  const text = token.trim();
  const head = /^(\d*)d(\d+|%)/i.exec(text);
  if (!head) {
    throw new DiceParserError(`Invalid dice notation: ${token}`);
  }
  const form = readTermForm(text.slice(head[0].length), token);

  const notation = text.toLowerCase().replace('d%', 'd100');
  const count = head[1] ? parseInt(head[1], 10) : 1;
  const sides = head[2] === '%' ? 100 : parseInt(head[2], 10);

  // Validation
  if (count > MAX_DICE) {
    throw new DiceParserError(`Too many dice. Maximum ${MAX_DICE} per roll.`);
  }

  if (sides > MAX_DIE_SIZE) {
    throw new DiceParserError(`Die size too large. Maximum d${MAX_DIE_SIZE}.`);
  }

  if (sides < 1) {
    throw new DiceParserError(`Invalid die size: d${sides}. Must be at least 1.`);
  }

  if (form.kind === 'sum') return { notation, count, sides };
  if (form.kind === 'keep') return { notation, count, sides, modifier: form.modifier, modifierCount: form.modifierCount };

  if (form.kind === 'threshold') {
    const threshold = wholeNumber(form.digits);
    if (threshold < 1 || threshold > sides) {
      throw new DiceParserError('The number after >= or <= is from 1 to the size of the die');
    }
    return { notation, count, sides, success: { compare: form.compare, threshold } };
  }

  const faces: CountedFace[] = [];
  for (const listed of form.faces) {
    const face = wholeNumber(listed.digits);
    if (face < 1 || face > sides) {
      throw new DiceParserError('A face after = is from 1 to the size of the die');
    }
    if (faces.some((counted) => counted.face === face)) {
      throw new DiceParserError('A face after = is written once; x2 after it counts it twice');
    }
    faces.push({ face, counts: listed.counts });
  }
  return { notation, count, sides, success: { compare: '=', faces } };
}

/** How many of a term's dice count towards its total. */
function keptCount(term: DiceTerm): number {
  if (term.modifier === undefined || term.modifierCount === undefined) return term.count;
  if (term.modifier === 'dl') return Math.max(term.count - term.modifierCount, 0);
  return Math.min(term.modifierCount, term.count);
}

/** How many successes a die showing `face` is. */
export function successesOf(success: Success, face: number): 0 | 1 | 2 {
  if (success.compare === '=') return success.faces.find((counted) => counted.face === face)?.counts ?? 0;
  if (success.compare === '>=') return face >= success.threshold ? 1 : 0;
  return face <= success.threshold ? 1 : 0;
}

/** The lowest and highest a term can come to: its kept dice all 1s or all its highest face, or a count from none to all. */
function termRange(term: DiceTerm): Range {
  if (term.success !== undefined) {
    const twice = term.success.compare === '=' && term.success.faces.some((counted) => counted.counts === 2);
    return [0, twice ? term.count * 2 : term.count];
  }
  const kept = keptCount(term);
  return [kept, kept * term.sides];
}

/** Roll a dice term. */
function rollDiceTerm(term: DiceTerm): DiceRoll {
  const results: number[] = [];
  for (let i = 0; i < term.count; i++) {
    results.push(rollDie(term.sides));
  }

  const success = term.success;
  if (success !== undefined) {
    return {
      type: 'dice',
      notation: term.notation,
      count: term.count,
      sides: term.sides,
      results,
      kept: results.filter((face) => successesOf(success, face) > 0),
      total: results.reduce((sum, face) => sum + successesOf(success, face), 0),
      ...success,
    };
  }

  // Keep highest or lowest N, or drop the lowest N
  let kept: number[] = [...results];
  if (term.modifier === 'kh') {
    kept = [...results].sort((a, b) => b - a).slice(0, term.modifierCount);
  } else if (term.modifier === 'kl') {
    kept = [...results].sort((a, b) => a - b).slice(0, term.modifierCount);
  } else if (term.modifier === 'dl') {
    kept = [...results].sort((a, b) => a - b).slice(term.modifierCount);
  }

  return {
    type: 'dice',
    notation: term.notation,
    count: term.count,
    sides: term.sides,
    results,
    kept,
    total: kept.reduce((sum, val) => sum + val, 0),
    modifier: term.modifier,
    modifierCount: term.modifierCount,
  };
}

/**
 * Tokenize expression into dice expressions, operators, and numbers
 *
 * Spaces separate tokens and are otherwise ignored, so `1d20 + 5` reads as
 * `1d20+5`. Two terms with only a space between them are refused: removing
 * the space first turned `1d20 5` into a 205-sided die. Tokens are kept as
 * typed, so a refusal quotes what the user wrote.
 */
function tokenize(expression: string): string[] {
  const tokens: string[] = [];
  let currentToken = '';

  const endToken = () => {
    if (!currentToken) return;
    const previous = tokens[tokens.length - 1];
    if (previous !== undefined && !OPERATORS.includes(previous)) {
      // "adv" or "dis" straight after a term, with more of the roll after
      // it ("d20 adv 5"; one that ends the roll was taken off before). An
      // operator on either side would make another roll, so say where the
      // word goes.
      if (rollTwiceKeep(currentToken) !== undefined) {
        throw new DiceParserError(`"${currentToken}" goes once, at the end of the roll, as in "d20+5 ${currentToken}"`);
      }
      if (spaceInCount(previous, currentToken)) throw new DiceParserError(SUCCESS_FORM);
      throw new DiceParserError(`Missing an operator between "${previous}" and "${currentToken}"`);
    }
    tokens.push(currentToken);
    currentToken = '';
  };

  // A minus written straight after a list's last face: a digit straight
  // after it would make "6d6=4-6", which reads as faces 4 to 6.
  let minusAfterFace = false;
  for (const char of expression) {
    if (minusAfterFace && char >= '0' && char <= '9') {
      throw new DiceParserError('Faces after = are listed one by one, as in "6d6=4,5,6"');
    }
    minusAfterFace = false;
    if (/\s/.test(char)) {
      endToken();
    } else if (OPERATORS.includes(char)) {
      minusAfterFace = char === '-' && endsInListedFace(currentToken);
      endToken();
      tokens.push(char);
    } else {
      currentToken += char;
    }
  }
  endToken();

  return tokens;
}

/** Arithmetic on whatever the expression is worked out over: numbers, or ranges of them. */
interface Arithmetic<T> {
  add(a: T, b: T): T;
  subtract(a: T, b: T): T;
  multiply(a: T, b: T): T;
  divide(a: T, b: T): T;
  negate(a: T): T;
}

/**
 * Work out tokens in the usual order: a sign before a term first, then
 * multiplication and division, then addition and subtraction, each left to
 * right. `term` gives the value of each dice term or number, by its place
 * among the tokens.
 */
function evaluate<T>(tokens: string[], term: (index: number) => T, maths: Arithmetic<T>): T {
  let position = 0;
  const incomplete = () => new DiceParserError('Failed to evaluate expression');

  const factor = (): T => {
    const token = tokens[position];
    if (token === undefined) throw incomplete();
    position += 1;
    if (token === '-') return maths.negate(factor());
    if (token === '+') return factor();
    if (OPERATORS.includes(token)) throw incomplete();
    return term(position - 1);
  };

  const product = (): T => {
    let value = factor();
    while (tokens[position] === '*' || tokens[position] === '/') {
      const operator = tokens[position];
      position += 1;
      const right = factor();
      value = operator === '*' ? maths.multiply(value, right) : maths.divide(value, right);
    }
    return value;
  };

  const sum = (): T => {
    let value = product();
    while (tokens[position] === '+' || tokens[position] === '-') {
      const operator = tokens[position];
      position += 1;
      const right = product();
      value = operator === '+' ? maths.add(value, right) : maths.subtract(value, right);
    }
    return value;
  };

  const value = sum();
  if (position !== tokens.length) throw incomplete();
  return value;
}

const numbers: Arithmetic<number> = {
  add: (a, b) => a + b,
  subtract: (a, b) => a - b,
  multiply: (a, b) => a * b,
  divide: (a, b) => a / b,
  negate: (a) => -a,
};

/** The lowest and highest a part of the expression can come to. */
type Range = [number, number];

const spread = (values: number[]): Range => [Math.min(...values), Math.max(...values)];

const ranges: Arithmetic<Range> = {
  add: ([a, b], [c, d]) => [a + c, b + d],
  subtract: ([a, b], [c, d]) => [a - d, b - c],
  multiply: ([a, b], [c, d]) => spread([a * c, a * d, b * c, b * d]),
  divide: ([a, b], [c, d]) => {
    if (c <= 0 && d >= 0) throw new DiceParserError('It could divide by zero');
    return spread([a / c, a / d, b / c, b / d]);
  },
  negate: ([a, b]) => [-b, -a],
};

/**
 * Parse dice expression and calculate result
 * @param expression Dice expression like "2d6+3", "4d6kh3", "2d20kh1+5"
 * @returns RollResult with detailed breakdown
 */
export function rollDice(expression: string): RollResult {
  // Validation
  if (!expression || expression.trim().length === 0) {
    throw new DiceParserError('Empty expression');
  }

  if (expression.length > MAX_EXPRESSION_LENGTH) {
    throw new DiceParserError(`Expression too long. Maximum ${MAX_EXPRESSION_LENGTH} characters.`);
  }

  if (SINGLE_SIGNS.test(expression)) {
    throw new DiceParserError(SINGLE_SIGN);
  }

  const originalExpression = expression;

  try {
    // Tokenize
    const { roll, twice } = splitRollTwice(expression);
    const tokens = tokenize(roll);

    if (tokens.length === 0) {
      throw new DiceParserError('Invalid expression');
    }

    // Read every term before rolling any: dice by their notation, numbers
    // within the modifier limit.
    const terms = new Map<number, DiceTerm | number>();
    let totalDiceCount = 0;
    tokens.forEach((token, index) => {
      if (OPERATORS.includes(token)) return;
      if (isDiceToken(token)) {
        terms.set(index, readDiceTerm(token));
      } else if (/^\d+$/.test(token)) {
        const value = parseInt(token, 10);
        if (value > MAX_MODIFIER) {
          throw new DiceParserError(`Modifier too large. Maximum ±${MAX_MODIFIER}.`);
        }
        terms.set(index, value);
      } else {
        throw new DiceParserError(`Invalid token: ${token}`);
      }
    });

    // "adv" or "dis" after the roll: its one d20, and it the only d20 term,
    // is rolled twice. A roll that counts successes is never rolled twice.
    if (twice) {
      const d20s = [...terms].filter((entry): entry is [number, DiceTerm] => typeof entry[1] !== 'number' && entry[1].sides === 20);
      const counts = [...terms.values()].some((read) => typeof read !== 'number' && read.success !== undefined);
      if (counts) {
        throw new DiceParserError(`"${twice.word}" cannot follow a roll that counts successes`);
      }
      if (d20s.length !== 1 || d20s[0][1].count !== 1 || d20s[0][1].modifier !== undefined) {
        throw new DiceParserError(`"${twice.word}" rolls one d20 twice, so the roll before it needs exactly one d20`);
      }
      terms.set(d20s[0][0], rolledTwice(twice.keep));
    }

    for (const read of terms.values()) {
      if (typeof read !== 'number') totalDiceCount += read.count;
    }

    // Check total dice count
    if (totalDiceCount > MAX_DICE) {
      throw new DiceParserError(`Too many dice. Maximum ${MAX_DICE} per expression.`);
    }

    // Every total the dice could give, from all of them low to all of them
    // high, must be one the dice log can store. Worked out before rolling,
    // because a check of one roll passes an expression that a higher roll
    // would break.
    const [lowest, highest] = evaluate(tokens, (index): Range => {
      const read = terms.get(index)!;
      if (typeof read === 'number') return [read, read];
      return termRange(read);
    }, ranges);
    if (Math.floor(lowest) < MIN_TOTAL || Math.floor(highest) > MAX_TOTAL) {
      throw new DiceParserError('The total could be too large');
    }

    // Roll, in the order the terms are written
    const rolls: DiceRoll[] = [];
    const values = new Map<number, number>();
    const formulaParts: string[] = [];
    tokens.forEach((token, index) => {
      const read = terms.get(index);
      if (read === undefined) {
        formulaParts.push(token);
      } else if (typeof read === 'number') {
        rolls.push({ type: 'modifier', value: read });
        values.set(index, read);
        formulaParts.push(read.toString());
      } else {
        const diceRoll = rollDiceTerm(read);
        rolls.push(diceRoll);
        values.set(index, diceRoll.total!);
        formulaParts.push(diceRoll.total!.toString());
      }
    });

    const total = Math.floor(evaluate(tokens, (index) => values.get(index)!, numbers));
    if (!Number.isFinite(total)) {
      throw new DiceParserError('Failed to evaluate expression');
    }

    return {
      expression: originalExpression,
      rolls,
      total,
      formula: formulaParts.join(' '),
    };
  } catch (error) {
    if (error instanceof DiceParserError) {
      throw error;
    }
    throw new DiceParserError(`Failed to parse expression: ${expression}`);
  }
}

/**
 * Would this expression roll?
 *
 * Answers by rolling it and throwing the result away, rather than by
 * re-implementing the rules. It used to have its own copy of the token loop,
 * which checked each token in isolation and never checked that the tokens formed
 * a usable expression — so `2d6+`, `2d6*`, `2d6+-` and `/2d6` all passed
 * validation and then threw the moment they were rolled.
 *
 * Every caller validates and then rolls, so that gap let an expression clear the
 * gate and fail immediately afterwards. It was worse for anything that *stores* a
 * validated expression — a saved dice macro, an initiative fallback — where the
 * failure arrives long after the mistake was made and with nothing to connect
 * the two.
 *
 * Two functions answering one question will drift; this is the cheap fix, and
 * `dice-parser.test.ts` pins the two verdicts together so they cannot part again.
 * The wasted roll costs nothing: the expression is capped at 100 dice. The
 * limits on the total are checked from every roll the dice could make, so one
 * roll is enough to know.
 *
 * @param expression Dice expression
 * @returns true if valid; throws DiceParserError if not
 */
export function parseDiceExpression(expression: string): boolean {
  rollDice(expression);
  return true;
}

/**
 * Whether an expression has a term that counts successes, such as
 * "1d20 + 6d6>=5". Only a count writes <, > or =, so the answer is the same
 * for an expression not yet checked and for a package's roll with its
 * placeholders still in it. A roll mode leaves such a roll as it is.
 */
export function countsSuccesses(expression: string): boolean {
  return hasComparison(expression);
}

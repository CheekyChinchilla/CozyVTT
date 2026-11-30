/**
 * Formulas: the small language a game system package writes its computed
 * fields in, such as `floor((brawn - 10) / 2)`.
 *
 * A formula is text written by whoever made the package, so this file treats
 * it as hostile. It reads the text into a tree and works the tree out; no
 * part of a formula is ever run as code.
 *
 * What a formula may hold, and nothing else:
 * - numbers: digits, with an optional decimal part (`7`, `2.5`)
 * - references: a name of lower-case letters, digits and underscores that
 *   starts with a letter, or two or three such names joined by dots
 *   (`brawn`, `hp.current`, `skills.climb.value`)
 * - `+ - * / %`, brackets and a leading minus
 * - `< <= > >= == !=`, which do not chain
 * - `and`, `or`, `not`
 * - `if(condition, a, b)`, `min`, `max`, `floor`, `ceil`, `round`, `abs`,
 *   `clamp(value, low, high)` and `lookup(table, value)`, where `table` is a
 *   bare name
 *
 * From loosest to tightest: `or`; `and`; `not`; a comparison; `+ -`;
 * `* / %`; a leading minus; a number, a reference, a call or brackets.
 * Operators of one level are worked out left to right.
 *
 * Limits: FORMULA_LIMITS. The text is checked against them as it is read, so
 * neither reading nor working out can run long or deep.
 *
 * The same file is in backend/src/utils and frontend/src/utils, byte for byte
 * (keepInStep.test.ts): the server works a sheet's computed fields out by it
 * and the page shows them by it, so the two cannot read a formula
 * differently. It imports nothing, which is what lets both use it.
 */

/** The longest formula, the most tokens in one and the deepest it may nest. */
export const FORMULA_LIMITS: { readonly length: 500; readonly tokens: 100; readonly depth: 20 } =
  Object.freeze({ length: 500, tokens: 100, depth: 20 });

/** What a formula, a field or a lookup comes to. Text comes only from a lookup or a field. */
export type FormulaValue = number | boolean | string | null;

/** The mark on a Formula's type. It exists for the compiler alone; no object holds it. */
declare const PARSED: unique symbol;

/**
 * A formula that parseFormula has read. Its tree is kept in this module and
 * found by the object itself, so a copy, or an object made anywhere else,
 * is not a formula: it has no references and comes to null. The type
 * carries a mark only parseFormula gives, so the compiler refuses an object
 * written out as one; isFormula answers the same question of any value.
 */
export interface Formula {
  readonly source: string;
  readonly [PARSED]: true;
}

export type FormulaParse =
  | { ok: true; formula: Formula }
  | { ok: false; reason: string; position: number };

type Arithmetic = '+' | '-' | '*' | '/' | '%';
type Comparison = '<' | '<=' | '>' | '>=' | '==' | '!=';
type Sign = Arithmetic | Comparison | '(' | ')' | ',' | 'and' | 'or' | 'not';

type Token =
  | { readonly kind: 'number'; readonly at: number; readonly value: number }
  | { readonly kind: 'name'; readonly at: number; readonly name: string; readonly dotted: boolean }
  | { readonly kind: 'sign'; readonly at: number; readonly sign: Sign };

type Node =
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'reference'; readonly name: string }
  | { readonly kind: 'negate'; readonly operand: Node }
  | { readonly kind: 'not'; readonly operand: Node }
  | { readonly kind: 'arithmetic'; readonly operator: Arithmetic; readonly left: Node; readonly right: Node }
  | { readonly kind: 'compare'; readonly operator: Comparison; readonly left: Node; readonly right: Node }
  | { readonly kind: 'logic'; readonly operator: 'and' | 'or'; readonly left: Node; readonly right: Node }
  | { readonly kind: 'if'; readonly condition: Node; readonly then: Node; readonly otherwise: Node }
  | { readonly kind: 'lookup'; readonly table: string; readonly value: Node }
  | { readonly kind: 'call'; readonly compute: NumberFunction; readonly values: readonly Node[] };

interface Parsed {
  readonly root: Node;
  readonly fields: readonly string[];
  readonly lookups: readonly string[];
}

/** A function over numbers. Null is its answer where it has none. */
type NumberFunction = (values: readonly number[]) => number | null;

type FormulaFunction = { readonly takes: string; readonly least: number; readonly most: number } & (
  | { readonly form: 'if' }
  | { readonly form: 'lookup' }
  | { readonly form: 'number'; readonly compute: NumberFunction }
);

const one = (compute: (value: number) => number): NumberFunction => ([value]) => compute(value);

/**
 * Every function a formula can call. A name from a formula is looked up here
 * with Map.get and nowhere else, so no name reaches an object's own members.
 */
const FUNCTIONS: ReadonlyMap<string, FormulaFunction> = new Map<string, FormulaFunction>()
  .set('if', { form: 'if', takes: 'if takes 3 values', least: 3, most: 3 })
  .set('lookup', { form: 'lookup', takes: 'lookup takes 2 values', least: 2, most: 2 })
  .set('min', { form: 'number', takes: 'min takes 2 or more values', least: 2, most: Infinity, compute: (values) => Math.min(...values) })
  .set('max', { form: 'number', takes: 'max takes 2 or more values', least: 2, most: Infinity, compute: (values) => Math.max(...values) })
  .set('floor', { form: 'number', takes: 'floor takes 1 value', least: 1, most: 1, compute: one(Math.floor) })
  .set('ceil', { form: 'number', takes: 'ceil takes 1 value', least: 1, most: 1, compute: one(Math.ceil) })
  // round: a half rounds away from zero, so round(-2.5) is -3.
  .set('round', { form: 'number', takes: 'round takes 1 value', least: 1, most: 1, compute: one((value) => Math.sign(value) * Math.round(Math.abs(value))) })
  .set('abs', { form: 'number', takes: 'abs takes 1 value', least: 1, most: 1, compute: one(Math.abs) })
  .set('clamp', {
    form: 'number',
    takes: 'clamp takes 3 values',
    least: 3,
    most: 3,
    compute: ([value, low, high]) => (low > high ? null : Math.min(Math.max(value, low), high)),
  });

const WORD_SIGNS: ReadonlyMap<string, Sign> = new Map<string, Sign>().set('and', 'and').set('or', 'or').set('not', 'not');

/**
 * The words a formula keeps for itself. One written alone is a sign and never
 * a reference, so nothing a formula is to read can have one as its name.
 */
export const FORMULA_WORDS: readonly string[] = Object.freeze(Array.from(WORD_SIGNS.keys()));

const ONE_CHARACTER_SIGNS: ReadonlyMap<string, Sign> = new Map<string, Sign>()
  .set('+', '+').set('-', '-').set('*', '*').set('/', '/').set('%', '%').set('(', '(').set(')', ')').set(',', ',');

/**
 * Why a formula is refused. Each is a fixed sentence: a refusal says where,
 * and never repeats what was written there.
 */
const REASONS = {
  notText: 'A formula is written as text',
  empty: 'The formula is empty',
  tooLong: `A formula is at most ${FORMULA_LIMITS.length} characters`,
  tooManyTokens: `A formula is at most ${FORMULA_LIMITS.tokens} numbers, names and signs`,
  tooDeep: `Brackets, functions and leading signs nest at most ${FORMULA_LIMITS.depth} deep`,
  stray: 'This character is not part of a formula',
  text: 'Text cannot be written in a formula',
  dot: 'A dot belongs inside a number or a name; a value has no parts to read',
  name: 'A name is lower-case letters, digits and underscores, and starts with a letter',
  parts: 'A name has at most three parts, joined by dots',
  number: 'The number is too large',
  assignment: 'A single = is not part of a formula; == compares',
  unknownFunction: 'This is not a function a formula can call',
  table: 'The first value of lookup is the bare name of a table',
  value: 'A number, a name, a function or an opening bracket belongs here',
  end: 'The formula should end here, or go on with a sign such as + or <',
  close: 'A closing bracket belongs here',
  commaOrClose: 'A comma or a closing bracket belongs here',
  unmatched: 'This closing bracket has no opening one',
  chained: 'Comparisons do not chain; join two with and',
  unreadable: 'The formula could not be read',
} as const;

/** Why and where a formula is refused, on its way out of the parser. */
interface Refusal {
  readonly reason: string;
  readonly position: number;
}

/** The refusals `refuse` has thrown, so parseFormula knows one when it catches it. */
const REFUSALS = new WeakSet<object>();

/** Stop reading. What it throws is caught by parseFormula and never leaves this file. */
function refuse(reason: string, position: number): never {
  const refusal: Refusal = Object.freeze({ reason, position });
  REFUSALS.add(refusal);
  throw refusal;
}

const DOT = 46;
const isDigit = (code: number) => code >= 48 && code <= 57;
const isLowerCase = (code: number) => code >= 97 && code <= 122;
/** A character a name or a mistaken name is made of: an ASCII letter, a digit or an underscore. */
const isWordCharacter = (code: number) => isLowerCase(code) || isDigit(code) || code === 95 || (code >= 65 && code <= 90);

/** Is `source` from `from` up to `to` a name: a lower-case letter, then lower-case letters, digits and underscores? */
function isName(source: string, from: number, to: number): boolean {
  if (!isLowerCase(source.charCodeAt(from))) return false;
  for (let at = from + 1; at < to; at += 1) {
    const code = source.charCodeAt(at);
    if (!isLowerCase(code) && !isDigit(code) && code !== 95) return false;
  }
  return true;
}

/**
 * Cut a formula into tokens, in one pass. `charCodeAt` past the end is NaN,
 * which is no digit and no letter, so every inner loop stops at the end.
 */
function readTokens(source: string): Token[] {
  const tokens: Token[] = [];
  const add = (token: Token) => {
    if (tokens.length === FORMULA_LIMITS.tokens) refuse(REASONS.tooManyTokens, token.at);
    tokens.push(token);
  };

  let at = 0;
  while (at < source.length) {
    const start = at;
    const code = source.charCodeAt(at);
    const character = source.charAt(at);

    if (code === 32 || code === 9 || code === 10 || code === 13) {
      at += 1;
    } else if (isDigit(code)) {
      while (isDigit(source.charCodeAt(at))) at += 1;
      if (source.charCodeAt(at) === DOT && isDigit(source.charCodeAt(at + 1))) {
        at += 1;
        while (isDigit(source.charCodeAt(at))) at += 1;
      }
      const value = Number(source.slice(start, at));
      if (!Number.isFinite(value)) refuse(REASONS.number, start);
      add({ kind: 'number', at: start, value });
    } else if (isWordCharacter(code)) {
      let parts = 0;
      for (;;) {
        const partStart = at;
        while (isWordCharacter(source.charCodeAt(at))) at += 1;
        if (!isName(source, partStart, at)) refuse(REASONS.name, partStart);
        parts += 1;
        if (source.charCodeAt(at) !== DOT) break;
        if (!isWordCharacter(source.charCodeAt(at + 1))) refuse(REASONS.dot, at);
        if (parts === 3) refuse(REASONS.parts, at);
        at += 1;
      }
      const name = source.slice(start, at);
      const sign = parts === 1 ? WORD_SIGNS.get(name) : undefined;
      add(sign === undefined ? { kind: 'name', at: start, name, dotted: parts > 1 } : { kind: 'sign', at: start, sign });
    } else if (character === '<' || character === '>') {
      const orEqual = source.charAt(at + 1) === '=';
      at += orEqual ? 2 : 1;
      add({ kind: 'sign', at: start, sign: orEqual ? (character === '<' ? '<=' : '>=') : character });
    } else if (character === '=') {
      if (source.charAt(at + 1) !== '=') refuse(REASONS.assignment, start);
      at += 2;
      add({ kind: 'sign', at: start, sign: '==' });
    } else if (character === '!' && source.charAt(at + 1) === '=') {
      at += 2;
      add({ kind: 'sign', at: start, sign: '!=' });
    } else if (character === '"' || character === "'" || character === '`') {
      refuse(REASONS.text, start);
    } else if (code === DOT) {
      refuse(REASONS.dot, start);
    } else {
      const sign = ONE_CHARACTER_SIGNS.get(character);
      if (sign === undefined) refuse(REASONS.stray, start);
      at += 1;
      add({ kind: 'sign', at: start, sign });
    }
  }
  return tokens;
}

const isComparison = (sign: Sign | undefined): sign is Comparison =>
  sign === '<' || sign === '<=' || sign === '>' || sign === '>=' || sign === '==' || sign === '!=';

/**
 * Build the tree from the tokens. A function here calls itself only through
 * `descend`, which counts the brackets, calls and leading signs it is inside
 * and refuses the one past FORMULA_LIMITS.depth, so the depth of these calls
 * is bounded whatever is written.
 */
function readTree(tokens: readonly Token[], end: number): Parsed {
  let next = 0;
  let depth = 0;
  const fields = new Set<string>();
  const lookups = new Set<string>();

  const signAhead = (): Sign | undefined => {
    const token = tokens[next];
    return token !== undefined && token.kind === 'sign' ? token.sign : undefined;
  };
  const placeAhead = (): number => {
    const token = tokens[next];
    return token === undefined ? end : token.at;
  };
  /** Step into a bracket, a call or a leading sign's value, work `inside` out, and step back. */
  const descend = <T>(opensAt: number, inside: () => T): T => {
    if (depth === FORMULA_LIMITS.depth) refuse(REASONS.tooDeep, opensAt);
    depth += 1;
    const read = inside();
    depth -= 1;
    return read;
  };

  const either = (): Node => {
    let left = both();
    while (signAhead() === 'or') {
      next += 1;
      left = { kind: 'logic', operator: 'or', left, right: both() };
    }
    return left;
  };

  const both = (): Node => {
    let left = negation();
    while (signAhead() === 'and') {
      next += 1;
      left = { kind: 'logic', operator: 'and', left, right: negation() };
    }
    return left;
  };

  const negation = (): Node => {
    if (signAhead() !== 'not') return comparison();
    const opensAt = placeAhead();
    next += 1;
    return { kind: 'not', operand: descend(opensAt, negation) };
  };

  const comparison = (): Node => {
    const left = sum();
    const operator = signAhead();
    if (!isComparison(operator)) return left;
    next += 1;
    const right = sum();
    if (isComparison(signAhead())) refuse(REASONS.chained, placeAhead());
    return { kind: 'compare', operator, left, right };
  };

  const sum = (): Node => {
    let left = product();
    for (let operator = signAhead(); operator === '+' || operator === '-'; operator = signAhead()) {
      next += 1;
      left = { kind: 'arithmetic', operator, left, right: product() };
    }
    return left;
  };

  const product = (): Node => {
    let left = signed();
    for (let operator = signAhead(); operator === '*' || operator === '/' || operator === '%'; operator = signAhead()) {
      next += 1;
      left = { kind: 'arithmetic', operator, left, right: signed() };
    }
    return left;
  };

  const signed = (): Node => {
    if (signAhead() !== '-') return primary();
    const opensAt = placeAhead();
    next += 1;
    return { kind: 'negate', operand: descend(opensAt, signed) };
  };

  const primary = (): Node => {
    const token = tokens[next];
    if (token === undefined) refuse(REASONS.value, end);
    if (token.kind === 'number') {
      next += 1;
      return { kind: 'number', value: token.value };
    }
    if (token.kind === 'name') {
      next += 1;
      if (signAhead() === '(') return call(token.name, token.at);
      fields.add(token.name);
      return { kind: 'reference', name: token.name };
    }
    if (token.sign !== '(') refuse(REASONS.value, token.at);
    next += 1;
    return descend(token.at, () => {
      const inside = either();
      if (signAhead() !== ')') refuse(REASONS.close, placeAhead());
      next += 1;
      return inside;
    });
  };

  /** The name of the table a lookup reads: one bare name, then a comma or the closing bracket. */
  const table = (): string => {
    const token = tokens[next];
    if (token === undefined || token.kind !== 'name' || token.dotted) refuse(REASONS.table, placeAhead());
    next += 1;
    if (next < tokens.length && signAhead() !== ',' && signAhead() !== ')') refuse(REASONS.table, token.at);
    return token.name;
  };

  /** A call, from its opening bracket. The name has been read. */
  const call = (name: string, nameAt: number): Node => {
    const called = FUNCTIONS.get(name);
    if (called === undefined) refuse(REASONS.unknownFunction, nameAt);
    const opensAt = placeAhead();
    next += 1;

    let count = 0;
    let tableName = '';
    const values: Node[] = [];
    descend(opensAt, () => {
      if (signAhead() === ')') {
        next += 1;
        return;
      }
      for (;;) {
        if (called.form === 'lookup' && count === 0) tableName = table();
        else values.push(either());
        count += 1;
        const sign = signAhead();
        if (sign !== ',' && sign !== ')') refuse(REASONS.commaOrClose, placeAhead());
        next += 1;
        if (sign === ')') return;
      }
    });
    if (count < called.least || count > called.most) refuse(called.takes, nameAt);

    if (called.form === 'number') return { kind: 'call', compute: called.compute, values };
    if (called.form === 'lookup') {
      lookups.add(tableName);
      return { kind: 'lookup', table: tableName, value: values[0] };
    }
    return { kind: 'if', condition: values[0], then: values[1], otherwise: values[2] };
  };

  const root = either();
  const left = tokens[next];
  if (left !== undefined) {
    refuse(left.kind === 'sign' && left.sign === ')' ? REASONS.unmatched : REASONS.end, left.at);
  }
  return { root, fields: Object.freeze(Array.from(fields)), lookups: Object.freeze(Array.from(lookups)) };
}

/** The tree of each formula parseFormula has made, found by the formula itself. */
const READ = new WeakMap<object, Parsed>();

const NO_NAMES: readonly string[] = Object.freeze([]);

function treeOf(formula: Formula): Parsed | undefined {
  // WeakMap.get throws for nothing; a key that is no object is simply not there.
  return READ.get(formula);
}

/**
 * Read a formula. It answers with the formula, or with why it is refused and
 * where (a place in `source`, counted from 0). It never throws.
 */
export function parseFormula(source: string): FormulaParse {
  if (typeof source !== 'string') return { ok: false, reason: REASONS.notText, position: 0 };
  if (source.length > FORMULA_LIMITS.length) return { ok: false, reason: REASONS.tooLong, position: FORMULA_LIMITS.length };
  try {
    const tokens = readTokens(source);
    if (tokens.length === 0) return { ok: false, reason: REASONS.empty, position: 0 };
    const formula = Object.freeze({ source }) as Formula;
    READ.set(formula, readTree(tokens, source.length));
    return { ok: true, formula };
  } catch (error) {
    if (typeof error === 'object' && error !== null && REFUSALS.has(error)) {
      const { reason, position } = error as Refusal;
      return { ok: false, reason, position };
    }
    return { ok: false, reason: REASONS.unreadable, position: 0 };
  }
}

/** Is this a formula that parseFormula made? True of that very object, and of no copy of it. */
export function isFormula(value: unknown): value is Formula {
  return typeof value === 'object' && value !== null && READ.has(value);
}

/** The fields and the lookup tables a formula reads, each once, in the order it meets them. */
export function formulaReferences(formula: Formula): { fields: readonly string[]; lookups: readonly string[] } {
  const read = treeOf(formula);
  return read === undefined ? { fields: NO_NAMES, lookups: NO_NAMES } : { fields: read.fields, lookups: read.lookups };
}

/**
 * Where a formula's values come from. `value` is asked for a reference as it
 * is written (`brawn`, `hp.current`, `skills.climb.value`) and `lookup` for
 * a table's name and a number. Either may answer null for what it does not
 * have. Both are asked with text and numbers alone, and what they answer or
 * throw cannot make evaluateFormula throw.
 */
export interface FormulaScope {
  value(reference: string): FormulaValue;
  lookup(table: string, value: number): FormulaValue;
}

/** A number a formula can hold: finite, and zero without a sign. Anything else is null. */
const numberOrNull = (value: number | null): number | null =>
  value === null || !Number.isFinite(value) ? null : value === 0 ? 0 : value;

/** What a scope answered, as a value: a finite number, a boolean or a text, and null for anything else. */
function valueOrNull(answer: unknown): FormulaValue {
  if (typeof answer === 'number') return numberOrNull(answer);
  return typeof answer === 'boolean' || typeof answer === 'string' ? answer : null;
}

/** A value as a condition: a boolean, or a number, where any but zero is true. A text is no condition. */
function truthOrNull(value: FormulaValue): boolean | null {
  if (typeof value === 'boolean') return value;
  return typeof value === 'number' ? value !== 0 : null;
}

function arithmetic(operator: Arithmetic, left: number, right: number): number | null {
  switch (operator) {
    case '+': return left + right;
    case '-': return left - right;
    case '*': return left * right;
    case '/': return right === 0 ? null : left / right;
    // The remainder has the sign of its left side, so -7 % 3 is -1.
    case '%': return right === 0 ? null : left % right;
  }
}

function compare(operator: Comparison, left: number, right: number): boolean {
  switch (operator) {
    case '<': return left < right;
    case '<=': return left <= right;
    case '>': return left > right;
    case '>=': return left >= right;
    case '==': return left === right;
    case '!=': return left !== right;
  }
}

/**
 * Work a tree out. It calls itself once for each node it visits, and a tree
 * has at most FORMULA_LIMITS.tokens nodes, so it ends and its depth is
 * bounded. Null is the answer wherever there is none: a value that is
 * missing or of the wrong kind, a division by zero, a number too large.
 */
function worth(node: Node, scope: FormulaScope): FormulaValue {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'reference':
      try {
        return valueOrNull(scope.value(node.name));
      } catch {
        return null;
      }
    case 'negate': {
      const operand = worth(node.operand, scope);
      return typeof operand === 'number' ? numberOrNull(-operand) : null;
    }
    case 'not': {
      const operand = truthOrNull(worth(node.operand, scope));
      return operand === null ? null : !operand;
    }
    case 'arithmetic': {
      const left = worth(node.left, scope);
      const right = worth(node.right, scope);
      return typeof left === 'number' && typeof right === 'number' ? numberOrNull(arithmetic(node.operator, left, right)) : null;
    }
    case 'compare': {
      const left = worth(node.left, scope);
      const right = worth(node.right, scope);
      if (typeof left === 'number' && typeof right === 'number') return compare(node.operator, left, right);
      // Two booleans can be set equal or unequal, and nothing more.
      if (typeof left === 'boolean' && typeof right === 'boolean') {
        if (node.operator === '==') return left === right;
        if (node.operator === '!=') return left !== right;
      }
      return null;
    }
    case 'logic': {
      // A true side settles `or` and a false side settles `and`, whatever the
      // other side is, a missing value included. The left is worked out
      // first, and the right only when the left does not settle it.
      const settling = node.operator === 'or';
      const left = truthOrNull(worth(node.left, scope));
      if (left === settling) return settling;
      const right = truthOrNull(worth(node.right, scope));
      if (right === settling) return settling;
      return left === null || right === null ? null : !settling;
    }
    case 'if': {
      const condition = truthOrNull(worth(node.condition, scope));
      if (condition === null) return null;
      return worth(condition ? node.then : node.otherwise, scope);
    }
    case 'lookup': {
      const value = worth(node.value, scope);
      if (typeof value !== 'number') return null;
      try {
        return valueOrNull(scope.lookup(node.table, value));
      } catch {
        return null;
      }
    }
    case 'call': {
      const values: number[] = [];
      for (const each of node.values) {
        const value = worth(each, scope);
        if (typeof value !== 'number') return null;
        values.push(value);
      }
      return numberOrNull(node.compute(values));
    }
  }
}

/**
 * What a formula comes to over a scope: a number, a boolean, a text that a
 * lookup or a field gave, or null where it has no answer. It never throws
 * and always ends.
 */
export function evaluateFormula(formula: Formula, scope: FormulaScope): FormulaValue {
  const read = treeOf(formula);
  return read === undefined ? null : worth(read.root, scope);
}

/**
 * What may be text among the things a formula reads. `field` is asked for a
 * reference as it is written and `lookup` for a table's name: whether the
 * value there may be a text.
 */
export interface FormulaTextSources {
  field(reference: string): boolean;
  lookup(table: string): boolean;
}

/**
 * Whether a tree may come to a text. Text passes through a reference, a
 * lookup and the two branches of `if`, and nowhere else: arithmetic, a
 * comparison, a condition and every other function give a number, a boolean
 * or null. An answer that is not false, or that throws, counts as text.
 */
function mayBeText(node: Node, sources: FormulaTextSources): boolean {
  switch (node.kind) {
    case 'reference':
      try {
        return sources.field(node.name) !== false;
      } catch {
        return true;
      }
    case 'lookup':
      try {
        return sources.lookup(node.table) !== false;
      } catch {
        return true;
      }
    case 'if':
      return mayBeText(node.then, sources) || mayBeText(node.otherwise, sources);
    default:
      return false;
  }
}

/**
 * Whether a formula may come to a text, given which of the things it reads
 * may be one. False means it comes to a number, a boolean or null whatever
 * the sheet holds. It never throws, and what is no formula cannot.
 */
export function formulaMayBeText(formula: Formula, sources: FormulaTextSources): boolean {
  const read = treeOf(formula);
  return read === undefined ? false : mayBeText(read.root, sources);
}

/**
 * What may be a number among the things a formula reads. `field` is asked
 * for a reference as it is written and `lookup` for a table's name: whether
 * the value there may be a number.
 */
export interface FormulaNumberSources {
  field(reference: string): boolean;
  lookup(table: string): boolean;
}

/**
 * Whether a tree may come to a number. A comparison, `and`, `or` and `not`
 * come to true or false and never a number; so does a reference or a lookup
 * the sources say holds no number, and an `if` whose two branches can come
 * to no number. Everything else may. An answer that is not false, or that
 * throws, counts as a number.
 */
function mayBeNumber(node: Node, sources: FormulaNumberSources): boolean {
  switch (node.kind) {
    case 'compare': case 'logic': case 'not':
      return false;
    case 'reference':
      try {
        return sources.field(node.name) !== false;
      } catch {
        return true;
      }
    case 'lookup':
      try {
        return sources.lookup(node.table) !== false;
      } catch {
        return true;
      }
    case 'if':
      return mayBeNumber(node.then, sources) || mayBeNumber(node.otherwise, sources);
    default:
      return true;
  }
}

/**
 * Whether a formula may come to a number, given which of the things it
 * reads may be one. False means it comes to true, false, a text or null
 * whatever the sheet holds: no maximum, target, placeholder or initiative
 * can be read from it. It never throws, and what is no formula cannot.
 */
export function formulaMayBeNumber(formula: Formula, sources: FormulaNumberSources): boolean {
  const read = treeOf(formula);
  return read === undefined ? true : mayBeNumber(read.root, sources);
}

export type FormulaOrder =
  | { ok: true; order: readonly string[] }
  | { ok: false; cycle: readonly string[] };

/**
 * The order to work a set of formulas out in, so that each comes after every
 * formula it reads, or the loop that makes that impossible.
 *
 * Each formula is keyed by the reference other formulas read its answer by:
 * a computed field's id (`brawn_mod`), or the dotted reference of a computed
 * part (`hp.maximum`). A formula reads another when one of its references is
 * that key, whole: `hp.maximum` reads the formula keyed `hp.maximum` and not
 * one keyed `hp`. References that name no key are stored values and put nothing
 * in order. A value in the map that is not a formula (isFormula) reads
 * nothing and is ordered like any other; a caller that could hold one
 * checks before it calls. The formulas that read no other come first, in
 * the order of the map; each of the rest follows once everything it reads
 * is placed.
 *
 * A cycle is given as keys, each reading the next and the last reading the
 * first; a formula that reads itself is a cycle of one.
 *
 * The work is one pass over the formulas and their references, with a queue
 * and no call that goes deeper for a longer chain, so its time grows with
 * the size of what it is given and its stack does not grow at all.
 *
 * It never throws. What it is given is read with Map's own forEach into a
 * map of its own, so anything that is not a Map counts as an empty one, a
 * Map's own members are never called, and a key that is not text is left
 * out. A cycle it names is never empty.
 */
export function orderFormulas(given: ReadonlyMap<string, Formula>): FormulaOrder {
  const formulas = new Map<string, Formula>();
  if (given instanceof Map) {
    try {
      Map.prototype.forEach.call(given, (formula: Formula, key: unknown) => {
        if (typeof key === 'string') formulas.set(key, formula);
      });
    } catch {
      formulas.clear();
    }
  }

  /** For each key, the keys its formula reads, in the order it reads them. */
  const reads = new Map<string, readonly string[]>();
  /** For each key, the keys of the formulas that read it. */
  const readBy = new Map<string, string[]>();
  /** For each key, how many of the formulas it reads are still to be placed. */
  const waiting = new Map<string, number>();

  formulas.forEach((formula, key) => {
    const read = new Set<string>();
    for (const field of formulaReferences(formula).fields) {
      if (formulas.has(field)) read.add(field);
    }
    reads.set(key, Array.from(read));
    waiting.set(key, read.size);
    for (const name of read) {
      const readers = readBy.get(name) ?? [];
      readers.push(key);
      readBy.set(name, readers);
    }
  });

  const order: string[] = [];
  waiting.forEach((count, key) => {
    if (count === 0) order.push(key);
  });
  // `order` is also the queue: every key in it from `placed` on is still to be passed.
  for (let placed = 0; placed < order.length; placed += 1) {
    for (const reader of readBy.get(order[placed]) ?? []) {
      const count = (waiting.get(reader) ?? 0) - 1;
      waiting.set(reader, count);
      if (count === 0) order.push(reader);
    }
  }
  if (order.length === formulas.size) return { ok: true, order };

  // Every formula left reads at least one other that is left. Walking from
  // one to the first it reads that is left must come back to a key already
  // walked, and the walk from that key on is a cycle.
  const stillWaiting = (key: string) => (waiting.get(key) ?? 0) > 0;
  const walked = new Map<string, number>();
  const path: string[] = [];
  let key = Array.from(formulas.keys()).find(stillWaiting);
  while (key !== undefined && !walked.has(key)) {
    walked.set(key, path.length);
    path.push(key);
    key = (reads.get(key) ?? []).find(stillWaiting);
  }
  return { ok: false, cycle: path.slice(key === undefined ? 0 : walked.get(key) ?? 0) };
}

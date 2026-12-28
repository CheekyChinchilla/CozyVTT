/**
 * What colour the words and icons of a component are drawn in, and every fill
 * between them and the page, read from its source.
 *
 * A class list names the words and the fill of one element. A label inside a
 * tinted card names its colour alone, and the card its tint alone, so neither
 * list says what the label stands on: this goes down the elements of a file
 * with the fills of those around them, and the words' colour they inherit.
 */

import ts from 'typescript';
import indexCss from '../index.css?raw';
import { BROWSER_DARK_BOX, type ThemeColors } from '@/themes';
import { AA_LARGE, AA_TEXT, contrastRatioChannels, over, parseRgb, relativeLuminance } from '@/utils/color';
import { colourNamed, isColour } from './classColours';

/** Words, or an icon, in a colour, with the fills under them from the page up. */
export interface DrawnColour {
  what: 'words' | 'icon';
  colour: string;
  fills: string[];
  line: number;
}

/** The classes each of the app's own utilities stands for (index.css), none for one that has styles of its own. */
const UTILITIES = new Map([...indexCss.matchAll(/@utility ([\w-]+) \{([\s\S]*?)\n\}/g)].map(([, name, body]): [string, string] =>
  [name, [...body.matchAll(/@apply ([^;]+);/g)].map(([, classes]) => classes.replace(/\s+/g, ' ')).join(' ')]));

/** The classes the shared button gives each variant (components/ui/Button.tsx). */
const BUTTON = new Map([['primary', 'btn-primary'], ['secondary', 'btn-secondary'], ['danger', 'btn-danger'], ['ghost', 'text-ink hover:bg-surface']]);

const spelledOut = (classes: string): string[] =>
  classes.split(/\s+/).flatMap((name) => (UTILITIES.get(name) ? spelledOut(UTILITIES.get(name) ?? '') : name ? [name] : []));

/** What the choices of the code came to on the way here, by the words of each: `on` true, `picked === id` false. */
type Choices = ReadonlyMap<string, boolean>;
interface Choice { classes: string; choices: Choices }

/** More ways than this to write one list are not all followed. */
const MOST_WAYS = 64;

/** A condition with its leading `!`s taken off, and whether they turned it round. */
function plainly(condition: ts.Expression): { words: string; negated: boolean } {
  let [node, negated] = [condition, false];
  for (;;) {
    if (ts.isParenthesizedExpression(node)) node = node.expression;
    else if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) [node, negated] = [node.operand, !negated];
    else return { words: node.getText(), negated };
  }
}

/** Whether a condition is `a && b` or `a || b`, and the outcome that both of its sides then share. */
function sidesOf(condition: ts.Expression): { left: ts.Expression; right: ts.Expression; shared: boolean } | null {
  if (ts.isParenthesizedExpression(condition)) return sidesOf(condition.expression);
  if (!ts.isBinaryExpression(condition)) return null;
  const kind = condition.operatorToken.kind;
  if (kind !== ts.SyntaxKind.AmpersandAmpersandToken && kind !== ts.SyntaxKind.BarBarToken) return null;
  return { left: condition.left, right: condition.right, shared: kind === ts.SyntaxKind.AmpersandAmpersandToken };
}

/** The choices with a condition taken as true or as false; null where it has come out the other way already. */
function choosing(choices: Choices, condition: ts.Expression, outcome: boolean): Choices | null {
  const sides = sidesOf(condition);
  if (sides) {
    const { left, right, shared } = sides;
    const both = (from: Choices | null, side: ts.Expression) => from && choosing(from, side, outcome);
    if (outcome === shared) return both(both(choices, left), right);
    // One side came out so: the other, where one is known not to have.
    const isOther = (side: ts.Expression) => choosing(choices, side, outcome) === null;
    if (isOther(left)) return choosing(choices, right, outcome);
    if (isOther(right)) return choosing(choices, left, outcome);
  }
  const { words, negated } = plainly(condition);
  const value = outcome !== negated;
  const known = choices.get(words);
  if (known !== undefined) return known === value ? choices : null;
  return new Map([...choices, [words, value]]);
}

type Named = ReadonlyMap<string, ts.Expression>;

/** What a function written in the file gives back, whichever way it ends. */
function answersOf(made: ts.ArrowFunction | ts.FunctionExpression): ts.Expression[] {
  if (!ts.isBlock(made.body)) return [made.body];
  const answers: ts.Expression[] = [];
  const read = (node: ts.Node): void => {
    if (ts.isReturnStatement(node) && node.expression) answers.push(node.expression);
    if (!ts.isFunctionLike(node)) ts.forEachChild(node, read);
  };
  ts.forEachChild(made.body, read);
  return answers;
}

/** What a name, a call or a part of a table may stand for, as far as this file says: a badge's look by its status, a roll's by its result. */
function meantBy(node: ts.Expression, named: Named, depth = 0): ts.Expression[] {
  const again = (inner: ts.Expression) => meantBy(inner, named, depth + 1);
  const partsOf = (table: ts.Expression, part: string | null) => again(table).flatMap((held) => (ts.isObjectLiteralExpression(held)
    ? held.properties.flatMap((property) => (ts.isPropertyAssignment(property) && (part === null || property.name.getText().replace(/['"]/g, '') === part) ? again(property.initializer) : []))
    : []));
  if (depth > 12) return [];
  if (ts.isIdentifier(node)) return again(named.get(node.text) ?? node).filter((meant) => meant !== node);
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return again(node.expression);
  if (ts.isBinaryExpression(node) && /^(?:\|\||\?\?)$/.test(node.operatorToken.getText())) return [...again(node.left), ...again(node.right)];
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
    const made = named.get(node.expression.text);
    return made && (ts.isArrowFunction(made) || ts.isFunctionExpression(made)) ? answersOf(made).flatMap(again) : [];
  }
  if (ts.isElementAccessExpression(node)) return partsOf(node.expression, ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : null);
  if (ts.isPropertyAccessExpression(node)) return partsOf(node.expression, node.name.text);
  return [node];
}

/** Every list of classes an expression can come to; what is worked out elsewhere is left out. */
function waysToWrite(node: ts.Expression, choices: Choices, named: Named, depth = 0): Choice[] {
  const again = (inner: ts.Expression, under: Choices) => waysToWrite(inner, under, named, depth + 1);
  const joined = (parts: ts.Expression[]) => parts.reduce<Choice[]>(
    (so, part) => so.flatMap((one) => again(part, one.choices).map((next) => ({ classes: `${one.classes} ${next.classes}`, choices: next.choices }))).slice(0, MOST_WAYS),
    [{ classes: '', choices }],
  );
  const either = (condition: ts.Expression, yes: ts.Expression | null, no: ts.Expression | null) => [[yes, true] as const, [no, false] as const].flatMap(([branch, outcome]) => {
    const under = choosing(choices, condition, outcome);
    if (!under) return [];
    return branch ? again(branch, under) : [{ classes: '', choices: under }];
  });
  if (depth > 12) return [{ classes: '', choices }];
  if (ts.isStringLiteralLike(node)) return [{ classes: node.text, choices }];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return again(node.expression, choices);
  if (ts.isTemplateExpression(node)) {
    const written = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(' ');
    return joined(node.templateSpans.map((span) => span.expression)).map((way) => ({ ...way, classes: `${written} ${way.classes}` }));
  }
  if (ts.isConditionalExpression(node)) return either(node.condition, node.whenTrue, node.whenFalse);
  if (ts.isBinaryExpression(node)) {
    if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return either(node.left, node.right, null);
    if (node.operatorToken.kind === ts.SyntaxKind.PlusToken) return joined([node.left, node.right]);
  }
  if (ts.isCallExpression(node) && /^(?:cn|clsx)$/.test(node.expression.getText())) return joined([...node.arguments]);
  const ways = meantBy(node, named).filter((meant) => meant !== node).flatMap((meant) => again(meant, choices));
  return ways.length > 0 ? ways.slice(0, MOST_WAYS) : [{ classes: '', choices }];
}

/** What an element's style may say, as it is written. */
function waysToStyle(node: ts.Expression | undefined, choices: Choices, named: Named, depth = 0): { style: string; choices: Choices }[] {
  if (!node || depth > 12) return [{ style: '', choices }];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return waysToStyle(node.expression, choices, named, depth + 1);
  if (ts.isConditionalExpression(node)) {
    return [[node.whenTrue, true] as const, [node.whenFalse, false] as const].flatMap(([branch, outcome]) => {
      const under = choosing(choices, node.condition, outcome);
      return under ? waysToStyle(branch, under, named, depth + 1) : [];
    });
  }
  const meant = ts.isIdentifier(node) ? named.get(node.text) : undefined;
  return meant ? waysToStyle(meant, choices, named, depth + 1) : [{ style: node.getText(), choices }];
}

/** What a list draws, as it stands or with the pointer on it. */
interface Look { fill: string | null; colour: string | null }

/** The colour the last of some names gives, `none` for a clear fill. */
const lastColour = (names: string[], prefix: string): string | null =>
  names.filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length))
    .filter((name) => name === 'transparent' || isColour(name.split('/')[0])).pop() ?? null;

function lookOf(names: string[], pointer: boolean, inGroup: boolean): Look {
  const under = (prefix: string) => names.filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length));
  const worn = [...names, ...(pointer ? under('hover:') : []), ...(inGroup ? under('group-hover:') : [])].map((name) => name.replace(/^!|!$/g, ''));
  return { fill: lastColour(worn, 'bg-'), colour: lastColour(worn, 'text-') };
}

/** The words' colour and the fills where an element stands. */
interface Around {
  colour: string | null;
  /** Null where a fill is chosen elsewhere, as by a style or on a sheet's header. */
  fills: string[] | null;
  choices: Choices;
  /** Whether the pointer is on the nearest element that changes under it; undefined with none. */
  pointer: boolean | undefined;
  inGroup: boolean;
  focus: FocusRing;
  /** The nearest box a ring may not reach past, cut off there or drawn on what is under the box, with nothing on the way to it that leaves room for a ring; null with none, and for what is given to a component, whose own boxes ringRoom.ts goes through. */
  cutBy: string | null;
  place: Place;
}

/**
 * Where an element stands, as far as its own file says: at the top of its
 * component, wherever that is used; in a box that leaves room for a ring,
 * `below` px of it under what is in the box; in
 * one that cuts a ring off; or in what is given to a component, which puts it
 * in one of its own boxes.
 */
export type Place =
  | { kind: 'top' }
  | { kind: 'room'; below: number }
  | { kind: 'cut'; by: string }
  | { kind: 'given'; component: string; as: string; around: Place };

/** The ring the app gives what has the keyboard, as the boxes round it change it (`focus-inside` and its like, index.css). */
export interface FocusRing {
  /** A colour by its name; null for each control's own text colour. */
  colour: string | null;
  inside: boolean;
}

/** What each of the app's utilities for the ring sets, as it is written there. */
const RINGS = new Map([...indexCss.matchAll(/@utility (focus-[\w-]+) \{([\s\S]*?)\n\}/g)].map(([, name, body]): [string, Partial<FocusRing>] => {
  const [colour, offset] = [/--focus-ring: ([^;]+);/.exec(body)?.[1], /--focus-offset: (-?)/.exec(body)];
  const named = colour === 'currentcolor' ? null : /--rgb-([\w-]+)/.exec(colour ?? '')?.[1] ?? (colour === 'rgb(255 255 255)' ? 'white' : 'black');
  return [name, { ...(colour ? { colour: named } : {}), ...(offset ? { inside: offset[1] === '-' } : {}) }];
}));

const focusIn = (names: string[], around: FocusRing): FocusRing => names.reduce((ring, name) => ({ ...ring, ...RINGS.get(name) }), around);

/** Whether a box holds what is in it 4 px or more from its edge, which a ring 2 px wide and 2 px out needs. */
function leavesRoom(names: string[]): boolean {
  const has = (side: string) => names.some((name) => new RegExp(`^(?:[\\w-]+:)?p${side}-(?:[1-9]|\\[)`).test(name));
  return has('') || ((has('x') || (has('l') && has('r'))) && (has('y') || (has('t') && has('b'))));
}

/** The px a box keeps under what is in it, the least where it differs by the screen; one in other units is taken to be enough. */
const roomBelow = (names: string[]): number => Math.min(...names.flatMap((name) => /^(?:[\w-]+:)?p[by]?-(\d+(?:\.\d+)?)$/.exec(name)?.[1] ?? []).map((step) => 4 * Number(step)));

/** Whether what is drawn past a box's edge is cut off, or lies on whatever the box floats over, as past a menu's. */
const endsAtItsEdge = (names: string[]): boolean =>
  names.some((one) => /^(?:[\w-]+:)?overflow-(?:x-|y-)?(?:hidden|auto|scroll|clip)$/.test(one)) || (names.some((one) => one === 'fixed' || one === 'absolute') && names.some((one) => /^shadow-(?:lg|xl|2xl)$/.test(one)));

export const attributeOf = (tag: ts.JsxOpeningLikeElement, name: string): ts.Expression | undefined => {
  for (const attribute of tag.attributes.properties) {
    if (!ts.isJsxAttribute(attribute) || attribute.name.getText() !== name) continue;
    const value = attribute.initializer;
    return value && ts.isJsxExpression(value) ? value.expression : value;
  }
  return undefined;
};

/** Whether what stands between the tags is words, or a value that may be. */
function isWords(child: ts.JsxChild): boolean {
  if (ts.isJsxText(child)) return child.text.trim() !== '';
  if (!ts.isJsxExpression(child) || !child.expression) return false;
  const isText = (node: ts.Expression): boolean => {
    if (ts.isParenthesizedExpression(node)) return isText(node.expression);
    if (ts.isConditionalExpression(node)) return isText(node.whenTrue) || isText(node.whenFalse);
    if (ts.isBinaryExpression(node)) return isText(node.right);
    return ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || ts.isNumericLiteral(node) || ts.isIdentifier(node) || ts.isPropertyAccessExpression(node);
  };
  // `children` are drawn with colours of their own, by whoever gives them.
  return isText(child.expression) && child.expression.getText() !== 'children';
}

/** What the walk down a file tells of each element, for each way its classes can come out. */
export interface Met { tag: ts.JsxOpeningLikeElement; name: string; names: string[]; look: Look; around: Around; line: number }

/** A value shown between the tags by its name alone, as `{children}` is, and where. */
export interface Shown { name: string; node: ts.Node; around: Around; line: number }

/** The words and icons `source` draws, each with the fills around it. */
export const drawnColours = (source: string, shared = ''): DrawnColour[] => walk(source, () => undefined, shared);

const trees = new Map<string, ts.SourceFile>();

/** The syntax tree of `source`, read once however many ask for it. */
export function parsed(source: string): ts.SourceFile {
  const tree = trees.get(source) ?? ts.createSourceFile('source.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  trees.set(source, tree);
  return tree;
}

/** All there is to tell of a file. */
interface Walked { met: Met[]; shown: Shown[]; drawn: DrawnColour[] }

/** The files walked, by the names they were given and by their source. */
const walks = new Map<string, Map<string, Walked>>();

/**
 * Tells `met` of each element of `source`, which may use the names `shared`
 * gives, from the top down. A file is walked once, however many checks ask.
 */
export function walk(source: string, met: (element: Met) => void, shared = '', shows: (what: Shown) => void = () => undefined): DrawnColour[] {
  const known = walks.get(shared) ?? new Map<string, Walked>();
  walks.set(shared, known);
  const walked = known.get(source) ?? walkDown(source, shared);
  known.set(source, walked);
  walked.met.forEach(met);
  walked.shown.forEach(shows);
  return walked.drawn;
}

function walkDown(source: string, shared: string): Walked {
  const file = parsed(source);
  const all: Omit<Walked, 'drawn'> = { met: [], shown: [] };
  const named = new Map<string, ts.Expression>();
  const learn = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) named.set(node.name.text, node.initializer);
    ts.forEachChild(node, learn);
  };
  learn(parsed(shared));
  learn(file);

  const found = new Map<string, DrawnColour>();
  const draws = (what: DrawnColour['what'], { colour, fills }: Around, at: ts.Node) => {
    if (!colour || colour.includes('/') || !fills) return;
    const line = file.getLineAndCharacterOfPosition(at.getStart()).line + 1;
    found.set([what, line, colour, ...fills].join(' '), { what, colour, fills, line });
  };

  const kept = new Map<string, ts.Expression>();
  const drawsElements = (node: ts.Node): boolean => ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node) || (!ts.isFunctionLike(node) || ts.isArrowFunction(node)) && (ts.forEachChild(node, (child) => drawsElements(child) || undefined) ?? false);
  const keep = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && /^[a-z]/.test(node.name.text) && node.initializer && !ts.isFunctionLike(node.initializer) && drawsElements(node.initializer)) kept.set(node.name.text, node.initializer);
    ts.forEachChild(node, keep);
  };
  keep(file);
  const following = new Set<string>();
  const follow = (expression: ts.Expression, around: Around): void => {
    const held = ts.isIdentifier(expression) ? kept.get(expression.text) : undefined;
    if (!held || following.has(expression.getText())) return;
    following.add(expression.getText());
    down(held, around);
    following.delete(expression.getText());
  };

  const down = (node: ts.Node, around: Around): void => {
    if (ts.isConditionalExpression(node) || (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)) {
      const [condition, yes, no] = ts.isConditionalExpression(node) ? [node.condition, node.whenTrue, node.whenFalse] : [node.left, node.right, null];
      for (const [branch, outcome] of [[yes, true], [no, false]] as const) {
        const choices = choosing(around.choices, condition, outcome);
        if (branch && choices) down(branch, { ...around, choices });
      }
      return;
    }
    if (ts.isJsxExpression(node) && node.expression && (ts.isIdentifier(node.expression) || ts.isPropertyAccessExpression(node.expression)) && !ts.isJsxAttribute(node.parent)) {
      const name = ts.isIdentifier(node.expression) ? node.expression.text : node.expression.name.text;
      all.shown.push({ name, node, around, line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
      // Elements kept under a name are drawn where the name stands.
      follow(node.expression, around);
    }
    if (ts.isCallExpression(node) && node.expression.getText() === 'createPortal') {
      const free: Around = { ...around, cutBy: null, place: { kind: 'room', below: Infinity } };
      for (const one of node.arguments) {
        if (ts.isIdentifier(one)) all.shown.push({ name: one.text, node: one, around: free, line: file.getLineAndCharacterOfPosition(one.getStart()).line + 1 });
        else down(one, free);
      }
      return;
    }
    const tag = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
    if (!tag) {
      ts.forEachChild(node, (child) => down(child, around));
      return;
    }
    const name = tag.tagName.getText();
    const variant = name === 'Button' ? attributeOf(tag, 'variant') : undefined;
    const base = name === 'Button' ? BUTTON.get(variant && ts.isStringLiteralLike(variant) ? variant.text : 'primary') ?? '' : '';
    const written = attributeOf(tag, 'className');
    const isIcon = ts.isJsxSelfClosingElement(node) && /^[A-Z]/.test(name);

    const looks = (written ? waysToWrite(written, around.choices, named) : [{ classes: '', choices: around.choices }])
      .flatMap(({ classes, choices }) => waysToStyle(attributeOf(tag, 'style'), choices, named).map((way) => ({ classes, ...way })));
    for (const { classes, style, choices } of looks) {
      // Words given a colour by a style, or a fill, are measured where that is worked out.
      const [paints, fillsIn] = [/\bcolor\s*:/.test(style), /\bbackground/.test(style)];
      const names = spelledOut(`${base} ${classes}`);
      const changes = names.some((one) => /^hover:(?:bg|text)-/.test(one)) || names.includes('group');
      for (const pointer of !changes ? [around.pointer] : around.pointer === false ? [false] : [false, true]) {
        const isShown = !names.includes('opacity-0') || names.some((one) => (around.inGroup && one.startsWith('group-hover:opacity-')) || (pointer && one.startsWith('hover:opacity-')));
        if (!isShown) continue;
        const look = lookOf(names, pointer === true && changes, around.inGroup);
        all.met.push({ tag, name, names, look, around, line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
        const isComponent = /^[A-Z]/.test(name);
        // What is fixed on the window is cut off by nothing but its own edge.
        const isFree = leavesRoom(names) || (names.includes('fixed') && !endsAtItsEdge(names));
        const place: Place = isFree ? { kind: 'room', below: leavesRoom(names) && endsAtItsEdge(names) ? roomBelow(names) : Infinity } : endsAtItsEdge(names) ? { kind: 'cut', by: names.join(' ') } : around.place;
        const here: Around = {
          choices,
          place: isComponent ? { kind: 'given', component: name, as: 'children', around: around.place } : place,
          pointer,
          inGroup: names.includes('group') ? pointer === true : around.inGroup,
          colour: paints ? null : look.colour ?? around.colour,
          focus: focusIn(names, around.focus),
          cutBy: isComponent || leavesRoom(names) ? null : endsAtItsEdge(names) ? names.join(' ') : around.cutBy,
          fills: fillsIn ? null : !look.fill || look.fill === 'transparent' ? around.fills : look.fill.includes('/') || look.fill === 'glass' ? around.fills && [...around.fills, look.fill] : [look.fill],
        };
        if (isIcon && names.some((one) => /^(?:w|h|size)-/.test(one))) draws('icon', here, node);
        if (ts.isJsxElement(node)) {
          if (node.children.some(isWords)) draws('words', here, node);
          node.children.forEach((child) => down(child, here));
        }
        // What an element is given besides its children: a header, a label, a row.
        tag.attributes.properties.forEach((attribute) => {
          const as = ts.isJsxAttribute(attribute) ? attribute.name.getText() : '';
          const given: Around = isComponent ? { ...around, place: { kind: 'given', component: name, as, around: around.place } } : around;
          ts.forEachChild(attribute, (child) => down(child, given));
          const value = ts.isJsxAttribute(attribute) && attribute.initializer && ts.isJsxExpression(attribute.initializer) ? attribute.initializer.expression : undefined;
          if (value && isComponent) follow(value, given);
        });
      }
    }
  };
  down(file, { colour: null, fills: [], choices: new Map(), pointer: undefined, inGroup: false, focus: { colour: 'brand-ink', inside: false }, cutBy: null, place: { kind: 'top' } });
  return { ...all, drawn: [...found.values()] };
}

/** The controls a person types or picks in: the browser's, the shared ones that draw it with the classes they are given, and those with a look of their own. */
const FIELDS = new Map([
  ...['input', 'textarea', 'select', 'NumberField', 'ListField', 'OptionSelect', 'PackageNumberInput', 'DistanceBox', 'CurrentPasswordInput'].map((name): [string, string] => [name, '']),
  ...['Input', 'Textarea', 'Select'].map((name): [string, string] => [name, 'input-cozy']),
]);
const NOT_TYPED_IN = /^(?:checkbox|radio|range|file|color|hidden)$/;

/** The fill a browser gives a box whose classes name none. */
const BROWSERS_BOX = 'the browser\'s box';

/** A box to type or pick in, for each way its classes can come out. */
export interface DrawnField {
  line: number;
  classes: string[];
  /** The colour of its edge as it stands, null for none. */
  edge: string | null;
  /** The fills beside the edge, from the page up: outside the box, and in it. Null where they are chosen elsewhere. */
  beside: { outside: string[]; inside: string[] } | null;
  /** The colour of what is typed or picked in it, its own or the one around it. */
  colour: string;
  /** Whether it is a dropdown, or the shared control that draws one. */
  isDropdown: boolean;
  /** Whether it says something while it is empty. */
  hasHint: boolean;
}

/** Every box to type or pick in that `source` draws. */
export function drawnFields(source: string, shared = ''): DrawnField[] {
  const found: DrawnField[] = [];
  walk(source, ({ tag, name, names, look, around, line }) => {
    const type = attributeOf(tag, 'type');
    if (!FIELDS.has(name) || (type && ts.isStringLiteralLike(type) && NOT_TYPED_IN.test(type.text))) return;
    const classes = [...spelledOut(FIELDS.get(name) ?? ''), ...names];
    const fill = look.fill ?? lastColour(classes, 'bg-');
    const hasLine = classes.some((one) => /^border(?:-b)?(?:-2)?$/.test(one));
    const edge = lastColour(classes, 'border-');
    const outside = around.fills;
    found.push({
      line,
      classes,
      colour: look.colour ?? lastColour(classes, 'text-') ?? around.colour ?? 'ink',
      isDropdown: /^(?:select|Select|OptionSelect)$/.test(name),
      hasHint: attributeOf(tag, 'placeholder') !== undefined,
      edge: hasLine && edge !== 'transparent' ? edge : null,
      beside: outside && {
        outside,
        inside: !fill ? [BROWSERS_BOX] : fill === 'transparent' ? outside : fill.includes('/') ? [...outside, fill] : [fill],
      },
    });
  }, shared);
  return found;
}

/** A spot of a colour that is worked out, or the control that picks one, for each way its classes can come out. */
export interface DrawnSwatch {
  line: number;
  classes: string[];
  /** The colour of its edge, null for none. */
  edge: string | null;
  /** The fills round it, from the page up. Null where they are chosen elsewhere. */
  outside: string[] | null;
}

/** Every element of `source` whose style gives it a fill, and every box that picks a colour. */
export function drawnSwatches(source: string, shared = ''): DrawnSwatch[] {
  const found: DrawnSwatch[] = [];
  walk(source, ({ tag, names, around, line }) => {
    const type = attributeOf(tag, 'type');
    const style = attributeOf(tag, 'style');
    const picks = type !== undefined && ts.isStringLiteralLike(type) && type.text === 'color';
    if (!picks && !(style && /\bbackground(?:Color)?\s*:/.test(style.getText()))) return;
    const hasLine = names.some((one) => /^border(?:-[24]|-\[3px\])?$/.test(one));
    const edge = lastColour(names, 'border-');
    found.push({ line, classes: names, edge: hasLine && edge !== 'transparent' ? edge : null, outside: around.fills });
  }, shared);
  return found;
}

/** A control the keyboard goes to, for each way its classes can come out. */
export interface DrawnControl {
  line: number;
  name: string;
  classes: string[];
  /** Whether it is a tick, a radio button or a slider. */
  isTick: boolean;
  /** Whether it says that it is chosen, on or open. */
  isChoice: boolean;
  /** Whether it takes the app's ring away, and whether it draws one of its own. */
  hides: boolean;
  draws: boolean;
  /** The app's ring as it is drawn here. */
  ring: FocusRing;
  /** The colour of its own text, null where that is chosen elsewhere. */
  colour: string | null;
  /** The fills round it, and those with its own, from the page up. Null where they are chosen elsewhere. */
  outside: string[] | null;
  inside: string[] | null;
  /** The box that cuts off a ring drawn round it, null where none does. */
  cutBy: string | null;
}

/** The elements the keyboard goes to. */
export const CONTROLS = /^(?:button|a|input|select|textarea|summary|Link|NavLink)$/;

/** The class of a control that draws its own ring. */
export const RING_OF_ITS_OWN = /^(?:focus|focus-visible):ring-2$/;

/** Every control of `source` that the keyboard goes to. */
export function drawnControls(source: string, shared = ''): DrawnControl[] {
  const found: DrawnControl[] = [];
  walk(source, ({ tag, name, names, look, around, line }) => {
    const [type, stop] = [attributeOf(tag, 'type'), attributeOf(tag, 'tabIndex')];
    const kind = type && ts.isStringLiteralLike(type) ? type.text : '';
    if (!(CONTROLS.test(name) || (/^[a-z]/.test(name) && stop && stop.getText() !== '-1')) || kind === 'hidden') return;
    if (names.some((one) => one === 'sr-only' || one === 'hidden')) return;
    const fill = look.fill === 'transparent' ? null : look.fill;
    found.push({
      line, name, classes: names,
      isTick: /^(?:checkbox|radio|range)$/.test(kind),
      isChoice: ['aria-pressed', 'aria-checked', 'aria-selected', 'aria-current'].some((state) => attributeOf(tag, state) !== undefined),
      hides: names.some((one) => /^(?:(?:focus|focus-visible):)?outline-(?:hidden|none)$/.test(one)),
      draws: names.some((one) => RING_OF_ITS_OWN.test(one)),
      ring: focusIn(names, around.focus),
      colour: look.colour?.split('/')[0] ?? around.colour,
      outside: around.fills,
      inside: /\bbackground/.test(attributeOf(tag, 'style')?.getText() ?? '') ? null : !fill ? around.fills : fill.includes('/') ? around.fills && [...around.fills, fill] : [fill],
      cutBy: names.some((one) => /^m-[1-9]/.test(one)) ? null : around.cutBy,
    });
  }, shared);
  return found;
}

/** The states a control may say it is in. */
const STATES = ['aria-pressed', 'aria-checked', 'aria-selected', 'aria-current', 'aria-expanded'];

/** The lines of the buttons and links that look otherwise when something is one of a few (`tab === open`), and say nothing of it. */
export function choicesUnsaid(source: string, shared = ''): number[] {
  const lines = new Set<number>();
  walk(source, ({ tag, name, line }) => {
    if (!/^(?:button|Button|a|Link)$/.test(name) || STATES.some((state) => attributeOf(tag, state) !== undefined)) return;
    const turns = (node: ts.Node): boolean =>
      (ts.isConditionalExpression(node) && /===|\.(?:has|includes)\(/.test(node.condition.getText())) || (ts.forEachChild(node, (child) => turns(child) || undefined) ?? false);
    const looks = ['className', 'variant', 'style'].map((kind) => attributeOf(tag, kind));
    if (looks.some((look) => look !== undefined && turns(look))) lines.add(line);
  }, shared);
  return [...lines];
}

/** A fill, whole or in part, as it is drawn over `ground`; the glass is as clear as its theme says. */
function laidOver(fill: string, ground: string, theme: ThemeColors): string {
  if (fill === BROWSERS_BOX) return relativeLuminance(parseRgb(theme.paper)) < 0.18 ? BROWSER_DARK_BOX : '255 255 255';
  const [name, part] = fill.split('/');
  const [channels, clear] = colourNamed(name, theme).split(' / ');
  const share = (clear ? parseFloat(clear) / 100 : 1) * (part ? Number(part) / 100 : 1);
  return share < 1 ? over(channels, ground, share) : channels;
}

/** The contrast of what is drawn, in a colour or a part of one, with the fills under it, over `ground`. */
export function contrastOfDrawn({ colour, fills }: Pick<DrawnColour, 'colour' | 'fills'>, ground: string, theme: ThemeColors): number {
  const under = fills.reduce((so, fill) => laidOver(fill, so, theme), ground);
  return contrastRatioChannels(laidOver(colour, under, theme), under);
}

/** The least contrast each kind may have: 4.5:1 for words, 3:1 for an icon. */
export const LEAST = { words: AA_TEXT, icon: AA_LARGE } as const;

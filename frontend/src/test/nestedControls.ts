/**
 * Controls drawn inside another control, read from the source: a menu's button
 * inside a card that is itself a button. A screen reader may pass over the
 * inner one, and a key pressed on it reaches the outer one too.
 *
 * It looks through the app's own components, by their names: one that draws a
 * control is taken as one, and what is put into one that draws its children
 * inside a control stands inside that. What is drawn on the body is inside
 * nothing.
 */

import ts from 'typescript';
import { CONTROLS, attributeOf, parsed } from './nestedColours';

const ROLES = /^(?:button|link|menuitem|option|tab|radio|checkbox|switch)$/;
/** The attributes that make a row of a sheet a control, given by a function or written out. */
const SPREAD_CONTROL = /\brollControl\(|\brole: '(?:button|link)'/;
/** A label holds the box it names. */
const HOLDS = /^(?:button|a|summary|Link|NavLink)$/;

/** What a control or its box is, of the elements, and what of the rest this has to know. */
interface Part {
  kind: 'element' | 'component' | 'portal' | 'children' | 'name' | 'file';
  name: string;
  line: number;
  isControl: boolean;
  holds: boolean;
  /** What stands in it, passing over all that says nothing here. */
  parts: Part[];
}

interface Read { path: string; whole: Part; kept: Map<string, Part[]> }

/** The name of the component a node begins, if it does: a function or a constant with a capital. */
function componentAt(node: ts.Node): string | null {
  const name = ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node) ? node.name : undefined;
  return name && ts.isIdentifier(name) && /^[A-Z][A-Za-z]*[a-z]/.test(name.text) ? name.text : null;
}

/** A file, gone through once: only its elements and the names they are drawn from are kept. */
function readFile(path: string, source: string): Read {
  const file = parsed(source);
  const kept = new Map<string, Part[]>();
  /** The text of what is spread, by its name, where it makes a control. */
  const spreads = new Set<string>();
  const elements: { part: Part; tag: ts.JsxOpeningLikeElement }[] = [];

  const partOf = (node: ts.Node): Omit<Part, 'parts' | 'line' | 'isControl' | 'holds'> | null => {
    const component = componentAt(node);
    if (component) return { kind: 'component', name: component };
    if (ts.isCallExpression(node)) return ts.isIdentifier(node.expression) && node.expression.text === 'createPortal' ? { kind: 'portal', name: '' } : null;
    if (!ts.isJsxExpression(node) || !node.expression || ts.isJsxAttribute(node.parent)) return null;
    const shown = ts.isIdentifier(node.expression) ? node.expression.text : ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : null;
    return shown === null ? null : { kind: shown === 'children' ? 'children' : 'name', name: shown };
  };
  const read = (node: ts.Node, into: Part[]): void => {
    const tag = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
    const here = tag ? { kind: 'element' as const, name: tag.tagName.getText(file).replace(/^motion\./, '') } : partOf(node);
    let to = into;
    if (here) {
      const part: Part = { ...here, line: tag ? file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1 : 0, isControl: false, holds: false, parts: [] };
      into.push(part);
      if (tag) elements.push({ part, tag });
      to = part.parts;
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      if (!ts.isFunctionLike(node.initializer)) kept.set(node.name.text, to = here ? to : []);
      if (to !== into && !here) into.push({ kind: 'name', name: '', line: 0, isControl: false, holds: false, parts: to });
      if (SPREAD_CONTROL.test(node.initializer.getText(file))) spreads.add(node.name.text);
    }
    ts.forEachChild(node, (child) => read(child, to));
  };
  const whole: Part = { kind: 'file', name: '', line: 0, isControl: false, holds: false, parts: [] };
  read(file, whole.parts);

  for (const { part, tag } of elements) {
    const role = attributeOf(tag, 'role');
    const acts = (role !== undefined && ts.isStringLiteralLike(role) && ROLES.test(role.text)) || tag.attributes.properties.some((one) =>
      ts.isJsxSpreadAttribute(one) && (ts.isIdentifier(one.expression) ? spreads.has(one.expression.text) : SPREAD_CONTROL.test(one.expression.getText(file))));
    part.isControl = CONTROLS.test(part.name) || acts;
    part.holds = HOLDS.test(part.name) || acts;
  }
  return { path, whole, kept };
}

/** Each control inside another in `sources`, given as pairs of a file's path and its text. */
export function controlsNested(sources: [string, string][]): string[] {
  const files = sources.map(([path, source]) => readFile(path, source));
  const [draws, wraps, onTheBody] = [new Set<string>(), new Set<string>(), new Set<string>()];
  const uses = new Map<string, Set<string>>();

  const learn = (part: Part, owner: string | null, held: boolean): void => {
    const own = part.kind === 'component' ? part.name : owner;
    if (own) {
      if (part.kind === 'portal') onTheBody.add(own);
      if (part.isControl) draws.add(own);
      if (part.kind === 'element' && /^[A-Z]/.test(part.name)) uses.set(own, (uses.get(own) ?? new Set()).add(part.name));
      if (part.kind === 'children' && held) wraps.add(own);
    }
    for (const inner of part.parts) learn(inner, own, held || part.holds);
  };
  for (const { whole } of files) learn(whole, null, false);
  for (let grew = true; grew;) {
    grew = false;
    for (const [name, used] of uses) {
      if (draws.has(name) || onTheBody.has(name) || ![...used].some((one) => draws.has(one) && !onTheBody.has(one))) continue;
      draws.add(name);
      grew = true;
    }
  }

  const found = new Set<string>();
  for (const { path, whole, kept } of files) {
    const following = new Set<string>();
    const look = (part: Part, holder: string | null): void => {
      let within = holder;
      if (part.kind === 'portal') within = null;
      if (part.kind === 'element') {
        const isApart = onTheBody.has(part.name);
        if (holder && !isApart && (part.isControl || draws.has(part.name))) found.add(`${path}:${part.line} <${part.name}> in ${holder}`);
        if (isApart) within = null;
        else if (part.holds || wraps.has(part.name)) within = `<${part.name}> at ${part.line}`;
      }
      // Elements kept under a name are drawn where the name stands.
      if (part.kind === 'name' && within && !following.has(part.name)) {
        following.add(part.name);
        for (const inner of kept.get(part.name) ?? []) look(inner, within);
        following.delete(part.name);
      }
      for (const inner of part.parts) look(inner, within);
    };
    look(whole, null);
  }
  return [...found].sort();
}

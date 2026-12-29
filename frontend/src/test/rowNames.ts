/**
 * Buttons, links, boxes, ticks and lists in a list's rows and cards whose
 * name is the same on each, read from the source: "Edit" on every row does
 * not say which row it is for to someone who goes from control to control
 * with a screen reader.
 *
 * A row is what a `.map(…)` draws, with every component drawn in it and what
 * every function called in it draws. A name with anything in it that is worked
 * out, such as `Edit ${map.name}`, is taken as saying which, so one that names
 * something else passes. An `aria-label` is the whole name; without one it is
 * the words on the control or on the `<label>` it has, or else its `title` or
 * its placeholder. A box a component draws from what it is given is judged
 * where that is one of FIELD, and passes otherwise.
 */

import ts from 'typescript';
import { attributeOf, parsed } from './nestedColours';

const NAMED = /^(?:button|a|Button|Link|NavLink|IconButton)$/;
const FIELD = /^(?:input|select|textarea|NumberField)$/;
type Tag = ts.JsxOpeningElement | ts.JsxSelfClosingElement;

/** Whether what `node` puts on the screen has words that are not written out in the source. */
function saysMore(node: ts.Node): boolean {
  if (ts.isJsxElement(node)) return node.children.some(saysMore);
  if (ts.isJsxFragment(node)) return node.children.some(saysMore);
  // An icon, or a component given its words: one given something worked out may say it.
  if (ts.isJsxSelfClosingElement(node)) return false;
  if (ts.isJsxText(node) || ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) return false;
  if (ts.isJsxExpression(node)) return node.expression !== undefined && saysMore(node.expression);
  if (ts.isParenthesizedExpression(node)) return saysMore(node.expression);
  if (ts.isConditionalExpression(node)) return saysMore(node.whenTrue) || saysMore(node.whenFalse);
  if (ts.isBinaryExpression(node)) {
    if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return saysMore(node.right);
    return saysMore(node.left) || saysMore(node.right);
  }
  return ![ts.SyntaxKind.NullKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.TrueKeyword].includes(node.kind)
    && !(ts.isIdentifier(node) && node.text === 'undefined');
}

/** The words written out between an element's tags. */
const writtenIn = (node: ts.Node): string => (ts.isJsxText(node) ? node.text : node.getChildren().map(writtenIn).join(' ')).replace(/\s+/g, ' ').trim();

/** Whether a field's `<label>` says more: the field itself, which may be in it, does not count. */
const labelSaysMore = (label: ts.Node, file: ts.SourceFile): boolean => ts.isJsxElement(label)
  && label.children.some((child) => !(ts.isJsxElement(child) && FIELD.test(child.openingElement.tagName.getText(file))) && saysMore(child));

/** Whether a field's name says which row it is in, and the name it has. */
function fieldName(tag: Tag, file: ts.SourceFile, labels: Map<string, ts.JsxElement[]>): { says: boolean; name: string } {
  const text = (node: ts.Node | undefined) => node?.getText(file) ?? '';
  // One drawn from what it is given is named where it is given it, and nobody reads a hidden one.
  const spread = tag.attributes.properties.some(ts.isJsxSpreadAttribute);
  const hidden = /^["'](?:file|hidden)["']$/.test(text(attributeOf(tag, 'type')));
  if (spread || hidden || attributeOf(tag, 'aria-labelledby')) return { says: true, name: '' };
  const label = attributeOf(tag, 'aria-label');
  if (label) return { says: saysMore(label), name: text(label) };
  let around: ts.Node = tag.parent;
  while (around.parent && !(ts.isJsxElement(around) && text(around.openingElement.tagName) === 'label')) around = around.parent;
  const id = text(attributeOf(tag, 'id'));
  const own = ts.isJsxElement(around) ? [around] : labels.get(id) ?? [];
  if (own.length > 0) return { says: own.some((one) => labelSaysMore(one, file)), name: writtenIn(own[0]) };
  // An id it is given: its label is where the id comes from.
  if (/^\w+$/.test(id) && !new RegExp(`const ${id}\\b`).test(file.text)) return { says: true, name: '' };
  const other = attributeOf(tag, 'title') ?? attributeOf(tag, 'placeholder');
  return { says: other !== undefined && saysMore(other), name: text(other) };
}

interface Named { path: string; line: number; name: string }
/** What a component draws outside any window it opens. */
interface Component { draws: Set<string>; fixed: Named[] }

const isRowMap = (node: ts.Node): boolean =>
  ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'map';

/** Whether `node` is a function, or one kept by React between renders. */
const isFunction = (node: ts.Node | undefined): boolean => node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node)
  || (ts.isCallExpression(node) && /useCallback$/.test(node.expression.getText()) && isFunction(node.arguments[0])));

/** What a person or a file calls a thing, which another may be called too. */
const GIVEN_NAME = /\??\.(?:name|displayName|userName|title|filename|originalName|text|class)\b(?!\s*\()/;

/** Whether `node` reads a name a person gave, itself or through a constant of the file, that `namesApart` has not told apart. */
function readsGivenName(node: ts.Node, file: ts.SourceFile): boolean {
  if (GIVEN_NAME.test(node.getText(file))) return true;
  let reads = false;
  const visit = (inner: ts.Node): void => {
    if (ts.isIdentifier(inner)) {
      const held = new RegExp(`const ${inner.text}\\b[^=\\n]*= (?!namesApart)([^;\\n]*);`).exec(file.text)?.[1] ?? '';
      if (GIVEN_NAME.test(held) && !held.includes('=>')) reads = true;
    }
    ts.forEachChild(inner, visit);
  };
  visit(node);
  return reads;
}

/** A control named by what a button shows, where that is only a name. */
const shownName = (node: ts.Node, file: ts.SourceFile): ts.Node | undefined => (ts.isJsxElement(node)
  ? node.children.find((child) => ts.isJsxExpression(child) && child.expression !== undefined && ts.isPropertyAccessExpression(child.expression) && GIVEN_NAME.test(child.getText(file)))
  : undefined);

/**
 * Each control in a row that is named by a name somebody gave, which two rows
 * may share: it takes the name from `namesApart`, and so does what a row is
 * handed as `called`.
 */
export const givenNameOnRows = (sources: [string, string][]): string[] => controlsOnRows(sources, (node, tag, drawn, file) => {
  const handed = attributeOf(tag, 'called');
  if (handed && readsGivenName(handed, file)) return `called=${handed.getText(file)}`;
  if (!FIELD.test(drawn) && !NAMED.test(drawn)) return null;
  const label = attributeOf(tag, 'aria-label') ?? (NAMED.test(drawn) ? shownName(node, file) : undefined);
  return label && readsGivenName(label, file) ? label.getText(file) : null;
});

/** Each control in `sources`, pairs of a file's path and its text, that stands in a row and has a name every row's has. */
export const sameNameOnEachRow = (sources: [string, string][]): string[] => controlsOnRows(sources, (node, tag, drawn, file, labels) => {
  if (FIELD.test(drawn)) {
    const { says, name } = fieldName(tag, file, labels);
    return says ? null : name;
  }
  if (!NAMED.test(drawn)) return null;
  const label = attributeOf(tag, 'aria-label');
  const title = attributeOf(tag, 'title');
  const words = file.text.slice(tag.end, node.end).replace(/<[^>]*>/g, '').trim();
  const says = attributeOf(tag, 'aria-labelledby') ? true : label ? saysMore(label) : (ts.isJsxElement(node) && saysMore(node)) || (!words && title !== undefined && saysMore(title));
  return says ? null : label ? label.getText(file) : words || title?.getText(file) || '';
});

/** What is wrong with an element that stands in a row, or null. */
type Judge = (node: ts.Node, tag: Tag, drawn: string, file: ts.SourceFile, labels: Map<string, ts.JsxElement[]>) => string | null;

function controlsOnRows(sources: [string, string][], judge: Judge): string[] {
  const found: Named[] = [];
  // Two components may share a name; a row that draws one is taken as drawing both.
  const components = new Map<string, Component[]>();
  const inRows = new Set<string>();

  for (const [path, source] of sources) {
    const file = parsed(source);
    /** A function that draws part of a row is known by its file too: many have a `renderRow`. */
    const local = (name: string) => `${path}#${name}`;
    const labels = new Map<string, ts.JsxElement[]>();
    const readLabels = (node: ts.Node): void => {
      const points = ts.isJsxElement(node) ? attributeOf(node.openingElement, 'htmlFor')?.getText(file) : undefined;
      if (points !== undefined && ts.isJsxElement(node)) labels.set(points, [...labels.get(points) ?? [], node]);
      ts.forEachChild(node, readLabels);
    };
    readLabels(file);
    const read = (node: ts.Node, owner: Component | null, inRow: boolean): void => {
      let own = owner;
      const named = (ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) && node.name && ts.isIdentifier(node.name) ? node.name.text : '';
      if (/^[A-Z][A-Za-z]*[a-z]/.test(named)) {
        own = { draws: new Set(), fixed: [] };
        components.set(named, [...components.get(named) ?? [], own]);
      } else if (named && (ts.isFunctionDeclaration(node) || (ts.isVariableDeclaration(node) && isFunction(node.initializer)))) {
        own = { draws: new Set(), fixed: [] };
        components.set(local(named), [...components.get(local(named)) ?? [], own]);
      }
      if (ts.isCallExpression(node)) {
        const called = isRowMap(node) ? node.arguments[0] : node.expression;
        if (called && ts.isIdentifier(called)) {
          if (inRow || isRowMap(node)) inRows.add(local(called.text));
          own?.draws.add(local(called.text));
        }
      }
      const tag = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
      if (tag) {
        const drawn = tag.tagName.getText(file).replace(/^motion\./, '');
        // One window is open at a time, so what a row's window holds stands in no row, but for its own rows.
        if (drawn === 'Modal') {
          ts.forEachChild(node, (child) => read(child, { draws: new Set(), fixed: [] }, false));
          return;
        }
        if (/^[A-Z]/.test(drawn)) {
          if (inRow) inRows.add(drawn);
          own?.draws.add(drawn);
        }
        const note = (name: string) => {
          const one = { path, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, name: name.replace(/\s+/g, ' ').slice(0, 60) };
          if (inRow) found.push(one);
          else own?.fixed.push(one);
        };
        const wrong = judge(node, tag, drawn, file, labels);
        if (wrong !== null) note(wrong);
      }
      const rowHere = inRow || isRowMap(node);
      ts.forEachChild(node, (child) => read(child, own, rowHere));
    };
    read(file, null, false);
  }
  for (const name of inRows) for (const inner of components.get(name)?.flatMap(({ draws }) => [...draws]) ?? []) inRows.add(inner);
  for (const name of inRows) {
    found.push(...components.get(name)?.flatMap(({ fixed }) => fixed) ?? []);
  }
  return [...new Set(found.map(({ path, line, name }) => `${path}:${line} ${name}`))].sort();
}

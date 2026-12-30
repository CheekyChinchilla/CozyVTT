/**
 * Buttons, links, boxes and lists with no name, read from the source: a
 * screen reader says "button" for one drawn as an icon alone, and nothing of
 * what it does.
 *
 * A name is an `aria-label`, an `aria-labelledby` or a `title`. A button or a
 * link may have words on it as well, in every way it is drawn: one that shows
 * only a spinner while it works has none then. A box or a list may have a
 * `<label>`, around it or pointing to it, or a placeholder. Something worked
 * out, such as `{label}`, is taken as words, and a component drawn in a button
 * with nothing in it, such as an icon, is not.
 */

import ts from 'typescript';
import { attributeOf, parsed } from './nestedColours';

const PRESSED = /^(?:button|a|Button|Link|NavLink)$/;
const FIELD = /^(?:input|select|textarea|NumberField|Input|Textarea|Select|CurrentPasswordInput)$/;
const NAMING = ['aria-label', 'aria-labelledby', 'title'];

type Tag = ts.JsxOpeningElement | ts.JsxSelfClosingElement;

const words = (node: ts.Node | undefined, file: ts.SourceFile) => node?.getText(file).replace(/^["'](.*)["']$/s, "'$1'").trim() ?? '';
const written = (attribute: ts.Node | undefined, file: ts.SourceFile) => words(attribute, file).replace(/^["'`](.*)["'`]$/s, '$1');
/** Named where it is drawn, by what draws it. */
const takesItsName = (tag: Tag) => tag.attributes.properties.some(ts.isJsxSpreadAttribute);
const isNamed = (tag: Tag, file: ts.SourceFile) => NAMING.some((name) => {
  const given = attributeOf(tag, name);
  return given !== undefined && written(given, file) !== '';
});

/** Whether what `node` draws has words a screen reader gets, whichever way it is drawn. */
function speaks(node: ts.Node, file: ts.SourceFile): boolean {
  const on = (one: ts.Node) => speaks(one, file);
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
    const tag = ts.isJsxElement(node) ? node.openingElement : node;
    if (tag.attributes.properties.some((one) => ts.isJsxAttribute(one) && one.name.getText(file) === 'aria-hidden') && written(attributeOf(tag, 'aria-hidden'), file) !== 'false') return false;
    const name = tag.tagName.getText(file);
    if (name === 'img') return written(attributeOf(tag, 'alt'), file) !== '';
    return isNamed(tag, file) || (ts.isJsxElement(node) && node.children.some(on));
  }
  if (ts.isJsxFragment(node)) return node.children.some(on);
  if (ts.isJsxText(node)) return /[\p{L}\p{N}]/u.test(node.text);
  if (ts.isStringLiteralLike(node)) return node.text.trim() !== '';
  if (ts.isJsxExpression(node)) return node.expression !== undefined && on(node.expression);
  if (ts.isParenthesizedExpression(node)) return on(node.expression);
  if (ts.isConditionalExpression(node)) return on(node.whenTrue) && on(node.whenFalse);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return false;
  // `icon`, or a key's picture.
  return !(/(?:^|\.)icon$/i.test(node.getText(file))) && ![ts.SyntaxKind.NullKeyword, ts.SyntaxKind.FalseKeyword].includes(node.kind);
}

/** Each control in `source` with no name, as its line and its tag. */
export function controlsWithNoName(source: string): string[] {
  const file = parsed(source);
  const found: string[] = [];
  const pointedTo = new Set<string>();
  const readLabels = (node: ts.Node): void => {
    if (ts.isJsxElement(node)) {
      const points = attributeOf(node.openingElement, 'htmlFor') ?? attributeOf(node.openingElement, 'boxId');
      if (points !== undefined && node.children.some((child) => speaks(child, file))) pointedTo.add(words(ts.isConditionalExpression(points) ? points.whenTrue : points, file));
    }
    ts.forEachChild(node, readLabels);
  };
  readLabels(file);

  const hasLabel = (tag: Tag): boolean => {
    const id = words(attributeOf(tag, 'id'), file);
    if (id !== '' && pointedTo.has(id)) return true;
    // An id it is given: its label is where the id comes from.
    if (/^\w+$/.test(id) && !new RegExp(`(?:const|let) ${id}\\b`).test(file.text)) return true;
    let around: ts.Node | undefined = tag.parent;
    while (around !== undefined && !(ts.isJsxElement(around) && /^(?:label|Field)$/.test(around.openingElement.tagName.getText(file)))) around = around.parent;
    if (around === undefined || !ts.isJsxElement(around)) return false;
    return attributeOf(around.openingElement, 'label') !== undefined || around.children.some((child) => speaks(child, file));
  };

  const read = (node: ts.Node): void => {
    const tag = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
    if (tag !== null) {
      const name = tag.tagName.getText(file).replace(/^motion\./, '');
      const named = isNamed(tag, file) || takesItsName(tag);
      const line = file.getLineAndCharacterOfPosition(tag.getStart(file)).line + 1;
      if (PRESSED.test(name) && !named && !(ts.isJsxElement(node) && node.children.some((child) => speaks(child, file)))) found.push(`${line}: <${name}>`);
      if (FIELD.test(name) && !named) {
        // Nobody reads a hidden one, and a button beside it opens a file box.
        const unread = /^(?:hidden|file)$/.test(written(attributeOf(tag, 'type'), file));
        if (!unread && written(attributeOf(tag, 'placeholder'), file) === '' && !hasLabel(tag)) found.push(`${line}: <${name}>`);
      }
    }
    ts.forEachChild(node, read);
  };
  read(file);
  return found;
}

/**
 * Buttons and links in a list's rows and cards whose name is the same on
 * each, read from the source: "Edit" on every row does not say which row it
 * is for to someone who goes from button to button with a screen reader.
 *
 * A row is what a `.map(…)` draws, with every component drawn in it. A name
 * with anything in it that is worked out, such as `Edit ${map.name}`, is taken
 * as saying which, so one that names something else passes. An `aria-label`
 * is the whole name; without one it is the words on the control, or its
 * `title` where it shows an icon alone.
 */

import ts from 'typescript';
import { attributeOf, parsed } from './nestedColours';

const NAMED = /^(?:button|a|Button|Link|NavLink|IconButton)$/;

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

interface Named { path: string; line: number; name: string }
/** What a component draws outside any window it opens. */
interface Component { draws: Set<string>; fixed: Named[] }

const isRowMap = (node: ts.Node): boolean =>
  ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'map';

/** Each button or link in `sources`, pairs of a file's path and its text, that stands in a row and has a name every row's has. */
export function sameNameOnEachRow(sources: [string, string][]): string[] {
  const found: Named[] = [];
  // Two components may share a name; a row that draws one is taken as drawing both.
  const components = new Map<string, Component[]>();
  const inRows = new Set<string>();

  for (const [path, source] of sources) {
    const file = parsed(source);
    const read = (node: ts.Node, owner: Component | null, inRow: boolean): void => {
      let own = owner;
      const named = (ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) && node.name && ts.isIdentifier(node.name) ? node.name.text : '';
      if (/^[A-Z][A-Za-z]*[a-z]/.test(named)) {
        own = { draws: new Set(), fixed: [] };
        components.set(named, [...components.get(named) ?? [], own]);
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
        if (NAMED.test(drawn)) {
          const label = attributeOf(tag, 'aria-label');
          const pointed = attributeOf(tag, 'aria-labelledby');
          const title = attributeOf(tag, 'title');
          const words = file.text.slice(tag.end, node.end).replace(/<[^>]*>/g, '').trim();
          const says = pointed ? true : label ? saysMore(label) : (ts.isJsxElement(node) && saysMore(node)) || (!words && title !== undefined && saysMore(title));
          if (!says) {
            const one = { path, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, name: (label ? label.getText(file) : words || title?.getText(file) || '').replace(/\s+/g, ' ').slice(0, 60) };
            if (inRow) found.push(one);
            else own?.fixed.push(one);
          }
        }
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

/**
 * What a memoised component is given that is made at each draw: a function, an
 * object or a list written in the parent's markup or held in a constant of the
 * parent's. `memo` draws a row again when what it is given differs, so such a
 * row is drawn at every letter typed near it.
 */
import ts from 'typescript';
import { parsed } from './nestedColours';

const everyNode = (root: ts.Node, see: (node: ts.Node) => void) => {
  const visit = (node: ts.Node) => { see(node); ts.forEachChild(node, visit); };
  visit(root);
};

const isMemo = (node: ts.Node | undefined): node is ts.CallExpression =>
  node !== undefined && ts.isCallExpression(node) && /^(React\.)?memo$/.test(node.expression.getText());

/** What a file calls its memoised components. */
function memoised(source: ts.SourceFile): string[] {
  const names: string[] = [];
  everyNode(source, (node) => {
    if (ts.isVariableDeclaration(node) && isMemo(node.initializer)) names.push(node.name.getText());
    if (ts.isExportAssignment(node) && isMemo(node.expression)) names.push(node.expression.arguments[0].getText());
  });
  return names;
}

const isMade = (node: ts.Node) =>
  ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node);

/** Everything `expression` can come to: both sides of a choice. */
function outcomes(expression: ts.Expression): ts.Expression[] {
  if (ts.isParenthesizedExpression(expression)) return outcomes(expression.expression);
  if (ts.isConditionalExpression(expression)) return [...outcomes(expression.whenTrue), ...outcomes(expression.whenFalse)];
  if (ts.isBinaryExpression(expression)) return [...outcomes(expression.left), ...outcomes(expression.right)];
  return [expression];
}

/** Each thing made at each draw that a memoised component of `sources`, pairs of a file's path and its text, is given. */
export function madeForMemoised(sources: [string, string][]): string[] {
  const components = new Set(sources.flatMap(([, source]) => memoised(parsed(source))));
  return sources.flatMap(([path, text]) => {
    const source = parsed(text);
    const made = new Set<string>();
    const found: string[] = [];
    everyNode(source, (node) => {
      if (ts.isVariableDeclaration(node) && node.initializer && isMade(node.initializer) && !ts.isSourceFile(node.parent.parent.parent)) made.add(node.name.getText());
    });
    everyNode(source, (node) => {
      if (!(ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) || !components.has(node.tagName.getText())) return;
      for (const property of node.attributes.properties) {
        if (!ts.isJsxAttribute(property) || !property.initializer || !ts.isJsxExpression(property.initializer)) continue;
        const value = property.initializer.expression;
        if (value && outcomes(value).some((each) => isMade(each) || (ts.isIdentifier(each) && made.has(each.text)))) {
          found.push(`${path}: <${node.tagName.getText()}> ${property.name.getText()}`);
        }
      }
    });
    return found;
  });
}

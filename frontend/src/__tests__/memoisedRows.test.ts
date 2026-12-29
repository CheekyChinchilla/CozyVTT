/**
 * A memoised component is given nothing made at each draw.
 *
 * `memo` draws a row again only when what it is given differs, and a function,
 * object or list written in the parent's markup, or held in a constant of the
 * parent's, is a new one at every draw: every row of the list was drawn again
 * for each letter typed near it, as though it were not memoised. A handler
 * goes through `useStableHandler` or `useCallback`, and an object or a list
 * through `useMemo`. This reads every component's markup.
 */
import { it, expect } from 'vitest';
import ts from 'typescript';

const SOURCES = Object.entries(
  import.meta.glob(['/src/**/*.tsx', '!/src/**/__tests__/**'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
).filter(([file]) => !file.includes('/__tests__/') && !file.includes('.test.'));

const parse = (file: string, text: string) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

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

/** The constants a component makes again at each draw, by name. */
function madeEachDraw(source: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  everyNode(source, (node) => {
    if (!ts.isVariableDeclaration(node) || !node.initializer || !isMade(node.initializer)) return;
    if (!ts.isSourceFile(node.parent.parent.parent)) names.add(node.name.getText());
  });
  return names;
}

function givenNew(source: ts.SourceFile, components: ReadonlySet<string>): string[] {
  const made = madeEachDraw(source);
  const found: string[] = [];
  everyNode(source, (node) => {
    if (!(ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) || !components.has(node.tagName.getText())) return;
    for (const property of node.attributes.properties) {
      if (!ts.isJsxAttribute(property) || !property.initializer || !ts.isJsxExpression(property.initializer)) continue;
      const value = property.initializer.expression;
      if (value && outcomes(value).some((each) => isMade(each) || (ts.isIdentifier(each) && made.has(each.text)))) {
        found.push(`<${node.tagName.getText()}> ${property.name.getText()}`);
      }
    }
  });
  return found;
}

const parsed = SOURCES.map(([file, text]) => ({ file, source: parse(file, text) }));
const components = new Set(parsed.flatMap(({ source }) => memoised(source)));

it('finds the memoised components', () => {
  expect([...components]).toEqual(expect.arrayContaining(['ChatMessage', 'AssetCard', 'CharacterCard']));
});

it('sees what is made in the markup, chosen in it, or held in a constant', () => {
  const source = parse('/src/Example.tsx', `
    const Row = memo(RowInner);
    const FIXED = [];
    function List() {
      const open = () => undefined;
      const kept = useStableHandler(open);
      return <><Row a={() => 1} b={x ? { y: 1 } : null} c={open} d={kept} e={FIXED} f={x === 1} g="h" /></>;
    }
  `);
  expect(givenNew(source, new Set(memoised(source)))).toEqual(['<Row> a', '<Row> b', '<Row> c']);
});

it('gives no memoised component anything made at each draw', () => {
  expect(parsed.flatMap(({ file, source }) => givenNew(source, components).map((found) => `${file}: ${found}`))).toEqual([]);
});

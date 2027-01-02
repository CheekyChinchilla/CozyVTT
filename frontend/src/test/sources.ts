/** The app's own source files, for the checks that read them. */

import ts from 'typescript';

export const SOURCES = Object.entries(import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/__tests__/**'], { query: '?raw', import: 'default', eager: true }))
  .filter(([file]) => !/\.test\.tsx?$|^\/src\/test\//.test(file))
  .map(([file, text]) => ts.createSourceFile(file.replace('/src/', ''), text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));

/** Every node of the app that `is` one, in the order of its files. */
export function nodesThat<N extends ts.Node>(is: (node: ts.Node) => node is N, within: readonly ts.Node[] = SOURCES): N[] {
  const found: N[] = [];
  const visit = (node: ts.Node): void => {
    if (is(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  within.forEach(visit);
  return found;
}

/** Where `node` stands: its file and its line. */
export function whereIs(node: ts.Node): string {
  const source = node.getSourceFile();
  return `${source.fileName}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
}

/** Whether a comment above `node`, above what it is part of or in its own tag has `words`: how an exception to a check gives its reason beside the code. */
export function saysBeside(node: ts.Node, words: string): boolean {
  if (ts.isJsxOpeningLikeElement(node) && node.getText().includes(words)) return true;
  const { text } = node.getSourceFile();
  for (let at = node; at.parent; at = at.parent) {
    if (ts.getLeadingCommentRanges(text, at.getFullStart())?.some(({ pos, end }) => text.slice(pos, end).includes(words))) return true;
  }
  return false;
}

/** An attribute's expression as it is written, quotes and all; '' for one with none, null where there is no such attribute. */
export function attributeOf(tag: ts.JsxOpeningLikeElement, name: string): string | null {
  const property = tag.attributes.properties.filter(ts.isJsxAttribute).find((one) => one.name.getText() === name);
  if (!property) return null;
  const given = property.initializer;
  return !given ? '' : ts.isJsxExpression(given) ? given.expression?.getText() ?? '' : given.getText();
}

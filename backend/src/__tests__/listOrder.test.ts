/**
 * Every list the backend sorts is sorted to its end.
 *
 * Rows that are equal in what they are sorted by come in any order, another one
 * each time once a row has been changed, and a page of a list then repeats an
 * entry of the page before or leaves one out. So what a query sorts by ends in
 * something no two rows share: their id.
 */

import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';
import ts from 'typescript';

const SRC = join(__dirname, '..');

/** The sorts that may end in something else, and why. */
const OTHERWISE = {
  onlyTheValueIsRead: [
    "services/adminMfaPolicy.ts: { createdAt: 'asc' }",
    "services/adminMfaPolicy.ts: { createdAt: 'desc' }",
    "services/sessionState.ts: { sessionNumber: 'desc' }",
  ],
  oneRowForEach: ["services/assetGrounds.ts: { campaignId: 'asc' }"],
};
/** What no two rows of a table share. */
const UNIQUE = ['id', 'creatureId'];

const productFiles = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
  const path = join(folder, entry.name);
  if (entry.isDirectory()) return /^__(tests|mocks)__$/.test(entry.name) ? [] : productFiles(path);
  return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
}).sort();

/** The name a sort's last entry goes by: null where that cannot be read here. */
function lastSortedBy(sort: ts.Expression): string | null {
  if (ts.isArrayLiteralExpression(sort)) return sort.elements.length === 0 ? null : lastSortedBy(sort.elements[sort.elements.length - 1]);
  if (!ts.isObjectLiteralExpression(sort) || sort.properties.length !== 1) return null;
  return sort.properties[0].name?.getText() ?? null;
}

/** The sorts written out in a file, each as it stands there. One made elsewhere (`DRAWING_ORDER`) is not among them. */
function sortsIn(path: string): { at: string; by: string | null }[] {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
  const found: { at: string; by: string | null }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && node.name.getText() === 'orderBy' && (ts.isArrayLiteralExpression(node.initializer) || ts.isObjectLiteralExpression(node.initializer))) {
      const spread = ts.isArrayLiteralExpression(node.initializer) && node.initializer.elements.some(ts.isSpreadElement);
      if (!spread) found.push({ at: `${relative(SRC, path)}: ${node.initializer.getText()}`, by: lastSortedBy(node.initializer) });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

it('ends every sort of a query in what no two rows share', () => {
  const sorts = productFiles(SRC).flatMap(sortsIn);
  expect(sorts.length).toBeGreaterThan(40);
  const open = sorts.filter(({ by }) => by === null || !UNIQUE.includes(by)).map(({ at }) => at);
  expect(open.sort()).toEqual(Object.values(OTHERWISE).flat().sort());
});

/**
 * Every sort of a list goes to its end.
 *
 * Rows that are equal in what they are sorted by come in any order, another one
 * each time once a row has been changed, and a page of a list then repeats an
 * entry of the page before or leaves one out. So what a query sorts by ends in
 * something no two rows share, their id, and a query that takes a part of the
 * rows is sorted. A sort that may end in something else says so in a comment
 * above it: "Ends in no id", and why.
 */

import ts from 'typescript';
import { parsed, saysBeside, sourcesIn, SRC, whereIs } from './helpers/sources';

/** What no two rows of a table share. */
const UNIQUE = ['id', 'creatureId'];

/** The name a sort's last entry goes by: null where that cannot be read here. */
function lastSortedBy(sort: ts.Expression): string | null {
  if (ts.isArrayLiteralExpression(sort)) return sort.elements.length === 0 ? null : lastSortedBy(sort.elements[sort.elements.length - 1]);
  // Made elsewhere (`DRAWING_ORDER`), and spread here.
  if (ts.isSpreadElement(sort)) return 'id';
  if (!ts.isObjectLiteralExpression(sort) || sort.properties.length !== 1) return null;
  return sort.properties[0].name?.getText() ?? null;
}

const sorts: ts.PropertyAssignment[] = [];
const parts: ts.ObjectLiteralExpression[] = [];
for (const file of sourcesIn(SRC)) {
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && node.name.getText() === 'orderBy' && (ts.isArrayLiteralExpression(node.initializer) || ts.isObjectLiteralExpression(node.initializer))) sorts.push(node);
    if (ts.isCallExpression(node) && /\.findMany$/.test(node.expression.getText()) && node.arguments[0] && ts.isObjectLiteralExpression(node.arguments[0])) parts.push(node.arguments[0]);
    ts.forEachChild(node, visit);
  };
  visit(parsed(file));
}

it('ends every sort of a query in what no two rows share', () => {
  expect(sorts).not.toHaveLength(0);
  const open = sorts.filter((sort) => !UNIQUE.includes(lastSortedBy(sort.initializer) ?? '') && !saysBeside(sort, 'Ends in no id'));
  expect(open.map(whereIs)).toEqual([]);
});

it('sorts every read that takes a part of the rows', () => {
  const has = (query: ts.ObjectLiteralExpression, name: string) => query.properties.some((property) => property.name?.getText() === name);
  expect(parts.filter((query) => has(query, 'take') && !has(query, 'orderBy')).map(whereIs)).toEqual([]);
});

/**
 * Who sent a change is asked again once it has waited (services/gmNow.ts,
 * services/platformAdmins.ts), and that is asked last: a change that asks and
 * then waits once more is made for somebody who may have signed out, or lost
 * their role, in that wait.
 *
 * A change made by changeThatWaits asks for each lock for a moment only, and
 * is begun again from its start, its asking included, where it does not get
 * one. So what it asks is never older than that moment, until it calls
 * `waitForTheRest`: from there on it waits for seconds. Those, and the
 * transactions made another way, are found in the source here, and the last
 * thing each does is to ask. A change of a map says who may still make it
 * (`holdToSender`). One that asks nobody says so in a comment above it: "Asks
 * nobody", and why.
 */

import ts from 'typescript';
import { parsed, saysBeside, sourcesIn, SRC, whereIs } from './helpers/sources';

/** What asks whether the sender of a change may make it still. Each throws where they may not, which undoes the change. */
const ASKS = new Set(['stillSentBy', 'holdToSignIn', 'holdToAdmin', 'holdToGm', 'holdToWhoAsked', 'holdToSender']);
/** What is handed a change and asks after it. */
const ASKS_AFTER = new Set(['keptForAdmin']);

type Func = ts.ArrowFunction | ts.FunctionExpression;
const isFunc = (node: ts.Node | undefined): node is Func => node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));

/** What a call names: `b` of `a.b()`, and `b` of `b()`. */
const nameOf = ({ expression }: ts.CallExpression): string => (ts.isPropertyAccessExpression(expression) ? expression.name.text : expression.getText());

/** Whether the last thing `change` waits for, on each way through it, is to ask who sent it. */
function asksLast(change: Func): boolean {
  const awaited: ts.AwaitExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node) && node !== change) return;
    ts.forEachChild(node, visit);
    if (ts.isAwaitExpression(node)) awaited.push(node);
  };
  visit(change);
  const isAsk = (node: ts.AwaitExpression | undefined): boolean => node !== undefined && ts.isCallExpression(node.expression) && ASKS.has(nameOf(node.expression));
  const last = awaited.at(-1);
  // Of an if and its else, both ask.
  const branch = last && ts.isExpressionStatement(last.parent) && ts.isIfStatement(last.parent.parent) ? last.parent.parent : undefined;
  if (branch?.elseStatement && last && branch.elseStatement === last.parent && !isAsk(awaited.at(-2))) return false;
  return isAsk(last);
}

const changes: { node: ts.Node; asks: boolean }[] = [];

for (const file of sourcesIn(SRC)) {
  const visit = (node: ts.Node): void => {
    ts.forEachChild(node, visit);
    if (!ts.isCallExpression(node)) return;
    const name = nameOf(node);
    const change = node.arguments.find(isFunc);
    const handed = node.arguments.some((argument) => ts.isCallExpression(argument) && ASKS_AFTER.has(nameOf(argument)));
    if ((name === 'changeThatWaits' || name === 'changeInTurn') && change && change.parameters.length > 1) changes.push({ node, asks: asksLast(change) });
    if (name === '$transaction' && !ts.isArrayLiteralExpression(node.arguments[0])) changes.push({ node, asks: handed || (change !== undefined && asksLast(change)) });
    if (name === 'changeHoldingLock') changes.push({ node, asks: handed });
    if (ASKS_AFTER.has(name)) changes.push({ node, asks: change !== undefined });
    if (name === 'withMapsLocked') {
      const options = node.arguments[2];
      changes.push({ node, asks: options !== undefined && ts.isObjectLiteralExpression(options) && options.properties.some((property) => property.name?.getText() === 'holdToSender') });
    }
  };
  visit(parsed(file));
}

it('asks last who sent a change that has waited, or says beside it why nobody is asked', () => {
  expect(changes).not.toHaveLength(0);
  expect(changes.filter(({ node, asks }) => !asks && !saysBeside(node, 'Asks nobody')).map(({ node }) => whereIs(node))).toEqual([]);
});

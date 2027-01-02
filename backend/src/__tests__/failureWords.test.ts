/**
 * What the server says where something of its own went wrong: what failed, and
 * what to do next. "Failed to fetch stats" left a person with nothing to do
 * about it, and the pages show what the server says as it is sent.
 *
 * A route says it through `route` (middleware/route.ts), and most of the rest
 * through failedTo (utils/failedTo.ts), which both add what to do next. Every
 * other text of that shape that is not for the log is found in the source here.
 */

import { readFileSync } from 'fs';
import { relative } from 'path';
import ts from 'typescript';
import { failedTo, MAY_BE_MADE } from '../utils/failedTo';
import { sourcesIn, SRC } from './helpers/sources';

/** What stands in for a value in a text. */
const VALUE = '…';

/** What says that something failed, wherever it is written; an answer's title ("Backup Failed") is not one. */
const FAILURE = /^(?:(?:Failed to|Could not|Couldn't|Unable to|An unexpected error|Internal server error)\b.*|[A-Z].* failed\.?)$/;

/** Whether a message says something after what failed. */
const goesOn = (message: string): boolean => /[.!?…)] [A-Z…]/.test(message);

const isJoined = (node: ts.Node): node is ts.BinaryExpression => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;

/** A text as it reads, whichever way it is written. */
function textOf(node: ts.Node): string {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map(({ literal }) => VALUE + literal.text).join('');
  return isJoined(node) ? textOf(node.left) + textOf(node.right) : VALUE;
}

/** Whether the node is in a log line, in an error that is only logged, or says what is wrong with the dice somebody typed. */
function isForTheLog(node: ts.Node): boolean {
  for (let at = node; at.parent; at = at.parent) {
    if (ts.isCallExpression(at) && /^(?:logger|console)\./.test(at.expression.getText())) return true;
    if (ts.isNewExpression(at) && ['Error', 'DiceParserError'].includes(at.expression.getText())) return true;
  }
  return false;
}

/** The texts of a file that say something failed, and stop there. */
function stopsIn(text: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const said = textOf(node);
    if (said !== VALUE && FAILURE.test(said) && !goesOn(said) && !isForTheLog(node)) found.push(said);
    // A part of a longer text is no text of its own.
    if (!isJoined(node) && !ts.isTemplateExpression(node)) ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile('one.ts', text, ts.ScriptTarget.Latest, true));
  return found;
}

it('says what failed and what to do next', () => {
  expect(sourcesIn(SRC).flatMap((path) => stopsIn(readFileSync(path, 'utf8')).map((said) => `${relative(SRC, path)}: ${said}`))).toEqual([]);
});

it.each([
  ["res.status(500).json({ error: 'x', message: 'Failed to fetch stats' });", ['Failed to fetch stats']],
  ['refuse(`Failed to import${why}`);', [`Failed to import${VALUE}`]],
  ["refuse(done.message ?? 'Failed to ' + what);", [`Failed to ${VALUE}`]],
  ["return { success: false, error: 'Internal server error' };", ['Internal server error']],
  ["socket.emit('error', { message: 'Authentication failed' });", ['Authentication failed']],
  ["refuse('Failed to roll. Try again in a moment.');", []],
  ["refuse(failedTo('roll'));", []],
  ["logger.error('Failed to roll', { error: 'Internal server error' });", []],
  ["throw new Error('Failed to roll');", []],
])('reads %s', (source, stops) => {
  expect(stopsIn(source)).toEqual(stops);
});

it('goes on in what failedTo says', () => {
  expect(failedTo('fetch stats')).toBe('Failed to fetch stats. Try again in a moment.');
  expect(goesOn(failedTo('create the note', MAY_BE_MADE))).toBe(true);
});

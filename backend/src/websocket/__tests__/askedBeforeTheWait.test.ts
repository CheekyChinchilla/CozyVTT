/**
 * What a connection is, a handler asks once, before it waits.
 *
 * `socket.campaignId` and `socket.role` are what they are at the moment they
 * are read: the connection may join another campaign, and a role may change,
 * while a handler waits. One that read them again after a wait made an event of
 * one campaign in another (switchedWhileWaiting.integration.test.ts).
 *
 * So the source of every handler is read here: `socket.campaignId`,
 * `socket.role` and what is destructured from `socket` are read only in the
 * callback of a `socket.on`, before its first `await`. Anywhere else is after
 * a wait, or may be called after one, and asks through mapAccess.ts: roleIn
 * for a connection still in the campaign, roleSince for a member, roleNow
 * under a lock.
 */

import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import ts from 'typescript';

const FOLDER = join(__dirname, '..');
const FILES = [
  ...readdirSync(join(FOLDER, 'handlers')).filter((name) => name.endsWith('.ts')).map((name) => `handlers/${name}`),
  ...readdirSync(FOLDER).filter((name) => name.endsWith('.ts')),
];

/** What may read it elsewhere, by file and what the function is called, and why that is sound. */
const SOUND: Readonly<Record<string, string>> = {
  'mapAccess.ts roleIn': 'the question itself, asked with the campaign and answered in one step',
  'events.ts authenticateInto': 'sets them, and after each wait asks whether the connection is still in the campaign it joined',
  'events.ts leaveCampaignRooms': 'clears them in its first step',
  'events.ts settleMembership': 'asks, after its read, whether the connection is still in the campaign it was read for',
  'shared.ts sendFogTo': 'sends in one step, for a caller that has just asked roleIn or roleNow',
};

const isFunction = (node: ts.Node): node is ts.FunctionLikeDeclaration =>
  ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node);

/** Whether a function is the callback of `socket.on(...)`. */
const isHandler = (node: ts.Node): boolean => ts.isCallExpression(node.parent)
  && node.parent.expression.getText() === 'socket.on' && node.parent.arguments[1] === node;

/** What a function is called: its name, the event it handles, or what it is passed to or kept as. */
function nameOf(node: ts.FunctionLikeDeclaration): string {
  if (node.name) return node.name.getText();
  if (ts.isCallExpression(node.parent)) return node.parent.arguments[0] !== node ? node.parent.arguments[0].getText().replace(/'/g, '') : node.parent.expression.getText();
  return ts.isVariableDeclaration(node.parent) ? node.parent.name.getText() : 'a function';
}

/** Where each file reads what a connection is, outside a handler's first step. */
function readsAfterAWait(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node, within: ts.FunctionLikeDeclaration | null, firstWait: number): void => {
    let [inside, waited] = [within, firstWait];
    if (isFunction(node)) {
      inside = node;
      waited = Infinity;
      const look = (child: ts.Node): void => {
        // What an awaited call is given is read before the wait.
        if (ts.isAwaitExpression(child) || (ts.isForOfStatement(child) && child.awaitModifier)) waited = Math.min(waited, child.getEnd());
        if (!isFunction(child)) ts.forEachChild(child, look);
      };
      if (node.body) ts.forEachChild(node.body, look);
    }
    const reads = ts.isPropertyAccessExpression(node) && node.expression.getText() === 'socket' && ['campaignId', 'role'].includes(node.name.text)
      && !(ts.isBinaryExpression(node.parent) && node.parent.left === node && node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken);
    const unpacks = ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer?.getText() === 'socket';
    if ((reads || unpacks) && inside && !(isHandler(inside) && node.getStart() < waited)) {
      const name = `${file} ${nameOf(inside)}`;
      if (!(name in SOUND)) found.push(`${name}, line ${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${node.parent.getText().split('\n')[0]}`);
    }
    ts.forEachChild(node, (child) => visit(child, inside, waited));
  };
  visit(source, null, Infinity);
  return found;
}

it('finds a read after a wait, in a function a handler calls and in one it leaves for later', () => {
  const handler = (body: string) => readsAfterAWait('x.ts', `socket.on('x', async () => { ${body} });`).length;
  expect(handler('const { campaignId, role } = socket; await wait(campaignId, role);')).toBe(0);
  expect(handler('if (socket.role !== "GM") return; await wait(socket.campaignId);')).toBe(0);
  expect(handler('await wait(); send(socket.campaignId);')).toBe(1);
  expect(handler('for (;;) { await wait(); if (socket.role) return; }')).toBe(1);
  expect(handler('await wait(); const { campaignId } = socket;')).toBe(1);
  expect(handler('await wait(() => socket.role);')).toBe(1);
  expect(readsAfterAWait('x.ts', 'async function told() { send(socket.campaignId); }')).toHaveLength(1);
});

it.each(FILES)('%s asks what the connection is before it waits', (file) => {
  expect(readsAfterAWait(file, readFileSync(join(FOLDER, file), 'utf8'))).toEqual([]);
});

it('takes the user of a connection for one that never changes', () => {
  const setting = FILES.filter((file) => /\bsocket\.userId = /.test(readFileSync(join(FOLDER, file), 'utf8')));
  expect(setting).toEqual(['auth.ts']);
});

/**
 * What a connection is, a handler asks once, before it waits.
 *
 * `socket.campaignId` and `socket.role` are what they are at the moment they
 * are read: the connection may join another campaign, and a role may change,
 * while a handler waits. One that read them again after a wait made an event of
 * one campaign in another (switchedWhileWaiting.integration.test.ts).
 *
 * So the source of every handler is read here: `socket.campaignId`,
 * `socket.role`, `socket.rooms` and what is destructured from `socket`, by
 * another name or a cast too, are read only in the callback of a `socket.on`,
 * before its first `await`, and not in a loop that waits. Anywhere else is after
 * a wait, or may be called after one, and asks through mapAccess.ts: roleIn
 * for a connection still in the campaign, roleSince for a member, roleNow
 * under a lock. `sentOn`, from which how long an event has waited is counted,
 * is called there alone too. What may read it elsewhere says so in a comment
 * above it: "Asks the connection itself", and why that is sound.
 */

import { join } from 'path';
import ts from 'typescript';
import { parsed, saysBeside, sourcesIn, SRC, whereIs } from '../../__tests__/helpers/sources';

const isFunction = (node: ts.Node): node is ts.FunctionLikeDeclaration =>
  ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node);

/** Whether a function is the callback of `socket.on(...)`, by any name the file has for the connection. */
const isHandler = (node: ts.Node, names: ReadonlySet<string>): boolean => ts.isCallExpression(node.parent)
  && ts.isPropertyAccessExpression(node.parent.expression) && node.parent.expression.name.text === 'on'
  && names.has(node.parent.expression.expression.getText()) && node.parent.arguments[1] === node;

/** An expression without the casts and brackets around it. */
function bare(node: ts.Expression): ts.Expression {
  return ts.isAsExpression(node) || ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) ? bare(node.expression) : node;
}

/** What a connection says of itself that may change while a handler waits: the rooms it is in follow its campaign. */
const CHANGES = ['campaignId', 'role', 'rooms', 'data'];
const CONNECTION = /\bAuthenticated(Socket|Fields)\b/;

/** Whether an expression is a connection: one of the names a file has for it, or something's own by that name (`ctx.socket`). */
function isNamed(node: ts.Expression, names: ReadonlySet<string>): boolean {
  const from = bare(node);
  return (ts.isIdentifier(from) && names.has(from.text)) || (ts.isPropertyAccessExpression(from) && names.has(from.name.text));
}

/**
 * The names a file has for the connection an event came by: `socket`, a
 * parameter whose events it handles, and what is made from one or set to it. A member's
 * own connection, by another name, is one something is sent to, and is asked
 * what it is as it is sent (`recipient`, `member`, `reader`).
 */
function connectionsNamed(source: ts.SourceFile): Set<string> {
  const names = new Set(['socket']);
  const visit = (node: ts.Node): void => {
    if (ts.isParameter(node) && ts.isIdentifier(node.name) && node.type && CONNECTION.test(node.type.getText())
      && new RegExp(`\\b${node.name.text}\\.on\\(`).test(node.parent.getText())) names.add(node.name.text);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && isNamed(node.initializer, names)) names.add(node.name.text);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && isNamed(node.right, names)) {
      if (ts.isIdentifier(node.left)) names.add(node.left.text);
      if (ts.isPropertyAccessExpression(node.left)) names.add(node.left.name.text);
    }
    ts.forEachChild(node, visit);
  };
  // Again while a name is found: one may be made above from one that is only found to be a connection below.
  for (let known = 0; known < names.size;) {
    known = names.size;
    visit(source);
  }
  return names;
}

/** Whether something is waited for in `node`, functions left for later aside. */
const waits = (node: ts.Node): boolean => ts.isAwaitExpression(node) || (ts.isForOfStatement(node) && node.awaitModifier !== undefined)
  || (ts.forEachChild(node, (child) => !isFunction(child) && waits(child)) ?? false);

/** Whether `node` is in a loop of `within` that waits, and so is read again after the wait of the round before. */
function comesRoundAfterAWait(node: ts.Node, within: ts.Node): boolean {
  for (let [child, parent] = [node, node.parent]; child !== within; [child, parent] = [parent, parent.parent]) {
    // What a `for` begins with, or goes through, is read once.
    const once = (ts.isForStatement(parent) && child === parent.initializer) || ((ts.isForOfStatement(parent) || ts.isForInStatement(parent)) && child !== parent.statement);
    if (ts.isIterationStatement(parent, false) && !once && waits(parent)) return true;
  }
  return false;
}

/** What a file reads of a connection outside a handler's first step. */
function readsLate(source: ts.SourceFile): ts.Node[] {
  const names = connectionsNamed(source);
  const isConnection = (node: ts.Expression): boolean => isNamed(node, names);
  const found: ts.Node[] = [];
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
    const isSet = ts.isBinaryExpression(node.parent) && node.parent.left === node && node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
    const reads = !isSet && ((ts.isPropertyAccessExpression(node) && isConnection(node.expression) && CHANGES.includes(node.name.text))
      // By a name in quotes, or one worked out, which may be any of them.
      || (ts.isElementAccessExpression(node) && isConnection(node.expression) && !(ts.isStringLiteralLike(node.argumentExpression) && !CHANGES.includes(node.argumentExpression.text))));
    const unpacks = (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer !== undefined && isConnection(node.initializer))
      || (ts.isParameter(node) && ts.isObjectBindingPattern(node.name) && node.type !== undefined && CONNECTION.test(node.type.getText()));
    const namesSender = ts.isCallExpression(node) && node.expression.getText() === 'sentOn';
    if ((reads || unpacks || namesSender) && inside && !(isHandler(inside, names) && node.getStart() < waited && !comesRoundAfterAWait(node, inside))) found.push(node);
    ts.forEachChild(node, (child) => visit(child, inside, waited));
  };
  ts.forEachChild(source, (child) => visit(child, null, Infinity));
  return found;
}

const handler = (body: string): string => `socket.on('x', async () => { ${body} });`;
const register = (body: string): string => `function register(io: Server, conn: AuthenticatedSocket) { conn.on('x', async () => { ${body} }); }`;
const lateIn = (text: string): number => readsLate(ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true)).length;

it.each([
  'const { campaignId, role } = socket; await wait(campaignId, role);',
  'if (socket.role !== "GM") return; await wait(socket.campaignId);',
  'await wait(); socket.role = role;',
  "await wait(); send(socket['id']);",
  'await wait(); send(ctx.member.role);',
  'const sender = sentOn(socket, sent); await change(sender);',
  'await change(sentOn(socket, sent));',
  'for (let role = socket.role; role; role = next()) await wait(role);',
  'for (const id of idsIn(socket.campaignId)) await wait(id);',
  'for (const id of ids) send(socket.campaignId, id); await wait();',
])('lets be what is asked before the wait: %s', (body) => {
  expect(lateIn(handler(body))).toBe(0);
});

it.each([
  'await wait(); send(socket.campaignId);',
  'await wait(); const { campaignId } = socket;',
  'await wait(() => socket.role);',
  'await wait(); const inIt = socket.rooms.has(id);',
  'await wait(); await change(sentOn(socket, sent));',
  'await inTurn(() => change(sentOn(socket, sent)));',
  // Come round to again by a loop, though it stands above the wait.
  'for (;;) { await wait(); if (socket.role) return; }',
  'for (const id of ids) { send(socket.campaignId); await wait(id); }',
  'while (socket.campaignId === campaignId) await wait();',
  'do { send(socket.role); } while (await wait());',
  // By another name, or in another way.
  'await wait(); send((socket as AuthenticatedFields).role);',
  "await wait(); send(socket['role']);",
  'await wait(); send(socket[key]);',
  'const sender = socket as AuthenticatedFields; await wait(); send(sender.campaignId);',
  'await wait(); const { role } = ctx.socket;',
  'let sender; sender = socket; await wait(); send(sender.campaignId);',
  'ctx.sender = socket; await wait(); send(ctx.sender.role);',
  'const again = async () => { await wait(); send(sender.role); }; let sender = socket;',
])('finds what is asked after it: %s', (body) => {
  expect(lateIn(handler(body))).toBe(1);
});

it('finds it in a function a handler calls, and where the connection has another name', () => {
  expect(lateIn('async function told() { send(socket.campaignId); }')).toBe(1);
  expect(lateIn('const told = ({ role }: AuthenticatedSocket) => send(role);')).toBe(1);
  expect(lateIn(register('send(conn.role); await wait();'))).toBe(0);
  expect(lateIn(register('await wait(); send(conn.role);'))).toBe(1);
});

const files = sourcesIn(SRC).map(parsed).filter((source) => source.fileName.startsWith(join(SRC, 'websocket')) || CONNECTION.test(source.text));

it('asks what a connection is before it waits, in every file that knows what one is', () => {
  const late = files.flatMap(readsLate);
  expect(late).not.toHaveLength(0);
  expect(late.filter((node) => !saysBeside(node, 'Asks the connection itself')).map(whereIs)).toEqual([]);
});

it('takes the user of a connection for one that never changes', () => {
  expect(files.filter(({ text }) => /\bsocket\.userId = /.test(text)).map(({ fileName }) => fileName)).toEqual([join(SRC, 'websocket/auth.ts')]);
});

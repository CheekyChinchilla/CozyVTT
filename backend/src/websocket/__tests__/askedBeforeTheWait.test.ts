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
 * is called there alone too.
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
  'handlers/tokens.ts frameRecipient': 'takes down a member a frame of a drag is for, as they are when it is asked',
  'events.ts disconnect': 'takes a connection that has closed, and joins nothing again, out of what it is still in',
  'utils.ts stepFor': 'asks a member what they are as they are sent something, or as a step of it is worked out ahead for whoever they are then (oncePerMemberInSteps)',
  'utils.ts endSignedOutSocket': 'tells a connection what it is in, and ends it, in one step',
  'utils.ts applyRoleToLiveSockets': 'gives each connection its new role, in one step once they are found',
  'utils.ts clearCampaignFromLiveSockets': 'takes each connection out of the campaign, in one step once they are found',
  'utils.ts clearDeletedCampaignFromLiveSockets': 'takes each connection out of the campaign, in one step once they are found',
  'shared.ts sendFogTo': 'sends in one step, for a caller that has just asked roleIn or roleNow',
};

const isFunction = (node: ts.Node): node is ts.FunctionLikeDeclaration =>
  ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node);

/** Whether a function is the callback of `socket.on(...)`, by any name the file has for the connection. */
const isHandler = (node: ts.Node, names: ReadonlySet<string>): boolean => ts.isCallExpression(node.parent)
  && ts.isPropertyAccessExpression(node.parent.expression) && node.parent.expression.name.text === 'on'
  && names.has(node.parent.expression.expression.getText()) && node.parent.arguments[1] === node;

/** The function a node is in, if any. */
const functionAround = (node: ts.Node): ts.FunctionLikeDeclaration | null => (node.parent === undefined ? null : isFunction(node.parent) ? node.parent : functionAround(node.parent));

/** What a function is called: its name, the event it handles, what it is passed to or kept as, or the function it comes from. */
function nameOf(node: ts.FunctionLikeDeclaration): string {
  if (node.name) return node.name.getText();
  if (ts.isCallExpression(node.parent)) return node.parent.arguments[0] !== node ? node.parent.arguments[0].getText().replace(/'/g, '') : node.parent.expression.getText();
  if (ts.isVariableDeclaration(node.parent)) return node.parent.name.getText();
  const from = functionAround(node);
  return from ? `what ${nameOf(from)} returns` : 'a function';
}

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

/** Where a file reads what a connection is, outside a handler's first step: in which function, as SOUND names it, and the line. */
function readsLate(file: string, text: string): { within: string; at: string }[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const names = connectionsNamed(source);
  const isConnection = (node: ts.Expression): boolean => isNamed(node, names);
  const found: { within: string; at: string }[] = [];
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
    if ((reads || unpacks || namesSender) && inside && !(isHandler(inside, names) && node.getStart() < waited && !comesRoundAfterAWait(node, inside))) {
      found.push({ within: `${file} ${nameOf(inside)}`, at: `line ${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${node.parent.getText().split('\n')[0]}` });
    }
    ts.forEachChild(node, (child) => visit(child, inside, waited));
  };
  ts.forEachChild(source, (child) => visit(child, null, Infinity));
  return found;
}

/** The same, but for those that are sound. */
const readsAfterAWait = (file: string, text: string): string[] =>
  readsLate(file, text).filter(({ within }) => !(within in SOUND)).map(({ within, at }) => `${within}, ${at}`);

it('finds a read after a wait, in a function a handler calls and in one it leaves for later', () => {
  const handler = (body: string) => readsAfterAWait('x.ts', `socket.on('x', async () => { ${body} });`).length;
  expect(handler('const { campaignId, role } = socket; await wait(campaignId, role);')).toBe(0);
  expect(handler('if (socket.role !== "GM") return; await wait(socket.campaignId);')).toBe(0);
  expect(handler('await wait(); send(socket.campaignId);')).toBe(1);
  expect(handler('for (;;) { await wait(); if (socket.role) return; }')).toBe(1);
  expect(handler('await wait(); const { campaignId } = socket;')).toBe(1);
  expect(handler('await wait(() => socket.role);')).toBe(1);
  expect(handler('await wait(); const inIt = socket.rooms.has(id);')).toBe(1);
  expect(handler('await wait(); socket.role = role;')).toBe(0);
  expect(readsAfterAWait('x.ts', 'async function told() { send(socket.campaignId); }')).toHaveLength(1);
});

it('finds a sender named after a wait', () => {
  const handler = (body: string) => readsAfterAWait('x.ts', `socket.on('x', async () => { const { campaignId, role } = socket; ${body} });`).length;
  expect(handler('const sender = sentOn(socket, { campaignId, role }); await change(sender);')).toBe(0);
  expect(handler('await change(sentOn(socket, { campaignId, role }));')).toBe(0);
  expect(handler('await wait(); await change(sentOn(socket, { campaignId, role }));')).toBe(1);
  expect(handler('await inTurn(() => change(sentOn(socket, { campaignId, role })));')).toBe(1);
});

it('finds one a loop comes round to again, though it stands above the wait', () => {
  const handler = (body: string) => readsAfterAWait('x.ts', `socket.on('x', async () => { ${body} });`).length;
  expect(handler('for (const id of ids) { send(socket.campaignId); await wait(id); }')).toBe(1);
  expect(handler('while (socket.campaignId === campaignId) await wait();')).toBe(1);
  expect(handler('do { send(socket.role); } while (await wait());')).toBe(1);
  expect(handler('for (let role = socket.role; role; role = next()) await wait(role);')).toBe(0);
  expect(handler('for (const id of idsIn(socket.campaignId)) await wait(id);')).toBe(0);
  expect(handler('for (const id of ids) send(socket.campaignId, id); await wait();')).toBe(0);
});

it('finds one by whatever name and in whatever way the connection is asked', () => {
  const handler = (body: string) => readsAfterAWait('x.ts', `socket.on('x', async () => { ${body} });`).length;
  expect(handler('await wait(); send((socket as AuthenticatedFields).role);')).toBe(1);
  expect(handler("await wait(); send(socket['role']);")).toBe(1);
  expect(handler('await wait(); send(socket[key]);')).toBe(1);
  expect(handler("await wait(); send(socket['id']);")).toBe(0);
  expect(handler('const sender = socket as unknown as AuthenticatedFields; await wait(); send(sender.campaignId);')).toBe(1);
  expect(handler('await wait(); const { role } = socket as AuthenticatedFields;')).toBe(1);
  expect(handler('await wait(); send(ctx.socket.role);')).toBe(1);
  expect(handler('await wait(); const { role } = ctx.socket;')).toBe(1);
  expect(handler('const from = ctx.socket; await wait(); send(from.role);')).toBe(1);
  expect(handler('let sender; sender = socket; await wait(); send(sender.campaignId);')).toBe(1);
  expect(handler('ctx.sender = socket; await wait(); send(ctx.sender.role);')).toBe(1);
  expect(handler('const again = async () => { await wait(); send(sender.role); }; let sender = socket;')).toBe(1);
  expect(handler('await wait(); send(ctx.member.role);')).toBe(0);
  const renamed = (body: string) => readsAfterAWait('x.ts', `function register(io: Server, conn: AuthenticatedSocket) { conn.on('x', async () => { ${body} }); }`).length;
  expect(renamed('send(conn.role); await wait();')).toBe(0);
  expect(renamed('await wait(); send(conn.role);')).toBe(1);
  expect(readsAfterAWait('x.ts', 'const told = ({ role }: AuthenticatedSocket) => send(role);')).toHaveLength(1);
});

it('has every file that knows what a connection is to read', () => {
  const src = join(FOLDER, '..');
  const naming = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts') && !name.includes('__tests__') && !name.endsWith('.test.ts'))
    .filter((name) => CONNECTION.test(readFileSync(join(src, name), 'utf8')))
    .map((name) => name.replace(/\\/g, '/'));
  expect(naming.length).toBeGreaterThan(10);
  expect(naming.filter((name) => !FILES.includes(name.replace(/^websocket\//, '')) || !name.startsWith('websocket/'))).toEqual([]);
});

it('excuses only what is there, by its name, and needs it', () => {
  const late = new Set(FILES.flatMap((file) => readsLate(file, readFileSync(join(FOLDER, file), 'utf8'))).map(({ within }) => within));
  expect(Object.keys(SOUND).filter((name) => !late.has(name))).toEqual([]);
  expect(Object.keys(SOUND).filter((name) => name.endsWith(' a function'))).toEqual([]);
});

it('names a function that has no name by where it comes from', () => {
  const names = (text: string) => readsLate('x.ts', text).map(({ within }) => within);
  expect(names('function told() { return () => send(socket.role); }')).toEqual(['x.ts what told returns']);
  expect(names('const told = () => ({ send: () => socket.role });')).toEqual(['x.ts what told returns']);
  expect(names('export default () => socket.role;')).toEqual(['x.ts a function']);
});

it.each(FILES)('%s asks what the connection is before it waits', (file) => {
  expect(readsAfterAWait(file, readFileSync(join(FOLDER, file), 'utf8'))).toEqual([]);
});

it('takes the user of a connection for one that never changes', () => {
  const setting = FILES.filter((file) => /\bsocket\.userId = /.test(readFileSync(join(FOLDER, file), 'utf8')));
  expect(setting).toEqual(['auth.ts']);
});

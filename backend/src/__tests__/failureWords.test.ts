/**
 * What the server says where something of its own went wrong: what failed, and
 * what to do next. "Failed to fetch stats" left a person with nothing to do
 * about it, and the pages show what the server says as it is sent.
 *
 * Every answer of a 500 is found in the source here, whichever way it is
 * written, and with them every other text of that shape that is not for the
 * log, which is how the live table says it. Such a message is two sentences at
 * the least. failedTo (utils/failedTo.ts) says most of them.
 */

import { readdirSync, readFileSync } from 'fs';
import { join, relative, resolve } from 'path';
import ts from 'typescript';
import { failedTo, MAY_BE_MADE } from '../utils/failedTo';

const SRC = resolve(__dirname, '..');

/** What stands in for a value that is not in the source. */
const VALUE = '…';

/** The messages that are let be, by file, and why. */
const LET_BE: Record<string, string[]> = {
  // In development alone, for whoever is writing the server.
  'middleware/errorHandler.ts': ['fields.message', 'String(err)'],
  // What the mail server answered: an administrator asked to be told.
  'routes/admin.ts': ['errorMessage(error)'],
  // Its message is given by whoever asks who holds the most on a game system.
  'routes/adminGameSystems.ts': ['answer.message'],
  // Written where the import stopped, for the person who sent the archive.
  'routes/campaigns.ts': ['error.message'],
};

/** A message, or what stands where one is to be, and the piece of source that says it. */
interface Words { text: string | null; at: ts.Node }
interface Said { file: string; message: string; isRead: boolean }

function sourcesIn(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith('__') ? [] : sourcesIn(path);
    return entry.name.endsWith('.ts') && !/\.(test|d)\.ts$/.test(entry.name) ? [path] : [];
  });
}

/** What says that something failed, wherever it is written; an answer's title ("Backup Failed") is not one. */
const FAILURE = /^(?:(?:Failed to|Could not|Couldn't|Unable to|An unexpected error|Internal server error)\b.*|[A-Z].* failed\.?)$/;

/** The constants of every file by their names, for a message that is written in another. */
const shared = new Map<string, ts.Expression>();

/** The property of an object written out, or undefined. */
function property(object: ts.Node | undefined, name: string): ts.Expression | undefined {
  if (!object || !ts.isObjectLiteralExpression(object)) return undefined;
  for (const one of object.properties) {
    if (ts.isPropertyAssignment(one) && one.name.getText() === name) return one.initializer;
    if (ts.isShorthandPropertyAssignment(one) && one.name.text === name) return one.name;
  }
  return undefined;
}

const isJoined = (node: ts.Node): node is ts.BinaryExpression => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;
const isFailedTo = (node: ts.Node): node is ts.CallExpression => ts.isCallExpression(node) && node.expression.getText() === 'failedTo';

/** Whether the node is a text, and no part of a longer one. */
const isWhole = (node: ts.Node): node is ts.Expression =>
  (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || isJoined(node) || isFailedTo(node))
  && !isJoined(node.parent) && !isFailedTo(node.parent) && !ts.isTemplateSpan(node.parent);

/** Whether the node is in a log line, in an error that is only logged, or says what is wrong with the dice somebody typed. */
function isForTheLog(node: ts.Node): boolean {
  for (let at = node; at.parent; at = at.parent) {
    if (ts.isCallExpression(at) && /^(?:logger|console)\./.test(at.expression.getText())) return true;
    if (ts.isNewExpression(at) && ['Error', 'DiceParserError'].includes(at.expression.getText())) return true;
  }
  return false;
}

/** The messages one file sends for a failure of the server's own. */
function saidIn(file: string, text: string): Said[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const constants = new Map<string, ts.Expression>();
  const functions = new Map<string, ts.FunctionLikeDeclaration>();
  const calls: ts.CallExpression[] = [];
  const nodes: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    nodes.push(node);
    if (ts.isCallExpression(node)) calls.push(node);
    if (ts.isFunctionDeclaration(node) && node.name) functions.set(node.name.text, node);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      if (ts.isArrowFunction(node.initializer)) functions.set(node.name.text, node.initializer);
      else if (node.parent.flags & ts.NodeFlags.Const) constants.set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  /** What an expression says, one for each way it can go; `null` where the source does not say. */
  const words = (node: ts.Expression, isPart = false): Words[] => {
    const unread = [{ text: null, at: node }];
    const one = (part: ts.Expression): string => words(part, true)[0]?.text ?? VALUE;
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return words(node.expression);
    if (ts.isStringLiteralLike(node)) return [{ text: node.text, at: node }];
    if (ts.isTemplateExpression(node)) return [{ text: node.head.text + node.templateSpans.map((span) => one(span.expression) + span.literal.text).join(''), at: node }];
    if (ts.isConditionalExpression(node)) return [...words(node.whenTrue), ...words(node.whenFalse)];
    if (isJoined(node)) return [{ text: one(node.left) + one(node.right), at: node }];
    if (ts.isBinaryExpression(node) && ['||', '??'].includes(node.operatorToken.getText())) return [...words(node.left), ...words(node.right)];
    if (isFailedTo(node)) {
      const [what, next] = node.arguments;
      return [{ text: next ? failedTo(one(what), one(next)) : failedTo(one(what)), at: node }];
    }
    if (ts.isIdentifier(node)) {
      if (node.text === 'MAY_BE_MADE') return [{ text: MAY_BE_MADE, at: node }];
      const constant = constants.get(node.text) ?? shared.get(node.text);
      if (constant) return words(constant);
      // Handed to the function that answers: what each of its callers hands it.
      for (let at: ts.Node = node; at.parent && !isPart; at = at.parent) {
        const name = [...functions].find(([, func]) => func === at)?.[0];
        const index = name === undefined ? -1 : functions.get(name)!.parameters.findIndex((parameter) => parameter.name.getText() === node.text);
        if (index >= 0) return calls.filter((call) => call.expression.getText() === name).flatMap((call) => (call.arguments[index] ? words(call.arguments[index]) : []));
      }
    }
    return unread;
  };

  /** What an answer's body says: written out there, in a constant, or by a function of the file. */
  const saidBy = (body: ts.Expression | undefined): Words[] => {
    if (!body) return [];
    if (ts.isConditionalExpression(body)) return [...saidBy(body.whenTrue), ...saidBy(body.whenFalse)];
    const message = property(body, 'message');
    if (message) return words(message);
    if (ts.isIdentifier(body) && constants.has(body.text)) return saidBy(constants.get(body.text));
    const makes = ts.isCallExpression(body) ? functions.get(body.expression.getText())?.body : undefined;
    const returned = makes && ts.isBlock(makes) ? makes.statements.find(ts.isReturnStatement)?.expression : undefined;
    const written = property(returned, 'message');
    return written ? words(written) : [{ text: null, at: body }];
  };

  const found = new Map<ts.Node, string | null>();
  const add = (some: Words[]): void => { for (const { text: is, at } of some) found.set(at, is); };
  for (const node of nodes) {
    if (ts.isNumericLiteral(node) && node.text === '500') {
      const { parent } = node;
      if (ts.isCallExpression(parent) && ts.isPropertyAccessExpression(parent.expression) && parent.expression.name.text === 'status') {
        // res.status(500).json({ … })
        const sent = ts.isPropertyAccessExpression(parent.parent) ? parent.parent.parent : parent;
        add(ts.isCallExpression(sent) && sent !== parent ? saidBy(sent.arguments[0]) : [{ text: null, at: sent }]);
      } else if (ts.isCallExpression(parent) || ts.isArrayLiteralExpression(parent)) {
        // refuse(res, 500, 'Internal Server Error', '…'), answer(500, { … }), [500, { … }]
        const after = [...(ts.isCallExpression(parent) ? parent.arguments : parent.elements)];
        const last = after.slice(after.indexOf(node) + 1).at(-1);
        if (last) add(ts.isObjectLiteralExpression(last) ? saidBy(last) : words(last));
      } else if (ts.isPropertyAssignment(parent) && parent.name.getText() === 'status') {
        // { status: 500, body: { … } }
        add(saidBy(property(parent.parent, 'body') ?? parent.parent));
      }
    }
    if (isWhole(node) && !isForTheLog(node)) add(words(node).filter(({ text: is }) => is !== null && FAILURE.test(is)));
  }
  return [...found].map(([at, is]) => ({ file, message: is ?? at.getText(), isRead: is !== null }));
}

/** Whether a message says something after what failed. */
const goesOn = (message: string): boolean => /[.!?…)] [A-Z…]/.test(message);

const sources = sourcesIn(SRC).map((path) => ({ file: relative(SRC, path), text: readFileSync(path, 'utf8') }));
for (const { file, text } of sources) {
  for (const statement of ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true).statements) {
    if (!ts.isVariableStatement(statement) || !statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const { name, initializer } of statement.declarationList.declarations) if (ts.isIdentifier(name) && initializer) shared.set(name.text, initializer);
  }
}
const said = sources.flatMap(({ file, text }) => saidIn(file, text));

describe('what the server says where it failed', () => {
  it('is what failed and what to do next', () => {
    const stops = said
      .filter(({ message, isRead }) => !isRead || !goesOn(message))
      .filter(({ file, message }) => !(LET_BE[file] ?? []).includes(message))
      .map(({ file, message }) => `${file}: ${message}`);
    expect(stops).toEqual([]);
  });

  it('is found in the routes and on the live table', () => {
    const inFolder = (folder: string): number => said.filter(({ file }) => file.startsWith(folder)).length;
    expect(inFolder('routes/')).toBeGreaterThan(180);
    expect(inFolder('middleware/')).toBeGreaterThan(8);
    expect(inFolder('websocket/')).toBeGreaterThan(35);
  });

  it('is let be only where it still is', () => {
    const those = Object.entries(LET_BE).flatMap(([file, messages]) => messages.map((message) => `${file}: ${message}`));
    expect(said.map(({ file, message }) => `${file}: ${message}`)).toEqual(expect.arrayContaining(those));
  });

  it.each([
    ["res.status(500).json({ error: 'x', message: 'Failed to fetch stats' });", 'Failed to fetch stats'],
    ["res.status(500)\n  .json({ message: 'An unexpected error occurred' });", 'An unexpected error occurred'],
    ["return refuse(res, 500, 'Internal Server Error', 'Failed to read it');", 'Failed to read it'],
    ["return answer(500, { error: 'x', message: `Failed to import${why}` });", `Failed to import${VALUE}`],
    ["answer = [500, { error: 'x', message: 'Failed to save' }];", 'Failed to save'],
    ["return { status: 500, body: { error: 'x', message: 'Failed to add' } };", 'Failed to add'],
    ["const REPLY = { error: 'x', message: 'It is not installed' }; res.status(500).json(REPLY);", 'It is not installed'],
    ["function reply() { return { message: 'It is full' }; } res.status(500).json(reply());", 'It is full'],
    ["function failed(res, message) { return res.status(500).json({ error: 'x', message }); } failed(res, 'Failed to list');", 'Failed to list'],
    ['res.status(500).json(theirs);', 'theirs'],
  ])('is read in %s', (source, message) => {
    const [found, ...more] = saidIn('routes/one.ts', source);
    expect(more).toEqual([]);
    expect(found.message).toBe(message);
    expect(found.isRead && goesOn(found.message)).toBe(false);
  });

  it.each([
    ["try { a(); } catch (error) { socket.emit('error', { message: 'Failed to roll' }); }", ['Failed to roll']],
    ["try { a(); } catch (error) { refuse('Failed to roll'); }", ['Failed to roll']],
    ["return { success: false, error: 'Internal server error' };", ['Internal server error']],
    ["socket.emit('error', { message: 'Authentication failed' });", ['Authentication failed']],
    ["refuse(done.message ?? 'Failed to ' + what);", [`Failed to ${VALUE}`]],
    ["logger.error('Failed to roll', { error: 'Internal server error' });", []],
    ["throw new Error('Failed to roll');", []],
    ["refuse('You are not the GM');", []],
  ])('is read on the live table in %s', (source, messages) => {
    expect(saidIn('websocket/one.ts', source).map(({ message }) => message)).toEqual(messages);
  });

  it('goes on in what failedTo says', () => {
    expect(failedTo('fetch stats')).toBe('Failed to fetch stats. Try again in a moment.');
    expect(goesOn(failedTo('fetch stats'))).toBe(true);
    expect(goesOn(failedTo('create the note', MAY_BE_MADE))).toBe(true);
  });
});

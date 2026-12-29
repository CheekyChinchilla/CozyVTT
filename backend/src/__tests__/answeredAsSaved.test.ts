/**
 * A change that is saved is answered as saved. A route that reads the database
 * once more for its answer, after its change is made, may find it busy or
 * gone, and then said that the change had failed: a person made it again, or
 * went on without knowing that it was there.
 *
 * So what a route reads after its change is read in the change's own
 * transaction, or before it, or where a failure to read it leaves the answer
 * without it. The routes are found in the source here, and the reads after a
 * change that nothing catches, with those of the functions they call.
 */

import { existsSync, readdirSync, readFileSync } from 'fs';
import { dirname, join, relative, resolve } from 'path';
import ts from 'typescript';

const SRC = resolve(__dirname, '..');
const CHANGING = new Set(['post', 'put', 'patch', 'delete']);

/** What is handed a change, and has made it once it is done. */
const MAKES = new Set([
  'changeThatWaits', 'changeInTurn', '$transaction', 'writeAsSender', 'writeAsGm', 'writeAsMember', 'changeAsAdmin', 'changeCampaignAsGm',
  'changeAsJudged', 'saveAsJudged', 'withMapsLocked', 'withMapsLockedForGm', 'withSessionsHeld', 'changeByCode', 'changeHoldingLock', 'untilPackageFree',
]);
const WRITES = /^(?:create|update|upsert|delete)(?:Many)?(?:AndReturn)?$/;
const READS = /^(?:find\w+|count|aggregate|groupBy|\$queryRaw(?:Unsafe)?)$/;

/** The reads that are let be, by the route and what it calls, and why. */
const LET_BE: Record<string, string> = {
  'routes/admin.ts POST /backups askAdminAgain': 'a backup is told of to an administrator alone, so to nobody where that cannot be asked; the message says to look in the list',
  'routes/auth.ts POST /login clientUser': 'whoever is signed in by then loses nothing by signing in again',
  'routes/auth.ts POST /mfa/verify-login clientUser': 'whoever is signed in by then loses nothing by signing in again',
  'routes/auth.ts POST /register clientUser': 'the account is made, and the message says to try signing in',
  'routes/auth.ts POST /register signIn': 'the account is made, and the message says to try signing in',
  'routes/characters.ts POST /:id/assign findUnique': 'the change before it takes the character out of its campaign, and is answered there',
  'routes/invitations.ts POST /:id/decline count': 'read where the change found nothing to change',
  'routes/setup.ts POST /init clientUser': 'the account is made, and the message says to try signing in',
  'routes/setup.ts POST /init signIn': 'the account is made, and the message says to try signing in',
};

type Func = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;
/** A function by the file it is in and its name there. */
type Named = string;
interface Known { reads: boolean; makes: boolean; readsBy: Set<Named>; makesBy: Set<Named> }
interface Route { route: string; handler: Func; names: ReadonlyMap<string, Named> }

function sourcesIn(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith('__') ? [] : sourcesIn(path);
    return entry.name.endsWith('.ts') && !/\.(test|d)\.ts$/.test(entry.name) ? [path] : [];
  });
}

const isFunc = (node: ts.Node | undefined): node is Func =>
  node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node));

/** What a call or a tagged template names, and what it is asked of: `findMany` of `prisma.map`. */
function named(node: ts.Node): { name: string; of: string } | null {
  const called = ts.isCallExpression(node) ? node.expression : ts.isTaggedTemplateExpression(node) ? node.tag : null;
  if (!called) return null;
  return ts.isPropertyAccessExpression(called) ? { name: called.name.text, of: called.expression.getText() } : { name: called.getText(), of: '' };
}

/** Whether what `node` fails with goes no further than `within`, or is what became of a failure: it is in a try of its own or in a catch, or has one. */
function isCaught(node: ts.Node, within?: ts.Node): boolean {
  for (let at = node; at.parent; at = at.parent) {
    const { parent } = at;
    if (ts.isCatchClause(parent)) return true;
    if (parent === within) return false;
    if (ts.isTryStatement(parent) && parent.tryBlock === at && parent.catchClause) return true;
    if (ts.isPropertyAccessExpression(parent) && parent.name.text === 'catch' && parent.expression === at) return true;
  }
  return false;
}

/** The calls `func` makes itself, in the order they are made: none of a function in it that it hands on. */
function callsOf(func: Func): ts.Node[] {
  const calls: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    if (isFunc(node) && node !== func) return;
    ts.forEachChild(node, visit);
    if (named(node)) calls.push(node);
  };
  visit(func);
  return calls;
}

/** Of a handler: its body's own try, whose catch is the route's answer to a failure. */
const answeredBy = ({ body }: Func): ts.Node | undefined => (body && ts.isBlock(body) ? body.statements.filter(ts.isTryStatement).at(-1) : undefined);

const isRead = (node: ts.Node): boolean => { const { name, of } = named(node)!; return /^(?:prisma|db)\b/.test(of) && READS.test(name); };
const isMade = (node: ts.Node): boolean => { const { name, of } = named(node)!; return MAKES.has(name) || (/^prisma\b/.test(of) && WRITES.test(name)); };

const known = new Map<Named, Known>();
const routes: Route[] = [];

for (const file of sourcesIn(SRC)) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const names = new Map<string, Named>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !statement.moduleSpecifier.text.startsWith('.')) continue;
    const from = resolve(dirname(file), statement.moduleSpecifier.text);
    const imported = [`${from}.ts`, join(from, 'index.ts')].find((path) => existsSync(path));
    const bindings = statement.importClause?.namedBindings;
    if (imported && bindings && ts.isNamedImports(bindings)) for (const { name, propertyName } of bindings.elements) names.set(name.text, `${imported} ${(propertyName ?? name).text}`);
  }
  const own = new Map<string, Func>();
  const handlers: Array<{ route: string; handler: ts.Node | undefined }> = [];
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name) own.set(node.name.text, node);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && isFunc(node.initializer)) own.set(node.name.text, node.initializer);
    const call = named(node);
    if (call && ts.isCallExpression(node) && CHANGING.has(call.name) && /router$/i.test(call.of) && ts.isStringLiteral(node.arguments[0])) {
      let handler: ts.Node | undefined = node.arguments.at(-1);
      // Handed on by what has it wait its turn, or judges it again.
      while (handler && ts.isCallExpression(handler)) handler = handler.arguments.find((argument) => isFunc(argument) || ts.isCallExpression(argument));
      handlers.push({ route: `${relative(SRC, file)} ${call.name.toUpperCase()} ${node.arguments[0].text}`, handler });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  for (const name of own.keys()) names.set(name, `${file} ${name}`);
  for (const [name, func] of own) {
    const calls = callsOf(func);
    const calledIn = (some: ts.Node[]): Set<Named> => new Set(some.flatMap((node) => { const { name: called, of } = named(node)!; const is = of === '' ? names.get(called) : undefined; return is ? [is] : []; }));
    // What it catches itself fails nobody who calls it.
    const failing = calls.filter((node) => !isCaught(node));
    known.set(`${file} ${name}`, { reads: failing.some(isRead), makes: calls.some(isMade), readsBy: calledIn(failing), makesBy: calledIn(calls) });
  }
  for (const { route, handler } of handlers) {
    const is = handler && ts.isIdentifier(handler) ? own.get(handler.text) : handler;
    if (isFunc(is)) routes.push({ route, handler: is, names });
  }
}

/** Whether the function does so, or one that it calls. */
function does(what: 'reads' | 'makes', name: Named | undefined, seen = new Set<Named>()): boolean {
  const one = name === undefined ? undefined : known.get(name);
  if (!one || name === undefined || seen.has(name)) return false;
  seen.add(name);
  return one[what] || [...one[`${what}By`]].some((call) => does(what, call, seen));
}

function readsAfterItsChange({ handler, names }: Route): string[] {
  const calls = callsOf(handler);
  const called = (node: ts.Node): Named | undefined => { const { name, of } = named(node)!; return of === '' ? names.get(name) : undefined; };
  const makes = (node: ts.Node): boolean => isMade(node) || does('makes', called(node));
  const made = calls.findIndex(makes);
  if (made === -1) return [];
  const within = answeredBy(handler);
  return calls.slice(made + 1)
    .filter((node) => !isCaught(node, within) && (isRead(node) || does('reads', called(node))))
    .map((node) => named(node)!.name);
}

it('fails no answer for what a route reads once its change is made', () => {
  const found = new Set(routes.flatMap((route) => readsAfterItsChange(route).map((read) => `${route.route} ${read}`)));
  expect(routes.length).toBeGreaterThan(100);
  expect([...found].sort()).toEqual(Object.keys(LET_BE).sort());
});

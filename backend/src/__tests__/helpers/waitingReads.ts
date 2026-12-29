/**
 * The routes that answer a GET after a wait, found in the source: those whose
 * handler, or anything it calls, waits for a turn or a place that others may
 * have for many seconds.
 *
 * Who may be answered is asked as a request comes, and may not be so any more
 * after such a wait. A route is found by what its handler calls, through the
 * functions of its own file and those it imports, so one that begins to wait
 * is found without anyone listing it (askedAfterTheWait.test.ts,
 * readsThatWaited.e2e.test.ts).
 *
 * The wait for a database connection is not among them: every read has it, for
 * a few seconds at most (config/sharedPool.ts), and asking again waits for one
 * too.
 */

import { readdirSync, readFileSync, existsSync } from 'fs';
import { join, relative, resolve, dirname } from 'path';
import ts from 'typescript';

const SRC = resolve(__dirname, '../..');

/** What a wait is called where it is asked of something: a place (utils/places.ts), a turn (utils/turnQueue.ts), room for long work (utils/longWork.ts). */
const WAITS = new Set(['wait', 'turnFor', 'inRoom']);
/** Where those are made. What a connection waits for is its own (see above). */
const NOT_FOLLOWED = new Set(['config/sharedPool.ts']);

function sourcesIn(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith('__') ? [] : sourcesIn(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts') ? [path] : [];
  });
}

/** A function, or a value made of some, by the file it is in and its name there. */
type Named = string;
interface Unit { waits: boolean; calls: Set<Named> }
interface Handled { method: string; path: string; unit: Unit }

const named = (file: string, name: string): Named => `${relative(SRC, file)} ${name}`;

/** What an import of `from` names, in a file of ours. */
function fileOf(from: string, importer: string): string | null {
  if (!from.startsWith('.')) return null;
  const path = resolve(dirname(importer), from);
  return [`${path}.ts`, join(path, 'index.ts')].find((candidate) => existsSync(candidate)) ?? null;
}

const METHODS = new Set(['get', 'post', 'put', 'patch', 'delete']);

function readFile(file: string, units: Map<Named, Unit>, routes: Map<string, Handled[]>, reExports: Map<Named, Named>): void {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  /** What each name at the top of the file is. */
  const names = new Map<string, Named>();
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const from = fileOf(statement.moduleSpecifier.text, file);
      const { importClause } = statement;
      if (!from || !importClause) continue;
      if (importClause.name) names.set(importClause.name.text, named(from, 'default'));
      const bindings = importClause.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const { name, propertyName } of bindings.elements) names.set(name.text, named(from, (propertyName ?? name).text));
    }
    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      const from = statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier) ? fileOf(statement.moduleSpecifier.text, file) : file;
      if (from) for (const { name, propertyName } of statement.exportClause.elements) if (from !== file) reExports.set(named(file, name.text), named(from, (propertyName ?? name).text));
    }
    if (ts.isFunctionDeclaration(statement) && statement.name) names.set(statement.name.text, named(file, statement.name.text));
    if (ts.isClassDeclaration(statement) && statement.name) names.set(statement.name.text, named(file, statement.name.text));
    if (ts.isVariableStatement(statement)) for (const { name } of statement.declarationList.declarations) if (ts.isIdentifier(name)) names.set(name.text, named(file, name.text));
  }
  /** What `node` waits for, and which of the names it uses: a function handed on is taken as called. */
  const unitOf = (node: ts.Node): Unit => {
    const unit: Unit = { waits: false, calls: new Set() };
    const visit = (child: ts.Node): void => {
      if (ts.isTypeNode(child)) return;
      if (ts.isCallExpression(child) && ts.isPropertyAccessExpression(child.expression) && WAITS.has(child.expression.name.text)) unit.waits = true;
      if (ts.isIdentifier(child)) {
        const isProperty = (ts.isPropertyAccessExpression(child.parent) && child.parent.name === child) || (ts.isPropertyAssignment(child.parent) && child.parent.name === child);
        const is = isProperty ? undefined : names.get(child.text);
        if (is) unit.calls.add(is);
      }
      ts.forEachChild(child, visit);
    };
    visit(node);
    return unit;
  };
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) units.set(named(file, statement.name.text), unitOf(statement));
    if (ts.isClassDeclaration(statement) && statement.name) units.set(named(file, statement.name.text), unitOf(statement));
    if (ts.isVariableStatement(statement)) for (const { name, initializer } of statement.declarationList.declarations) if (ts.isIdentifier(name) && initializer) units.set(named(file, name.text), unitOf(initializer));
  }
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && METHODS.has(node.expression.name.text)
      && /^(router|app)$/i.test(node.expression.expression.getText()) && node.arguments.length > 1 && ts.isStringLiteral(node.arguments[0])) {
      const unit: Unit = { waits: false, calls: new Set() };
      for (const handler of node.arguments.slice(1)) {
        const { waits, calls } = unitOf(handler);
        unit.waits ||= waits;
        for (const call of calls) unit.calls.add(call);
      }
      const key = relative(SRC, file);
      routes.set(key, [...(routes.get(key) ?? []), { method: node.expression.name.text.toUpperCase(), path: node.arguments[0].text, unit }]);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

export interface WaitingRead { file: string; path: string }
export interface FoundRoute extends WaitingRead { method: string }

/** Every route whose handler does what `does` says of a function, itself or in anything it calls. */
function routesThat(does: (unit: Unit, name?: Named) => boolean): FoundRoute[] {
  const [units, routes, reExports] = [new Map<Named, Unit>(), new Map<string, Handled[]>(), new Map<Named, Named>()];
  for (const file of sourcesIn(SRC)) if (!NOT_FOLLOWED.has(relative(SRC, file))) readFile(file, units, routes, reExports);
  const unitNamed = (name: Named): Unit | undefined => units.get(name) ?? (reExports.has(name) ? unitNamed(reExports.get(name)!) : undefined);
  const found = new Set([...units].filter(([name, unit]) => does(unit, name)).map(([, unit]) => unit));
  const reaches = (unit: Unit): boolean => found.has(unit) || [...unit.calls].some((name) => { const called = unitNamed(name); return called !== undefined && found.has(called); });
  // Until no more are found: functions may call each other in a ring.
  for (let count = -1; found.size !== count;) {
    count = found.size;
    for (const unit of units.values()) if (reaches(unit)) found.add(unit);
  }
  return [...routes].flatMap(([file, handled]) => handled.filter(({ unit }) => does(unit) || reaches(unit)).map(({ method, path }) => ({ method, file, path })));
}

/** Every GET route whose handler waits, by the file it is written in and its path there. */
export const waitingReads = (): WaitingRead[] => routesThat(({ waits }) => waits).filter(({ method }) => method === 'GET').map(({ file, path }) => ({ file, path }));

/** Every route whose handler calls one of `functions`, each named by its file and its name there. */
export const routesCalling = (functions: readonly Named[]): FoundRoute[] => routesThat((_unit, name) => name !== undefined && functions.includes(name));

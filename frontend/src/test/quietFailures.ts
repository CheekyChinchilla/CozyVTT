// Every request the pages and windows make, and what its failure tells the
// person (quietFailures.test.ts).

import ts from 'typescript';
import { SOURCES } from './caughtErrors';

const parse = (path: string, src: string): ts.SourceFile =>
  ts.createSourceFile(path, src, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

type Func = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration;
const isFunc = (node: ts.Node): node is Func =>
  ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node);

/** The names of the service methods that answer with a promise. */
function requestNames(): Set<string> {
  const names = new Set<string>();
  for (const [path, src] of Object.entries(SOURCES)) {
    if (!/^\/src\/services\/(?:api|\w+\.service)\.ts$/.test(path)) continue;
    const file = parse(path, src);
    const visit = (node: ts.Node): void => {
      const made = ts.isPropertyAssignment(node) && isFunc(node.initializer) ? node.initializer : isFunc(node) ? node : null;
      const name = (ts.isPropertyAssignment(node) || ts.isMethodDeclaration(node)) && ts.isIdentifier(node.name) ? node.name.text : null;
      if (made && name) {
        const answers = made.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) || made.type?.getText(file).startsWith('Promise<');
        if (answers) names.add(name);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return names;
}
export const REQUESTS = requestNames();

/** How a failure is told: a state or a function named for one, or an answer that carries it. */
const TELLS = new RegExp([
  '\\bset\\w*(?:Error|ErrorMsg|Errors|Fail|Failed|Failure|Refusal|Notice|Result|Message|NotRead|NotLoaded|PreparingEnded)\\(',
  '\\b(?:show(?:Toast|Error)|onError|refuse|refused|tellRefused|tellIfClosed)\\(',
  "\\bkind: '(?:refused|failed)'|\\bstate: 'failed'|\\b(?:failed|missed): |\\bmessage: |\\breturn failed\\b|\\b\\w+Failure = ",
].join('|'));

const withoutLogs = (text: string): string => text
  .replace(/\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm, ' ')
  .replace(/console\.\w+\((?:[^;]*?)\)+;?/g, ' ');

export interface Request {
  /** `file: function: method`, which names it in a list. */
  name: string;
  /** Whether every way it is made says so when it fails, or leaves that to whoever asked. */
  told: boolean;
}

/** Every request a source makes, and whether its failure is told. */
export function requestsOf(path: string, src: string): Request[] {
  const file = parse(path, src);
  const calls: ts.CallExpression[] = [];
  const named = new Map<string, Func>();
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) calls.push(node);
    if (ts.isFunctionDeclaration(node) && node.name) named.set(node.name.text, node);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      // const load = useCallback(async () => …, []) as well as the plain form.
      const made = ts.isCallExpression(node.initializer) ? node.initializer.arguments[0] : node.initializer;
      if (made && isFunc(made)) named.set(node.name.text, made);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  const nameOf = (func: ts.Node): string | null => [...named].find(([, made]) => made === func)?.[0] ?? null;

  const text = (handler: ts.Node): string =>
    withoutLogs((ts.isIdentifier(handler) ? named.get(handler.text) ?? handler : handler).getText(file));

  /** Whether the failure of what `node` waits for is told by every way up from it. */
  const told = (node: ts.Node, seen: ReadonlySet<ts.Node>): boolean => {
    for (let at = node; at.parent; at = at.parent) {
      const up = at.parent;
      let handler: ts.Node | undefined;
      if (ts.isPropertyAccessExpression(up) && up.expression === at && ts.isCallExpression(up.parent)) {
        if (up.name.text === 'catch') handler = up.parent.arguments[0];
        if (up.name.text === 'then') handler = up.parent.arguments[1];
      }
      if (ts.isTryStatement(up) && up.tryBlock === at) handler = up.catchClause?.block;
      if (handler) {
        const said = text(handler);
        if (TELLS.test(said)) return true;
        // Thrown on, it is told further up or not at all.
        if (!/\bthrow\b/.test(said)) return false;
      }
      // Settled, not thrown: whether each was refused is read off the answers.
      if (ts.isCallExpression(up) && up.expression.getText(file) === 'Promise.allSettled') {
        let around: ts.Node = up;
        while (!isFunc(around) && around.parent) around = around.parent;
        const said = text(around);
        return said.includes("status === 'rejected'") && TELLS.test(said);
      }
      if (isFunc(up)) {
        if (ts.isCallExpression(up.parent)) {
          const given = up.parent.expression.getText(file);
          if (/^use(?:Layout)?Effect$/.test(given)) return false;
          // What a .then or a .map is given fails with the chain it is in.
          if (/\.(?:then|map|finally)$/.test(given)) continue;
        }
        const name = nameOf(up);
        if (seen.has(up)) return true;
        const asked = name ? calls.filter((call) => ts.isIdentifier(call.expression) && call.expression.text === name) : [];
        // Called nowhere here: handed on, and told by whoever it is given to.
        return asked.every((call) => told(call, new Set([...seen, up])));
      }
    }
    return true;
  };

  /** The function a request is made in, by name. */
  const within = (node: ts.Node): string => {
    for (let at = node.parent; at; at = at.parent) {
      const name = isFunc(at) ? nameOf(at) : null;
      if (name) return name;
    }
    return '';
  };

  return calls
    .filter((call) => ts.isPropertyAccessExpression(call.expression)
      && /^(?:api|\w+Service)$/.test(call.expression.expression.getText(file))
      && REQUESTS.has(call.expression.name.text))
    .map((call) => ({
      name: `${path.replace('/src/', '')}: ${within(call)}: ${(call.expression as ts.PropertyAccessExpression).name.text}`,
      told: told(call, new Set()),
    }));
}

/** Every query a page or a window reads, by `file: hook`, and whether its failure is read there. */
export function queriesOf(path: string, src: string): Request[] {
  const file = parse(path, src);
  const found: Request[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      // useQuery(…), or a hook of hooks/queries, read whole or by its .data.
      const made = node.initializer.getText(file).match(/^(use(?!Media)\w*Query)\(/)?.[1];
      if (made) {
        const told = ts.isIdentifier(node.name)
          ? new RegExp(`\\b${node.name.text}\\.(?:isError|error)\\b`).test(src)
          : /\b(?:isError|error)\b/.test(node.name.getText(file));
        found.push({ name: `${path.replace('/src/', '')}: ${made}`, told });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

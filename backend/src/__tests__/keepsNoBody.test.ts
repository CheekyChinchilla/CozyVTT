/**
 * What came with a request, or with an event of the live table, is let go of
 * before its change may wait (utils/keptMeanwhile.ts).
 *
 * A change waits for a row someone has with everything its function names, and
 * a body of a megabyte can take twenty in memory under a name nothing reads. So
 * what a request or an event brought is read as its schema makes it, and what
 * came is not named in a function made for later, nor after something that is
 * given such a function has been waited for, nor in a loop that waits. Any of
 * those keeps it, or finds that the request has let go of it.
 *
 * What came is `req.body` in a route, what `statBlockRequest(...)` makes of it,
 * a sheet a schema leaves as it is (LEFT_AS_SENT), and the first parameter of
 * the callback of a `socket.on`, with every name that is given one of these or
 * a part of it. What a function answers for it, as a schema does, is something
 * else, and so is a part the function asks the type of (`typeof mapId !==
 * 'string'`). A function that waits keeps all it has a name for, and only the
 * body and the message are emptied, so a name for a part of one is kept too.
 */

import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import ts from 'typescript';

const SRC = join(__dirname, '..');
const filesIn = (folder: string): string[] => readdirSync(join(SRC, folder)).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts')).map((name) => `${folder}/${name}`);
const ROUTES = filesIn('routes');
const HANDLERS = [...filesIn('websocket/handlers'), ...filesIn('websocket')];

/** What a body's schema leaves as it was sent, for the game system's own to read: `parsed.data.data` (validators/characters.ts, validators/characterTemplates.ts). */
const LEFT_AS_SENT = 'data';

const isFunction = (node: ts.Node): node is ts.FunctionLikeDeclaration =>
  ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node);
const functionAround = (node: ts.Node): ts.Node => (isFunction(node.parent) || ts.isSourceFile(node.parent) ? node.parent : functionAround(node.parent));
/** The body of the request a function around it was given. */
const isBody = (node: ts.Node): boolean => ts.isPropertyAccessExpression(node) && node.name.text === 'body' && node.expression.getText() === 'req';
const isCallOf = (node: ts.Node, ...names: string[]): boolean => ts.isCallExpression(node) && names.includes(node.expression.getText());

/** Whether a function is given a request, and the function around `node` that is. */
const takesRequest = (node: ts.Node): boolean => isFunction(node) && node.parameters.some((parameter) => parameter.name.getText() === 'req');
const requestOf = (node: ts.Node): ts.Node => (takesRequest(node.parent) || ts.isSourceFile(node.parent) ? node.parent : requestOf(node.parent));

/** The names a declaration gives, with what each takes of the value. */
function namesOf(name: ts.BindingName): { name: string; of: string }[] {
  if (ts.isIdentifier(name)) return [{ name: name.text, of: '' }];
  return name.elements.flatMap((element) => (ts.isOmittedExpression(element) ? [] : namesOf(element.name).map((given) => ({ ...given, of: (element.propertyName ?? element.name).getText() }))));
}

/** Whether an expression is what came, or a part of it: one of `raw`, by whatever path, cast or copy. */
function isWhatCame(node: ts.Expression, raw: ReadonlySet<string>): boolean {
  if (ts.isIdentifier(node)) return raw.has(node.text);
  if (isBody(node) || /^parsed\.data\.data$/.test(node.getText())) return true;
  if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) return isWhatCame(node.expression, raw);
  if (ts.isPropertyAccessExpression(node)) return isWhatCame(node.expression, raw);
  if (ts.isElementAccessExpression(node)) return isWhatCame(node.expression, raw);
  if (ts.isObjectLiteralExpression(node)) return node.properties.some((property) => (ts.isSpreadAssignment(property) && isWhatCame(property.expression, raw))
    || (ts.isPropertyAssignment(property) && isWhatCame(property.initializer, raw)) || (ts.isShorthandPropertyAssignment(property) && raw.has(property.name.text)));
  if (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind)) return isWhatCame(node.left, raw) || isWhatCame(node.right, raw);
  // Taken only where it is a word, a number or a yes.
  if (ts.isConditionalExpression(node) && ['string', 'number', 'boolean'].some((type) => node.condition.getText().replaceAll('?.', '.').includes(`typeof ${node.whenTrue.getText()} === '${type}'`))) return isWhatCame(node.whenFalse, raw);
  if (ts.isConditionalExpression(node)) return isWhatCame(node.whenTrue, raw) || isWhatCame(node.whenFalse, raw);
  return isCallOf(node, 'statBlockRequest');
}

/** Whether a function refuses any `name` but a word, a number or a yes, or one of a few words: that keeps nothing else. */
const asksTypeOf = (owner: ts.Node, name: string): boolean => new RegExp(
  `typeof ${name} !== '(string|number|boolean)'|dimensionProblem\\([^;]*, ${name}\\)|= parse(DisplayName|AvatarUrl)\\(${name}\\b|!VALID_\\w+\\.includes\\(${name}\\)|${name} !== '\\w+' && ${name} !== '\\w+'`,
).test(owner.getText());

/** Whether `node` waits for something it gives a function to, or for a function of `owner`'s own that does, functions left for later aside. */
function waitsWithAFunction(node: ts.Node, owner: ts.Node): boolean {
  if (ts.isAwaitExpression(node)) {
    let gives = false;
    const look = (child: ts.Node): void => {
      if (isFunction(child) || (ts.isIdentifier(child) && isItsFunction(owner, child.text))) gives = true;
      else ts.forEachChild(child, look);
    };
    look(node.expression);
    if (gives) return true;
  }
  return ts.forEachChild(node, (child) => !isFunction(child) && waitsWithAFunction(child, owner)) ?? false;
}

/** Whether `owner` has a function of its own by that name. */
function isItsFunction(owner: ts.Node, name: string): boolean {
  const has = (node: ts.Node): boolean => (ts.isVariableDeclaration(node) && node.name.getText() === name && node.initializer !== undefined && isFunction(node.initializer))
    || (!isFunction(node) && (ts.forEachChild(node, has) ?? false));
  return ts.forEachChild(owner, has) ?? false;
}

/** Where a function that is given what came, or takes it, still names it as it waits. */
function keptIn(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const line = (node: ts.Node): string => `${file} line ${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${node.parent.getText().split('\n')[0].slice(0, 100)}`;

  /** Whether a function between `node` and `owner` has something of its own by that name. */
  const isItsOwn = (node: ts.Identifier, owner: ts.Node): boolean => {
    for (let around = functionAround(node); around !== owner && !ts.isSourceFile(around); around = functionAround(around)) {
      const gives = (child: ts.Node): boolean => (ts.isVariableDeclaration(child) && namesOf(child.name).some(({ name }) => name === node.text))
        || (!isFunction(child) && (ts.forEachChild(child, gives) ?? false));
      if (ts.forEachChild(around, gives)) return true;
    }
    return false;
  };

  /** Looks through the function that has what came by the names of `raw`. */
  const lookIn = (owner: ts.FunctionLikeDeclaration, raw: Set<string>): void => {
    let firstWait = Infinity;
    /** Names for a part of what came, which its being emptied does not reach. */
    const parts: ts.VariableDeclaration[] = [];
    const isRoot = (node: ts.Expression): boolean => isBody(node) || (ts.isIdentifier(node) && raw.has(node.text));
    const declared = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node) && node.initializer) {
        const [before, whole] = [raw.size, ts.isIdentifier(node.name) && isRoot(node.initializer)];
        if (node.initializer.getText() === 'parsed.data') for (const { name, of } of namesOf(node.name)) if (of === LEFT_AS_SENT) raw.add(name);
        if (isWhatCame(node.initializer, raw)) {
          for (const { name } of namesOf(node.name)) if (!asksTypeOf(owner, name)) raw.add(name);
        }
        if (raw.size > before && !whole) parts.push(node);
      }
      if (!isFunction(node)) ts.forEachChild(node, declared);
    };
    const waits = (node: ts.Node): void => {
      if (ts.isAwaitExpression(node) && waitsWithAFunction(node, owner)) firstWait = Math.min(firstWait, node.getEnd());
      if (!isFunction(node)) ts.forEachChild(node, waits);
    };
    if (!owner.body) return;
    ts.forEachChild(owner.body, declared);
    ts.forEachChild(owner.body, waits);
    // A function that waits keeps whatever it has a name for, read again or not.
    for (const part of parts) if (part.getStart() < firstWait && firstWait < Infinity) found.push(line(part));
    const comesRound = (node: ts.Node): boolean => {
      for (let [child, parent] = [node, node.parent]; parent !== owner; [child, parent] = [parent, parent.parent]) {
        const once = (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) && child !== parent.statement;
        if (ts.isIterationStatement(parent, false) && !once && waitsWithAFunction(parent, owner)) return true;
      }
      return false;
    };
    const uses = (node: ts.Node): void => {
      if (isBody(node) && takesRequest(owner) && (requestOf(node) === owner) && (functionAround(node) !== owner || node.getStart() > firstWait || comesRound(node))) found.push(line(node));
      const isName = ts.isIdentifier(node) && raw.has(node.text)
        && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) && !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)
        && !(ts.isBindingElement(node.parent) || ts.isVariableDeclaration(node.parent) && node.parent.name === node) && !ts.isParameter(node.parent);
      if (isName && !isItsOwn(node, owner) && (functionAround(node) !== owner || node.getStart() > firstWait || comesRound(node))) found.push(line(node));
      ts.forEachChild(node, uses);
    };
    uses(owner.body);
  };

  const visit = (node: ts.Node): void => {
    if (isFunction(node)) {
      const parent = node.parent;
      const event = ts.isCallExpression(parent) && ts.isPropertyAccessExpression(parent.expression) && parent.expression.name.text === 'on'
        && parent.arguments[1] === node && /^(socket|conn)$/.test(parent.expression.expression.getText());
      const given = event && node.parameters[0] ? namesOf(node.parameters[0].name).map(({ name }) => name) : [];
      lookIn(node, new Set(given));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...new Set(found)];
}

const inHandler = (body: string): boolean => keptIn('x.ts', `socket.on('x', async (data) => { ${body} });`).length > 0;
const inRoute = (body: string): boolean => keptIn('x.ts', `router.put('/', async (req, res) => { ${body} });`).length > 0;

it('finds what came where a function for later names it, where it is read after one was waited for, and where the function that waits has a name for a part of it', () => {
  expect(inHandler('const parsed = Schema.safeParse(data); await change((tx) => tx.save(parsed.data));')).toBe(false);
  expect(inHandler('await change((tx) => tx.save(data));')).toBe(true);
  expect(inHandler('const parsed = Schema.safeParse(data); await change((tx) => tx.save(parsed.data)); answer(opIdOf(data));')).toBe(true);
  expect(inHandler('const opId = opIdOf(data); await change((tx) => tx.save()); answer(opId);')).toBe(false);
  expect(inHandler('for (;;) { const id = idOf(data); if (await change((tx) => tx.save(id))) return; }')).toBe(true);
  expect(inHandler('const { id } = data ?? {}; await change((tx) => tx.save(id));')).toBe(true);
  expect(inHandler("const { id } = data ?? {}; if (typeof id !== 'string') return; await change((tx) => tx.save(id));")).toBe(false);
  expect(inHandler("const asked = { id: typeof data.id === 'string' ? data.id : '' }; await change((tx) => tx.save(asked.id));")).toBe(false);
  expect(inHandler('const asked = { id: data.id }; await change((tx) => tx.save(asked.id));')).toBe(true);
  expect(inHandler('const wall = data.wall; const { x } = wall; await change((tx) => tx.save(x));')).toBe(true);
  expect(inHandler("const { x } = data; if (typeof x !== 'number') return; await change((tx) => { const { x } = next; return tx.save(x); });")).toBe(false);
  expect(inHandler('const { walls } = data; const parsed = Walls.safeParse(walls); await change((tx) => tx.save(parsed.data));')).toBe(true);
  expect(inHandler('const parsed = Walls.safeParse(data.walls); await change((tx) => tx.save(parsed.data));')).toBe(false);
  expect(inHandler('const { walls } = data; const parsed = Walls.safeParse(walls); const save = () => change((tx) => tx.save(parsed.data)); await save();')).toBe(true);
  expect(inHandler('await prisma.map.findUnique({ where: { id } }); const parsed = Schema.safeParse(data); await change((tx) => tx.save(parsed.data));')).toBe(false);
});

it('finds a body a route keeps, or reads once its request has let go of it', () => {
  expect(inRoute('const parsed = Schema.safeParse(req.body); await change((tx) => tx.save(parsed.data));')).toBe(false);
  expect(inRoute('await change((tx) => tx.save(req.body.name));')).toBe(true);
  expect(inRoute('const updates = req.body; await change((tx) => tx.save(updates.name));')).toBe(true);
  expect(inRoute('await change((tx) => tx.save(id)); const parsed = Schema.safeParse(req.body);')).toBe(true);
  expect(inRoute('const { name } = req.body; await change((tx) => tx.save(name));')).toBe(true);
  expect(inRoute('const { name } = req.body; const checked = Name.parse(name); await change((tx) => tx.save(checked));')).toBe(true);
  expect(inRoute('const checked = Name.parse(req.body.name); await change((tx) => tx.save(checked));')).toBe(false);
  expect(inRoute('const updates = req.body; const checked = Name.parse(updates.name); await change((tx) => tx.save(checked));')).toBe(false);
  expect(inRoute('const { name, data } = parsed.data; await change((tx) => tx.save(name, data !== undefined));')).toBe(true);
  expect(inRoute('const { name } = parsed.data; const sheet = sheetOf(takeSheet(parsed.data)); await change((tx) => tx.save(name, sheet));')).toBe(false);
  expect(inRoute('const sent = statBlockRequest(req.body, system); await change((tx) => tx.save(sent.stored(block)));')).toBe(true);
  expect(inRoute('const asked = statBlockWrite(req.body, on, check); const { stored, drawn } = asked.write; await change((tx) => tx.save(stored(block), drawn));')).toBe(false);
  expect(inRoute('const sent = statBlockRequest(req.body, system); const block = (sent.body as Sent).statBlock; await change((tx) => tx.save(block));')).toBe(true);
});

it('has routes and handlers to read', () => {
  expect(ROUTES.length).toBeGreaterThan(15);
  expect(HANDLERS.length).toBeGreaterThan(20);
});

it('has every form counted once it is read, as a body is that came as JSON', () => {
  const after = ROUTES.flatMap((file) => [...readFileSync(join(SRC, file), 'utf8').matchAll(/^(?!import).*\brefuseNulCharacters\b[,\s]*(\w*)/gm)].map(([, next]) => next));
  expect(after.length).toBeGreaterThan(4);
  expect(new Set(after)).toEqual(new Set(['bodyKeptUntilAChange']));
});

it.each(ROUTES)('%s keeps no body', (file) => {
  expect(keptIn(file, readFileSync(join(SRC, file), 'utf8'))).toEqual([]);
});

it.each(HANDLERS)('%s keeps nothing an event came with', (file) => {
  expect(keptIn(file, readFileSync(join(SRC, file), 'utf8'))).toEqual([]);
});

/**
 * What each component of the app is put on, wherever it is used.
 *
 * test/nestedColours.ts goes down one file, so a component that names no solid
 * fill of its own is measured there as if it stood on the page. This finds
 * every place a component is used, with the fills around it there and in turn
 * around the component that uses it, up to the first solid one or the page.
 */

import ts from 'typescript';
import { drawnColours, type DrawnColour } from './nestedColours';

/** Stands for a line break until every mark is placed, as a break would move the lines of the file. */
const BREAK = '\uE000';

/** A colour no component draws in, which stands for the one that the words take from where the component is. */
const TAKEN = 'stone-50';

/** Where a component is used, as far as its own file says. */
interface Use {
  component: string;
  /** The component it is used in. */
  by: string;
  file: string;
  line: number;
  fills: string[];
  /** The colour of the words around it, null where they take theirs from further up. */
  colour: string | null;
}

/** What a component stands on: the fills under it, from the page or the first solid one up, and the words' colour there. */
export interface Ground {
  fills: string[];
  colour: string | null;
  /** The places on the way, the nearest first. */
  path: string[];
}

export interface PlacedComponents {
  uses: Use[];
  /** The words and icons each component draws itself, by its name; a colour of null is taken from where it stands. */
  drawn: ReadonlyMap<string, (Omit<DrawnColour, 'colour'> & { colour: string | null; file: string })[]>;
  /** Every ground a component is put on. */
  groundsOf: (component: string) => Ground[];
}

/** Whether nothing under a fill shows through it. */
export const isSolid = (fill: string | undefined) => fill !== undefined && !fill.includes('/') && fill !== 'glass';

type Made = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;

/** The function a declaration makes, through `memo` and `forwardRef`. */
function madeBy(node: ts.Expression | undefined): Made | null {
  if (!node) return null;
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return node;
  return ts.isCallExpression(node) && /(?:^|\.)(?:memo|forwardRef)$/.test(node.expression.getText()) ? madeBy(node.arguments[0]) : null;
}

const isElement = (node: ts.Node): node is ts.JsxElement | ts.JsxSelfClosingElement | ts.JsxFragment =>
  ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node);

interface Added { at: number; text: string; order: number }

/** The source with texts put in; of those at one place, the lowest order first. */
function withText(source: string, added: Added[]): string {
  let written = '';
  let from = 0;
  for (const { at, text } of [...added].sort((a, b) => a.at - b.at || a.order - b.order)) {
    written += source.slice(from, at) + text;
    from = at;
  }
  return written + source.slice(from);
}

/** Reads every file, by its path from `/src/`. */
export function placedComponents(sources: Record<string, string>): PlacedComponents {
  const known = (path: string) => [path, `${path}.tsx`, `${path}/index.ts`].find((one) => one in sources);
  const files = Object.entries(sources).map(([path, source]) => {
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const made = new Map<string, Made>();
    let byDefault: string | null = null;
    for (const statement of file.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name) {
        made.set(statement.name.text, statement);
        if (statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.DefaultKeyword)) byDefault = statement.name.text;
      }
      if (ts.isVariableStatement(statement)) {
        for (const { name, initializer } of statement.declarationList.declarations) {
          const one = madeBy(initializer);
          if (one && ts.isIdentifier(name)) made.set(name.text, one);
        }
      }
      if (ts.isExportAssignment(statement)) byDefault = (ts.isCallExpression(statement.expression) ? statement.expression.arguments[0] : statement.expression).getText();
    }
    return { path, source, file, made, byDefault };
  });
  const byPath = new Map(files.map((one) => [one.path, one]));
  const idOf = (path: string, name: string) => `${path} ${name}`;
  const pathFrom = (path: string, from: string) =>
    known(from.startsWith('@/') ? `/src/${from.slice(2)}` : new URL(from, `file://${path.slice(0, path.lastIndexOf('/'))}/`).pathname);
  /** The component a file gives under a name, its own or one it passes on from another file. */
  const givenBy = (path: string | undefined, name: string): string | null => {
    const one = byPath.get(path ?? '');
    if (!one) return null;
    if (name === 'default') return one.byDefault && idOf(one.path, one.byDefault);
    if (one.made.has(name)) return idOf(one.path, name);
    for (const statement of one.file.statements) {
      if (!ts.isExportDeclaration(statement) || !statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier) || !statement.exportClause || !ts.isNamedExports(statement.exportClause)) continue;
      const passed = statement.exportClause.elements.find((element) => element.name.text === name);
      if (passed) return givenBy(pathFrom(one.path, statement.moduleSpecifier.text), (passed.propertyName ?? passed.name).text);
    }
    return null;
  };

  // What is drawn in a portal is over the page, wherever it is asked for.
  const portals = new Set(files.flatMap(({ path, made }) => [...made].filter(([, one]) => /\bcreatePortal\(/.test(one.getText())).map(([name]) => idOf(path, name))));

  // What is given to a component to hold stands on the fills round `{children}` in it.
  const holds = new Map<string, string[]>();
  for (const { path, source, file, made } of files) {
    for (const [name, one] of made) {
      const places: number[] = [];
      const find = (node: ts.Node): void => { if (ts.isJsxExpression(node) && node.expression?.getText() === 'children') places.push(node.getStart()); ts.forEachChild(node, find); };
      find(one);
      if (places.length === 0) continue;
      const at = places[0];
      const mark = '\n<Mark className="w-1 text-stone-50" />\n';
      const line = file.getLineAndCharacterOfPosition(at).line + 2;
      const found = drawnColours(`${source.slice(0, at)}${mark}${source.slice(at)}`).find((drawnOne) => drawnOne.what === 'icon' && drawnOne.line === line);
      const id = idOf(path, name);
      if (found) holds.set(id, portals.has(id) ? found.fills.map((fill, index) => (index === 0 ? fill.split('/')[0] : fill)) : found.fills);
    }
  }

  const uses: Use[] = [];
  const drawn = new Map<string, (Omit<DrawnColour, 'colour'> & { colour: string | null; file: string })[]>();
  for (const { path, source, file, made } of files) {
    /** The components of the app by the name this file calls them. */
    const called = new Map([...made.keys()].map((name) => [name, idOf(path, name)]));
    const call = (as: string, from: string, name: string) => { const one = givenBy(pathFrom(path, from), name); if (one) called.set(as, one); };
    for (const statement of file.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !/^(?:\.|@\/)/.test(statement.moduleSpecifier.text)) continue;
      const { name, namedBindings } = statement.importClause ?? {};
      if (name) call(name.text, statement.moduleSpecifier.text, 'default');
      if (namedBindings && ts.isNamedImports(namedBindings)) for (const one of namedBindings.elements) call(one.name.text, statement.moduleSpecifier.text, (one.propertyName ?? one.name).text);
    }
    for (const [, name, from] of source.matchAll(/const (\w+) = lazy\w*\(\(\) => import\('([^']+)'\)/g)) call(name, from, 'default');

    /** Puts the fills of the component that holds them round what it is given: between its tags, or as a footer or a heading. */
    const held = (node: ts.JsxElement | ts.JsxSelfClosingElement, component: string, into: Added[]): void => {
      const fills = holds.get(component) ?? [];
      if (fills.length === 0) return;
      // Over the page, the words take the page's own colour.
      const own = portals.has(component) ? ' text-ink' : '';
      const [before, after] = [fills.map((fill) => `<div className="bg-${fill}${own}">`).join(''), fills.map(() => '</div>').join('')];
      const round = (start: number, end: number) => { into.push({ at: start, order: 0.5, text: before }, { at: end, order: 0.5, text: after }); };
      if (ts.isJsxElement(node)) {
        into.push({ at: node.openingElement.getEnd(), order: -1, text: before }, { at: node.closingElement.getStart(), order: 3, text: after });
      }
      const given = (one: ts.Node): void => { if (isElement(one)) round(one.getStart(), one.getEnd()); else ts.forEachChild(one, given); };
      for (const attribute of (ts.isJsxElement(node) ? node.openingElement : node).attributes.properties) given(attribute);
    };

    // Two marks before each use, one in a colour of its own and one in the colour
    // of the words around it, each on a line of its own that says which use it is;
    // and a colour round all that a component draws, for words that name none.
    const written: Added[] = [];
    const used: { component: string; by: string; line: number }[] = [];
    const lineOf = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    const mark = (node: ts.Node, by: string | null): void => {
      let inside = by;
      for (const [name, one] of made) if (one === node) inside = idOf(path, name);
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const component = called.get((ts.isJsxElement(node) ? node.openingElement : node).tagName.getText());
        if (component && inside) {
          used.push({ component, by: inside, line: lineOf(node) });
          written.push({ at: node.getStart(), order: 1, text: `<>${BREAK}<Mark className="w-1 text-${TAKEN}" />${BREAK}<Mark className="w-1" />${BREAK}` });
          written.push({ at: node.getEnd(), order: 0, text: '</>' });
          held(node, component, written);
        }
      }
      ts.forEachChild(node, (child) => mark(child, inside));
    };
    mark(file, null);
    const lines = withText(source, written).split(BREAK).join('\n').split('\n');
    const marks = lines.flatMap((line, index) => (line.startsWith('<Mark ') ? [index + 1] : []));
    const found = new Map<number, DrawnColour[]>();
    for (const one of drawnColours(lines.join('\n'))) if (one.what === 'icon') found.set(one.line, [...(found.get(one.line) ?? []), one]);
    // The uses are met from the outside in, as their marks are written.
    used.forEach(({ component, by, line }, index) => {
      const [own, around] = [found.get(marks[2 * index]) ?? [], found.get(marks[2 * index + 1]) ?? []];
      for (const { fills } of own) {
        const colours = around.filter((one) => one.fills.join() === fills.join()).map(({ colour }) => colour);
        for (const colour of colours.length > 0 ? colours : [null]) uses.push({ component, by, file: path, line, fills, colour });
      }
    });

    for (const [name, one] of made) {
      const [start, end] = [one.getStart(), one.getEnd()].map((place) => file.getLineAndCharacterOfPosition(place).line + 1);
      // All that it draws stands in one box in the colour that is taken.
      const outer: ts.Node[] = [];
      const boxes: Added[] = [];
      const find = (node: ts.Node, isIn: boolean): void => {
        if (isElement(node) && !isIn) {
          outer.push(node);
          boxes.push({ at: node.getStart(), order: 1, text: `<div className="text-${TAKEN}">` }, { at: node.getEnd(), order: 0, text: '</div>' });
        }
        const component = ts.isJsxElement(node) ? called.get(node.openingElement.tagName.getText()) : undefined;
        if (component && ts.isJsxElement(node)) held(node, component, boxes);
        ts.forEachChild(node, (child) => find(child, isIn || isElement(node)));
      };
      find(one, false);
      const boxed = withText(source, boxes);
      if (outer.length === 0) continue;
      drawn.set(idOf(path, name), drawnColours(boxed).filter(({ line }) => line >= start && line <= end)
        .map(({ colour, ...rest }) => ({ ...rest, colour: colour === TAKEN ? null : colour, file: path })));
    }
  }

  const usesOf = new Map<string, Use[]>();
  for (const use of uses) usesOf.set(use.component, [...(usesOf.get(use.component) ?? []), use]);
  const grounds = new Map<string, Ground[]>();
  const groundsOf = (component: string, on: ReadonlySet<string> = new Set()): Ground[] => {
    const ready = grounds.get(component);
    if (ready) return ready;
    if (on.has(component)) return [];
    const under = new Set([...on, component]);
    const all = new Map<string, Ground>();
    const add = (ground: Ground) => { const key = `${ground.fills.join(' ')} ${ground.colour}`; if (!all.has(key)) all.set(key, ground); };
    for (const { by, file, line, fills, colour } of portals.has(component) ? [] : usesOf.get(component) ?? []) {
      const place = `${file.replace('/src/', '')}:${line}`;
      if (isSolid(fills[0]) && colour) add({ fills, colour, path: [place] });
      else for (const below of groundsOf(by, under)) add({ fills: isSolid(fills[0]) ? fills : [...below.fills, ...fills], colour: colour ?? below.colour, path: [place, ...below.path] });
    }
    // Used by nothing that is written as an element: a page, on the page itself.
    if (all.size === 0) add({ fills: [], colour: null, path: [] });
    if (on.size === 0) grounds.set(component, [...all.values()]);
    return [...all.values()];
  };
  return { uses, drawn, groundsOf: (component) => groundsOf(component) };
}

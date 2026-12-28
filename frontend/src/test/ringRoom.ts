/**
 * Whether the ring round what has the keyboard has room, across the files of
 * the app.
 *
 * A box that scrolls or clips cuts off what is drawn past its edge, and a
 * control's ring is drawn past the control's. Inside one file nestedColours.ts
 * finds the box; but a row is one component and the box around it another, or
 * a panel is given its tools as `tools={...}` and puts them in a box of its
 * own. This goes from each control out through the components that use its
 * own, to the first box that leaves room for a ring or cuts it off.
 */

import ts from 'typescript';
import { CONTROLS, RING_OF_ITS_OWN, attributeOf, parsed, walk, type Place } from './nestedColours';

/** The row of resizable panels, whose package cuts off what is past its edge and has a divider the keyboard goes to. */
const PANELS = 'react-resizable-panels#Group';

/** A control, a component where it is used, or the spot where a component puts what it is given. */
interface Spot {
  file: string;
  line: number;
  name: string;
  /** The component it is written in, null outside any. */
  within: string | null;
  place: Place;
  /** Whether the app's ring is drawn inside what is here. */
  inside: boolean;
}

interface Control extends Spot { drawsItsOwn: boolean }

interface Read {
  controls: Control[];
  uses: Spot[];
  /** Where `{children}` and the like stand, by component and name. */
  spots: Spot[];
  /** Another name of a component: `const Card = memo(CardInner)`, or `default`. */
  names: Map<string, string>;
  /** What the file takes from others: the name here, the name there, and from where. */
  taken: Map<string, { name: string; from: string }>;
}

/** `memo(Card)`, `forwardRef(function Card() {})` or `Card` itself: the component's own name. */
function wrapped(node: ts.Expression): string | null {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isCallExpression(node) && /(?:^|\.)(?:memo|forwardRef)$/.test(node.expression.getText())) return node.arguments[0] ? wrapped(node.arguments[0]) : null;
  if (ts.isFunctionExpression(node)) return node.name?.text ?? null;
  return null;
}

/** The component an element is written in. */
function componentAround(node: ts.Node): string | null {
  for (let at: ts.Node | undefined = node.parent; at; at = at.parent) {
    if (ts.isFunctionDeclaration(at) && at.name && /^[A-Z]/.test(at.name.text)) return at.name.text;
    if (ts.isVariableDeclaration(at) && ts.isIdentifier(at.name) && /^[A-Z]/.test(at.name.text) && at.initializer && !ts.isJsxElement(at.initializer)) return at.name.text;
  }
  return null;
}

function read(file: string, source: string, shared: string): Read {
  const found: Read = { controls: [], uses: [], spots: [], names: new Map(), taken: new Map() };
  walk(source, ({ tag, name, names, around, line }) => {
    const spot: Spot = { file, line, name, within: componentAround(tag), place: around.place, inside: around.focus.inside || names.includes('focus-inside') };
    const stop = attributeOf(tag, 'tabIndex');
    const kind = attributeOf(tag, 'type');
    const isStop = CONTROLS.test(name) || name === 'Separator' || (/^[a-z]/.test(name) && stop !== undefined && stop.getText() !== '-1');
    const isSeen = !(kind && ts.isStringLiteralLike(kind) && kind.text === 'hidden') && !names.some((one) => one === 'sr-only' || one === 'hidden');
    const isTick = kind !== undefined && ts.isStringLiteralLike(kind) && /^(?:checkbox|radio|range)$/.test(kind.text);
    const drawsItsOwn = names.some((one) => RING_OF_ITS_OWN.test(one));
    if (isStop && isSeen) {
      const staysIn = drawsItsOwn ? names.includes('focus-visible:ring-inset') : spot.inside && !isTick;
      // One that reaches 1 px into the room under it, as an open tab does over the line of its row, needs that much more.
      const reaches = names.includes('-mb-px') && around.place.kind === 'room' && around.place.below < 5;
      if (!staysIn) found.controls.push({ ...spot, ...(reaches ? { place: { kind: 'cut', by: 'its margin' } } : {}), drawsItsOwn: drawsItsOwn || isTick });
    }
    if (/^[A-Z]/.test(name)) found.uses.push(spot);
  }, shared, ({ name, around, node, line }) => {
    found.spots.push({ file, line, name, within: componentAround(node), place: around.place, inside: around.focus.inside });
  });
  const learn = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const from = node.moduleSpecifier.text;
      if (node.importClause?.name) found.taken.set(node.importClause.name.text, { name: 'default', from });
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const one of bindings.elements) found.taken.set(one.name.text, { name: (one.propertyName ?? one.name).text, from });
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const own = wrapped(node.initializer);
      if (own && own !== node.name.text) found.names.set(node.name.text, own);
      const later = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/.exec(node.initializer.getText());
      if (later && /^(?:React\.)?lazy\b/.test(node.initializer.getText())) found.taken.set(node.name.text, { name: 'default', from: later[1] });
    }
    if (ts.isExportAssignment(node)) found.names.set('default', wrapped(node.expression) ?? 'default');
    if (ts.isFunctionDeclaration(node) && node.name && node.modifiers?.some((one) => one.kind === ts.SyntaxKind.DefaultKeyword)) found.names.set('default', node.name.text);
    ts.forEachChild(node, learn);
  };
  learn(parsed(source));
  return found;
}

/** Every control whose ring is cut off by a box round it, each with the way to that box. */
export function ringsCut(sources: [string, string][], shared: string): string[] {
  const files = new Map(sources.map(([file, source]) => [file, read(file, source, shared)]));

  // By the name at the end of its path, as an import gives it.
  const ends = new Map<string, string[]>();
  for (const file of files.keys()) {
    const end = file.replace(/(?:\/index)?\.tsx$/, '').replace(/^.*\//, '');
    ends.set(end, [...(ends.get(end) ?? []), file]);
  }

  /** The component a name means in a file, as `file#Name`. */
  const meant = (file: string, name: string): string => {
    const here = files.get(file);
    const taken = here?.taken.get(name);
    if (!taken) return `${file}#${here?.names.get(name) ?? name}`;
    const path = taken.from.replace(/^@\//, '/src/').replace(/^(?:\.\.?\/)+/, '/');
    const there = ends.get(path.replace(/^.*\//, ''))?.find((one) => one.replace(/\.tsx$/, '').endsWith(path) || one.endsWith(`${path}/index.tsx`));
    if (!there) return `${taken.from}#${taken.name}`;
    return `${there}#${files.get(there)?.names.get(taken.name) ?? taken.name}`;
  };
  const uses = new Map<string, Spot[]>();
  const spots = new Map<string, Spot[]>();
  const add = (to: Map<string, Spot[]>, key: string, spot: Spot) => {
    const held = to.get(key);
    if (held) held.push(spot);
    else to.set(key, [spot]);
  };
  for (const [file, { uses: used, spots: put }] of files) {
    for (const use of used) add(uses, meant(file, use.name), use);
    for (const spot of put) if (spot.within) add(spots, `${file}#${spot.within}/${spot.name}`, spot);
  }

  /** The way from a spot out to the box that cuts a ring off there; `inFrom` is where each component on the way was gone into. */
  const wayOut = (spot: Spot, place: Place, ownRing: boolean, way: string[], inFrom: { component: string; spot: Spot; place: Place }[]): string[] => {
    const at = `${spot.file.replace(/^.*\//, '')}:${spot.line}`;
    if (place.kind === 'room') return [];
    if (place.kind === 'cut') return [[...way, at].join(' in ')];
    if (way.includes(at) && place.kind === 'top') return [];
    const on = (next: Spot, frames = inFrom) => (next.inside && !ownRing ? [] : wayOut(next, next.place, ownRing, [...way, at], frames));
    if (place.kind === 'given') {
      const component = meant(spot.file, place.component);
      if (component === PANELS) return [[...way, at].join(' in ')];
      const put = spots.get(`${component}/${place.as}`);
      // A component that does not show where it puts it, as one of another package, adds no box.
      if (!put) return wayOut(spot, place.around, ownRing, way, inFrom);
      return put.flatMap((one) => on(one, [...inFrom, { component, spot, place: place.around }]));
    }
    const own = `${spot.file}#${spot.within}`;
    const last = inFrom[inFrom.length - 1];
    if (last?.component === own) return wayOut(last.spot, last.place, ownRing, way, inFrom.slice(0, -1));
    return (uses.get(own) ?? []).flatMap((use) => on(use));
  };
  const all = [...files.values()].flatMap(({ controls }) => controls.flatMap((control) => wayOut(control, control.place, control.drawsItsOwn, [], [])));
  return [...new Set(all)].sort();
}

/** A row of buttons, or a column of them, that stand with no gap. */
interface Row { line: number; close: boolean; inside: boolean; buttons: number; filled: boolean }

/** The lines of the rows of buttons with no gap where one can be filled, and the ring of the next would lie on it. */
export function ringsOnANeighbour(source: string, shared: string): number[] {
  const rows = new Map<ts.Node, Row>();
  const seen = new Set<ts.Node>();
  walk(source, ({ tag, name, names, around, line }) => {
    if (ts.isJsxElement(tag.parent)) {
      const row = rows.get(tag.parent) ?? { line, close: false, inside: false, buttons: 0, filled: false };
      row.close ||= names.some((one) => /^(?:inline-)?(?:flex|grid)$/.test(one)) && !names.some((one) => /^(?:gap|gap-x|space-x)-(?!px$|0)|^justify-between$/.test(one));
      row.inside ||= around.focus.inside || names.includes('focus-inside');
      rows.set(tag.parent, row);
    }
    if (!CONTROLS.test(name)) return;
    // Up to the element it stands straight in. One written in a list stands for several.
    let [node, inList]: [ts.Node, boolean] = [ts.isJsxOpeningElement(tag) ? tag.parent.parent : tag.parent, false];
    for (; node.parent && !ts.isJsxElement(node); node = node.parent) inList ||= ts.isCallExpression(node) && /\.map$/.test(node.expression.getText());
    const row = rows.get(node);
    if (!row) return;
    if (!seen.has(tag)) row.buttons += inList ? 2 : 1;
    seen.add(tag);
    row.filled ||= names.some((one) => /^bg-(?!transparent$)[a-z-]+$/.test(one));
  }, shared);
  return [...rows.values()].filter(({ close, inside, buttons, filled }) => close && !inside && buttons > 1 && filled).map(({ line }) => line);
}

/** The lines of the controls that draw a ring of their own inside a label or a box ringed for them. */
export function ringsTwice(source: string, shared: string): number[] {
  const ringed = new Set<ts.Node>();
  const lines = new Set<number>();
  walk(source, ({ tag, name, names, line }) => {
    if (names.includes('has-[:focus-visible]:ring-2')) ringed.add(tag.parent);
    if (!CONTROLS.test(name) || !names.some((one) => RING_OF_ITS_OWN.test(one))) return;
    for (let at: ts.Node = tag; at.parent; at = at.parent) if (at !== tag && at !== tag.parent && ringed.has(at)) lines.add(line);
  }, shared);
  return [...lines];
}

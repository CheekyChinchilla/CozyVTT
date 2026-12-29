/**
 * What there is to press in a notice can be hit: 44 by 44 pixels, all of them
 * with the pointer on them. **Sign in** after a refusal was 46 by 20, and in a
 * line at the very top of the page the place ran off the screen above it.
 *
 * Read from the source: every button and link in what a screen reader is told
 * of (`role="alert"`, `role="status"`) or marked `data-notice`, with what is worked out before it and
 * put in it, and the components of our own drawn in it.
 */
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import css from '@/index.css?raw';
import buttonSource from '@/components/ui/Button?raw';
import { SOURCES } from '@/test/caughtErrors';
import { attributeOf, parsed } from '@/test/nestedColours';

type Drawn = ts.JsxElement | ts.JsxSelfClosingElement;
const tagOf = (node: Drawn) => (ts.isJsxElement(node) ? node.openingElement : node);
const isDrawn = (node: ts.Node): node is Drawn => ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node);
const BIG_ENOUGH = /\b(notice-target|touch-target|min-h-11)\b/;

type Press = { at: string; big: boolean; room: number };
/** How far `notice-target` runs over its line, above and below, in pixels. */
const RUNS_OVER = 12;

/** The room `node` keeps above and below what is in it, in pixels: the lesser of the two, and of any it may have. */
function roomIn(node: Drawn, file: ts.SourceFile): number {
  const written = attributeOf(tagOf(node), 'className')?.getText(file) ?? '';
  // Written once over the file and named here: `className={REFUSED}`.
  const named = /^\{?(\w+)\}?$/.exec(written)?.[1];
  const classes = named ? new RegExp(`const ${named} = (.*);`).exec(file.text)?.[1] ?? '' : written;
  const least = (sides: string) => {
    const all = [...classes.matchAll(new RegExp(`(?<![\\w:-])(?:has-\\[\\.notice-target\\]:)?(?:${sides})-([\\d.]+)`, 'g'))].map(([, size]) => Number(size) * 4);
    return all.length > 0 ? Math.min(...all) : 0;
  };
  return Math.min(least('p|py|pt'), least('p|py|pb'));
}

const files = Object.entries(SOURCES).filter(([path]) => path.endsWith('.tsx')).map(([path, source]) => [path, parsed(source)] as const);
const made = new Map<string, { path: string; body: ts.Node }>();
for (const [path, file] of files) {
  file.forEachChild((node) => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body && /^[A-Z]/.test(node.name.text)) made.set(node.name.text, { path, body: node.body });
  });
}

/** Every button and link in `node`: where it is, whether it is big enough, and the room round it up to the notice's edge. */
function pressesIn(node: ts.Node, path: string, seen: Set<ts.Node> = new Set(), before = 0): Press[] {
  if (seen.has(node)) return [];
  seen.add(node);
  const found: Press[] = [];
  const file = node.getSourceFile();
  const look = (part: ts.Node, outside: number) => {
    let room = outside;
    if (isDrawn(part)) {
      const name = tagOf(part).tagName.getText(file);
      // <Button> is big enough of itself, but for its largest, which is taller.
      if (/^(button|a|Link)$/.test(name)) {
        const line = file.getLineAndCharacterOfPosition(part.getStart(file)).line + 1;
        const classes = attributeOf(tagOf(part), 'className')?.getText(file) ?? '';
        found.push({ at: `${path}:${line}`, big: BIG_ENOUGH.test(classes), room: classes.includes('notice-target') ? room : RUNS_OVER });
      }
      room += roomIn(part, file);
      const own = made.get(name);
      if (own && name !== 'Button') found.push(...pressesIn(own.body, own.path, seen, room));
    }
    // Drawn before the notice and put in it: `{button}`.
    if (ts.isIdentifier(part) && ts.isJsxExpression(part.parent)) {
      const find = (one: ts.Node) => {
        let given: ts.Expression | undefined;
        if (ts.isVariableDeclaration(one) && one.name.getText(file) === part.text) given = one.initializer;
        else if (ts.isBinaryExpression(one) && one.operatorToken.kind === ts.SyntaxKind.EqualsToken && one.left.getText(file) === part.text) given = one.right;
        if (given) found.push(...pressesIn(given, path, seen, room));
        ts.forEachChild(one, find);
      };
      find(file);
    }
    ts.forEachChild(part, (inner) => look(inner, room));
  };
  look(node, before);
  return found;
}

const presses = files.flatMap(([path, file]) => {
  const found: Press[] = [];
  const look = (node: ts.Node) => {
    if (isDrawn(node) && (attributeOf(tagOf(node), 'data-notice') || /^["'](alert|status)["']$/.test(attributeOf(tagOf(node), 'role')?.getText(file) ?? ''))) {
      const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
      found.push(...pressesIn(node, path).map((press) => ({ ...press, at: `${press.at} in the notice at ${path}:${line}` })));
    } else ts.forEachChild(node, look);
  };
  look(file);
  return found;
});

describe('what there is to press in a notice', () => {
  it('is big enough to hit in every one of them', () => {
    expect(presses.length).toBeGreaterThan(12);
    expect(presses.some(({ at }) => at.includes('SignInAgain'))).toBe(true);
    expect([...new Set(presses.filter(({ big }) => !big).map(({ at }) => at))]).toEqual([]);
  });

  it('has all of its place inside the notice, whatever is above and below that', () => {
    expect(presses.some(({ at }) => at.includes('ProtectedRoute'))).toBe(true);
    expect([...new Set(presses.filter(({ room }) => room < RUNS_OVER).map(({ at, room }) => `${at} has ${room} of ${RUNS_OVER}`))]).toEqual([]);
  });

  it('has that size from its class with any pointer, and a Button on a touch screen', () => {
    const rule = /@utility notice-target \{([^}]*\n\})/.exec(css.replace(/\/\*[\s\S]*?\*\//g, ''))?.[1] ?? '';
    expect(rule).toContain('min-width: 2.75rem');
    expect(rule).toContain('min-height: 2.75rem');
    expect(rule).toContain(`margin-block: -${RUNS_OVER / 16}rem`);
    expect(rule).not.toContain('@media');
    expect(buttonSource).toContain("'touch-target'");
  });
});

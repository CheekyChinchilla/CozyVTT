/**
 * What there is to press in a notice can be hit: 44 by 44 pixels. **Sign in**
 * after a refusal was 46 by 20.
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

const files = Object.entries(SOURCES).filter(([path]) => path.endsWith('.tsx')).map(([path, source]) => [path, parsed(source)] as const);
const made = new Map<string, { path: string; body: ts.Node }>();
for (const [path, file] of files) {
  file.forEachChild((node) => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body && /^[A-Z]/.test(node.name.text)) made.set(node.name.text, { path, body: node.body });
  });
}

/** Every button and link in `node`, by where it is and whether it is big enough. */
function pressesIn(node: ts.Node, path: string, seen: Set<ts.Node> = new Set()): { at: string; big: boolean }[] {
  if (seen.has(node)) return [];
  seen.add(node);
  const found: { at: string; big: boolean }[] = [];
  const file = node.getSourceFile();
  const look = (part: ts.Node) => {
    if (isDrawn(part)) {
      const name = tagOf(part).tagName.getText(file);
      // <Button> is big enough of itself, but for its largest, which is taller.
      if (/^(button|a|Link)$/.test(name)) {
        const line = file.getLineAndCharacterOfPosition(part.getStart(file)).line + 1;
        found.push({ at: `${path}:${line}`, big: BIG_ENOUGH.test(attributeOf(tagOf(part), 'className')?.getText(file) ?? '') });
      }
      const own = made.get(name);
      if (own && name !== 'Button') found.push(...pressesIn(own.body, own.path, seen));
    }
    // Drawn before the notice and put in it: `{button}`.
    if (ts.isIdentifier(part) && ts.isJsxExpression(part.parent)) {
      const find = (one: ts.Node) => {
        if (ts.isVariableDeclaration(one) && one.name.getText(file) === part.text && one.initializer) found.push(...pressesIn(one.initializer, path, seen));
        ts.forEachChild(one, find);
      };
      find(file);
    }
    ts.forEachChild(part, look);
  };
  look(node);
  return found;
}

const presses = files.flatMap(([path, file]) => {
  const found: { at: string; big: boolean }[] = [];
  const look = (node: ts.Node) => {
    if (isDrawn(node) && (attributeOf(tagOf(node), 'data-notice') || /^["'](alert|status)["']$/.test(attributeOf(tagOf(node), 'role')?.getText(file) ?? ''))) found.push(...pressesIn(node, path));
    else ts.forEachChild(node, look);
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

  it('has that size from its class with any pointer, and a Button on a touch screen', () => {
    const rule = /@utility notice-target \{([^}]*\n\})/.exec(css.replace(/\/\*[\s\S]*?\*\//g, ''))?.[1] ?? '';
    expect(rule).toContain('min-width: 2.75rem');
    expect(rule).toContain('min-height: 2.75rem');
    expect(rule).not.toContain('@media');
    expect(buttonSource).toContain("'touch-target'");
  });
});

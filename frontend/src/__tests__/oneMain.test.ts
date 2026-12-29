/**
 * Every page has one main part, in each way it is drawn: loading, refused, or
 * as it is meant to be. A screen reader goes straight to it, and so does
 * **Skip to main content**. **Documents** and a character's page had none.
 *
 * Read from the source: the pages are the routes in App.tsx, and what stands
 * in for one before it is drawn (the loading screens, the panel for a server
 * that does not answer) is whatever fills the window (`min-h-page`).
 */
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { SOURCES } from '@/test/caughtErrors';
import { parsed } from '@/test/nestedColours';

type Component = ts.FunctionDeclaration | ts.ClassDeclaration;
const components = new Map<string, { path: string; made: Component }>();
for (const [path, source] of Object.entries(SOURCES).filter(([name]) => name.endsWith('.tsx'))) {
  parsed(source).forEachChild((node) => {
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name && /^[A-Z]/.test(node.name.text)) components.set(node.name.text, { path, made: node });
  });
}

/** What a component may answer with, those of the functions in it left out. */
function answers(made: Component): ts.Expression[] {
  const found: ts.Expression[] = [];
  const look = (node: ts.Node) => {
    if (ts.isFunctionLike(node) && node !== made && !ts.isMethodDeclaration(node)) return;
    if (ts.isReturnStatement(node) && node.expression) found.push(node.expression);
    ts.forEachChild(node, look);
  };
  const render = ts.isClassDeclaration(made) ? made.members.find((member) => member.name?.getText() === 'render') : made.body;
  if (render) look(render);
  return found;
}

/** How many main parts this draws, itself and in the components it draws. Drawn one way or another, the ways are held to be alike. */
function mains(node: ts.Node, seen: readonly string[] = []): number {
  if (ts.isConditionalExpression(node)) {
    const [one, other] = [mains(node.whenTrue, seen), mains(node.whenFalse, seen)];
    return one === other ? one : NaN;
  }
  const tag = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
  const name = tag?.tagName.getText() ?? '';
  let count = name === 'main' ? 1 : 0;
  const own = components.get(name);
  if (own && !seen.includes(name)) {
    const each = answers(own.made).filter(draws).map((answer) => mains(answer, [...seen, name]));
    if (each.some((one) => one > 0)) count += each.every((one) => one === each[0]) ? each[0] : NaN;
  }
  ts.forEachChild(node, (child) => { count += mains(child, seen); });
  return count;
}
/** Not a redirect, and not nothing. */
const draws = (answer: ts.Expression) => /</.test(answer.getText()) && !/^\(?\s*<Navigate\b/.test(answer.getText());

const routed = (() => {
  const names = new Set<string>();
  const look = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText() === 'Route') {
      for (const [, name] of node.getText().matchAll(/<([A-Z]\w+)/g)) if (name !== 'Route' && name !== 'Navigate') names.add(name);
    }
    ts.forEachChild(node, look);
  };
  look(parsed(SOURCES['/src/App.tsx']));
  return [...names];
})();
/** What fills the window. App itself is what each page is drawn in. */
const filling = [...components].filter(([name, { made }]) => name !== 'App' && answers(made).some((answer) => /^\(?\s*<(div|main)[^>]*\bmin-h-page\b/.test(answer.getText()))).map(([name]) => name);

describe('the main part', () => {
  it('knows the pages of the app', () => {
    expect(routed).toEqual(expect.arrayContaining(['DashboardPage', 'CampaignPage', 'DocumentsPage', 'CharacterEditorPage', 'WelcomePage', 'ProtectedRoute']));
    expect(filling).toEqual(expect.arrayContaining(['PageLoader', 'ServerUnreachablePanel', 'ErrorBoundary', 'SetupWizardPage']));
  });

  it.each([...new Set([...routed, ...filling])])('is there once however %s is drawn', (name) => {
    const { path, made } = components.get(name)!;
    // What a page is wrapped in once it may be seen adds none to the page's own.
    const drawn = answers(made).filter((answer) => draws(answer) && !answer.getText().includes('{children}'));
    expect(drawn.length, path).toBeGreaterThan(0);
    for (const answer of drawn) expect(mains(answer), `${path}: ${answer.getText().slice(0, 120)}`).toBe(1);
  });

  it('is named for the link that goes to it', () => {
    const others = Object.entries(SOURCES).flatMap(([path, source]) => [...source.matchAll(/<main\b[^>]*>/g)].filter(([tag]) => !tag.includes('id="main-content"') && tag !== '<main>').map(([tag]) => `${path}: ${tag}`));
    expect(others).toEqual([]);
  });
});

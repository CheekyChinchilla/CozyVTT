import { describe, expect, it } from 'vitest';
import ts from 'typescript';

/**
 * Enter in a password box answers the window or page that asks for it, as
 * pressing its button does. That takes a form around the box which does
 * something when it is submitted, and a button of the form's own to submit it
 * where the form holds more than one box: with two boxes and no such button a
 * browser does nothing on Enter.
 *
 * Found from the code: every password box of every component. The list below
 * says what each one is for, so a new one is added knowingly.
 */

const SOURCES = Object.entries(import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/__tests__/**'], { query: '?raw', import: 'default', eager: true }))
  .filter(([file]) => !/\.test\.tsx$|^\/src\/test\//.test(file))
  .map(([file, text]) => ts.createSourceFile(file.replace('/src/', ''), text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));

type Opening = ts.JsxOpeningElement | ts.JsxSelfClosingElement;

const isOpening = (node: ts.Node): node is Opening => ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node);

/** An attribute's expression as it is written, quotes and all; '' for one with none. */
function attribute(opening: Opening, name: string): string | null {
  for (const property of opening.attributes.properties) {
    if (!ts.isJsxAttribute(property) || property.name.getText() !== name) continue;
    const given = property.initializer;
    return !given ? '' : ts.isJsxExpression(given) ? given.expression?.getText() ?? '' : given.getText();
  }
  return null;
}

/** Every element within a node, itself included. */
function elementsIn(within: ts.Node): Opening[] {
  const found: Opening[] = [];
  const visit = (node: ts.Node): void => {
    if (isOpening(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(within);
  return found;
}

/** A box for a password; the one that stands in for it (CurrentPasswordInput) is judged where it is used. */
const isPasswordBox = (opening: Opening): boolean =>
  opening.tagName.getText() === 'CurrentPasswordInput'
  || (['input', 'Input'].includes(opening.tagName.getText()) && /['"]password['"]/.test(attribute(opening, 'type') ?? ''));

/**
 * The form a box is in: around it in its own component, or around that
 * component where the same file uses it.
 */
function formAround(node: ts.Node, source: ts.SourceFile): ts.JsxElement | null {
  let component: string | null = null;
  for (let at: ts.Node | undefined = node.parent; at; at = at.parent) {
    if (ts.isJsxElement(at) && at.openingElement.tagName.getText() === 'form') return at;
    if (ts.isFunctionDeclaration(at) && at.name && at.parent === source) component = at.name.text;
    // Drawn by a function of its component's, called where the box is shown.
    if (ts.isVariableDeclaration(at) && ts.isIdentifier(at.name) && at.initializer && ts.isArrowFunction(at.initializer)) {
      const called = callsOf(at.name.text, source);
      for (const call of called) {
        const form = formAround(call, source);
        if (form) return form;
      }
    }
  }
  if (!component) return null;
  for (const use of elementsIn(source).filter((opening) => opening.tagName.getText() === component)) {
    const form = formAround(use, source);
    if (form) return form;
  }
  return null;
}

function callsOf(name: string, source: ts.SourceFile): ts.CallExpression[] {
  const found: ts.CallExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.expression.getText() === name) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** The form's own buttons that submit it, inside it or naming it. */
function submitButtons(form: ts.JsxElement, source: ts.SourceFile): Opening[] {
  const id = attribute(form.openingElement, 'id');
  return elementsIn(source).filter((opening) => /^['"]submit['"]$/.test(attribute(opening, 'type') ?? '')
    && ((id !== null && attribute(opening, 'form') === id)
      || (opening.getStart() > form.getStart() && opening.getEnd() < form.getEnd())));
}

/** Whether Enter in one of the form's boxes submits it. */
function submitsOnEnter(form: ts.JsxElement, source: ts.SourceFile): boolean {
  if (attribute(form.openingElement, 'onSubmit') === null) return false;
  const own = submitButtons(form, source).length > 0;
  const boxes = elementsIn(form).filter((opening) => /^(input|Input|CurrentPasswordInput)$/.test(opening.tagName.getText()));
  return own || boxes.length === 1;
}

/** Every file with a password box, how many it has, and what they are asked for. */
const BOXES: ReadonlyMap<string, readonly [count: number, why: string]> = new Map([
  ['components/admin/SignInPanel.tsx', [2, 'the provider\'s client secret, and the password that confirms a change of it']],
  ['components/profile/ApiKeyEditor.tsx', [1, 'confirms a new key, or more for an old one']],
  ['components/profile/ApiKeysSection.tsx', [1, 'confirms a new secret for a key']],
  ['components/profile/ChangeEmailForm.tsx', [1, 'confirms a new address']],
  ['components/profile/MFASection.tsx', [2, 'confirms two-factor sign-in turned off, or new backup codes']],
  ['components/profile/ProviderSection.tsx', [1, 'confirms a sign-in provider connected']],
  ['pages/MFASetupPage.tsx', [1, 'confirms two-factor sign-in turned on']],
  ['pages/ProfilePage.tsx', [4, 'a new password with the old one, and the deletion of the account']],
  ['pages/SetupWizardPage.tsx', [2, 'the first administrator\'s password']],
  ['pages/auth/ChangePasswordPage.tsx', [3, 'a password in place of a temporary one']],
  ['pages/auth/LoginPage.tsx', [1, 'signs in']],
  ['pages/auth/RegisterPage.tsx', [2, 'a new account\'s password']],
  ['pages/auth/ResetPasswordPage.tsx', [2, 'a new password by a mailed link']],
]);

/** The forms with no button of their own, whose box is off while the first is under way; each has a test of it. */
const ITSELF = ['components/profile/ApiKeysSection.tsx'];

const found = SOURCES
  // The box itself, which knows nothing of the form it is put in.
  .filter((source) => source.fileName !== 'components/profile/CurrentPasswordInput.tsx')
  .flatMap((source) => elementsIn(source).filter(isPasswordBox).map((box) => ({ box, source })));

describe('Enter in a password box', () => {
  it('submits the form the box is in, whatever the box confirms', () => {
    const dead = found
      .filter(({ box, source }) => {
        const form = formAround(box, source);
        return !form || !submitsOnEnter(form, source);
      })
      .map(({ box, source }) => `${source.fileName}:${source.getLineAndCharacterOfPosition(box.getStart()).line + 1}`);
    expect(dead).toEqual([]);
  });

  // A browser does nothing on Enter while the form's button is off. A form
  // with no button of its own has to switch its box off meanwhile.
  it('submits once while the first is under way', () => {
    const open = new Set(found
      .filter(({ box, source }) => {
        const form = formAround(box, source);
        const buttons = form ? submitButtons(form, source) : [];
        return !buttons.some((button) => attribute(button, 'disabled') !== null || attribute(button, 'loading') !== null);
      })
      .map(({ source }) => source.fileName));
    expect([...open]).toEqual(ITSELF);
  });

  it('is asked of every password box there is', () => {
    const counts: Record<string, number> = {};
    for (const { source } of found) counts[source.fileName] = (counts[source.fileName] ?? 0) + 1;
    expect(counts).toEqual(Object.fromEntries([...BOXES].map(([file, [count]]) => [file, count])));
  });
});

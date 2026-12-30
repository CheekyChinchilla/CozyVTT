import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { attributeOf, nodesThat, saysBeside, SOURCES, whereIs } from '@/test/sources';

/**
 * Enter in a password box answers the window or page that asks for it, as
 * pressing its button does. That takes a form around the box which does
 * something when it is submitted, and a button of the form's own to submit it
 * where the form holds more than one box: with two boxes and no such button a
 * browser does nothing on Enter.
 *
 * Asked of every password box of every component.
 */

type Opening = ts.JsxOpeningLikeElement;

/** Every element within a node, itself included. */
const elementsIn = (within: ts.Node): Opening[] => nodesThat(ts.isJsxOpeningLikeElement, [within]);

/** A box for a password; the one that stands in for it (CurrentPasswordInput) is judged where it is used. */
const isPasswordBox = (opening: Opening): boolean =>
  opening.tagName.getText() === 'CurrentPasswordInput'
  || (['input', 'Input'].includes(opening.tagName.getText()) && /['"]password['"]/.test(attributeOf(opening, 'type') ?? ''));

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

const callsOf = (name: string, source: ts.SourceFile): ts.CallExpression[] => nodesThat(ts.isCallExpression, [source]).filter((call) => call.expression.getText() === name);

/** The form's own buttons that submit it, inside it or naming it. */
function submitButtons(form: ts.JsxElement, source: ts.SourceFile): Opening[] {
  const id = attributeOf(form.openingElement, 'id');
  return elementsIn(source).filter((opening) => /^['"]submit['"]$/.test(attributeOf(opening, 'type') ?? '')
    && ((id !== null && attributeOf(opening, 'form') === id)
      || (opening.getStart() > form.getStart() && opening.getEnd() < form.getEnd())));
}

/** Whether Enter in one of the form's boxes submits it. */
function submitsOnEnter(form: ts.JsxElement, source: ts.SourceFile): boolean {
  if (attributeOf(form.openingElement, 'onSubmit') === null) return false;
  const own = submitButtons(form, source).length > 0;
  const boxes = elementsIn(form).filter((opening) => /^(input|Input|CurrentPasswordInput)$/.test(opening.tagName.getText()));
  return own || boxes.length === 1;
}

const boxes = SOURCES
  // The box itself, which knows nothing of the form it is put in.
  .filter(({ fileName }) => fileName !== 'components/profile/CurrentPasswordInput.tsx')
  .flatMap((source) => elementsIn(source).filter(isPasswordBox).map((box) => ({ box, source, form: formAround(box, source) })));

describe('Enter in a password box', () => {
  it('submits the form the box is in, whatever the box confirms', () => {
    expect(boxes).not.toHaveLength(0);
    expect(boxes.filter(({ source, form }) => !form || !submitsOnEnter(form, source)).map(({ box }) => whereIs(box))).toEqual([]);
  });

  // Enter presses the form's button, which does nothing while it is off or
  // busy (utils/unlessBusy). A form with no button of its own has to switch
  // its box off meanwhile, and says so.
  it('submits once while the first is under way', () => {
    const open = boxes.filter(({ box, source, form }) => !saysBeside(box, 'Off while the first is under way')
      && !(form && submitButtons(form, source).some((button) => ['disabled', 'loading', 'busy', 'aria-disabled'].some((name) => attributeOf(button, name) !== null))));
    expect(open.map(({ box }) => whereIs(box))).toEqual([]);
  });
});

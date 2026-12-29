/**
 * What a press is answered with can be seen. A refused delete in the Map
 * Library was said at the top of its list, 1,500 pixels above a phone's
 * screen, and the press looked as if it had done nothing.
 *
 * everyPressOnThePages and everyPressAtTheTable press everything while the
 * server refuses it, and see that each message is followed; this holds what
 * following one does.
 */
import ts from 'typescript';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useMessageInSight } from '@/hooks/useMessageInSight';
import { SOURCES } from '@/test/caughtErrors';
import { parsed } from '@/test/nestedColours';

const box = (top: number, height: number) => ({ left: 0, width: 300, right: 300, x: 0, y: top, top, height, bottom: top + height, toJSON: () => null });

/** A list 400 px high, scrolled 1,500 px down, with its message at its top. */
function drawn(Page: () => React.JSX.Element): HTMLElement {
  render(<Page />);
  const list = screen.getByTestId('list');
  Object.defineProperty(list, 'scrollHeight', { value: 3000 });
  Object.defineProperty(list, 'clientHeight', { value: 400 });
  list.scrollTop = 1500;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this === list) return box(100, 400);
    return this.matches('[role="alert"]') ? box(100 + 10 - list.scrollTop, 40) : box(300, 20);
  });
  document.elementFromPoint = (_x, y) => (y < 0 ? null : document.querySelector(y < 500 && y >= 100 ? '[role="alert"]' : 'body'));
  return list;
}

function List() {
  useMessageInSight();
  const [refusal, setRefusal] = useState('');
  return (
    <div data-testid="list" style={{ overflowY: 'auto' }}>
      {refusal && <p role="alert">{refusal}</p>}
      <button onClick={() => setTimeout(() => setRefusal('Refused'), 1000)}>Delete</button>
      <input aria-label="Name" />
    </div>
  );
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, 'elementFromPoint');
});
/** Until the answer is drawn, and then for whatever follows it. */
const answered = async () => { for (const ms of [1100, 200]) await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

describe('a message that answers a press', () => {
  it('is scrolled to where it can be read', async () => {
    const list = drawn(List);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await answered();
    expect(screen.getByRole('alert')).toHaveTextContent('Refused');
    expect(list.scrollTop).toBeLessThan(10);
  });

  it.each<[string, (list: HTMLElement) => void]>([
    ['typed', () => fireEvent.input(screen.getByRole('textbox'), { target: { value: 'C' } })],
    ['scrolled', (list) => fireEvent.wheel(list)],
  ])('moves nothing once the person has %s since', async (_did, goOn) => {
    const list = drawn(List);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    goOn(list);
    await answered();
    expect(list.scrollTop).toBe(1500);
  });

  it('moves nothing while the box to correct has the focus', async () => {
    const list = drawn(List);
    const name = screen.getByRole('textbox');
    name.setAttribute('aria-invalid', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    act(() => name.focus());
    await answered();
    expect(list.scrollTop).toBe(1500);
  });

  it('moves nothing behind an open window', async () => {
    const list = drawn(List);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const over = document.body.appendChild(document.createElement('div'));
    over.setAttribute('aria-modal', 'true');
    await answered();
    over.remove();
    expect(list.scrollTop).toBe(1500);
  });

  it('is left where it is when it can be read there', async () => {
    const list = drawn(List);
    list.scrollTop = 4;
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await answered();
    expect(list.scrollTop).toBe(4);
  });
});

/** Where a refusal is put on the screen by a press that did not first take away the last one: the same words twice change nothing. */
function staleRefusals(sources: [string, string][]): string[] {
  const found: string[] = [];
  const isFunction = (node: ts.Node) => ts.isArrowFunction(node) || ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node);
  for (const [path, source] of sources) {
    const file = parsed(source);
    const look = (node: ts.Node) => {
      if (ts.isCatchClause(node)) {
        let within: ts.Node = node;
        while (!isFunction(within) && within.parent) within = within.parent;
        const body = within.getText(file);
        for (const [, set] of node.block.getText(file).matchAll(/\b(set\w*(?:Error|Refusal))\((?!null|'')/g)) {
          if (!new RegExp(`\\b${set}\\((?:null|''|\\{)|\\breset\\(\\)`).test(body)) found.push(`${path}: ${set} at line ${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`);
        }
      }
      ts.forEachChild(node, look);
    };
    look(file);
  }
  return [...new Set(found)];
}

/** Read once, as the page or the window opens; or cleared by whoever calls it. */
const ELSEWHERE = /SignInPanel|InvitationModal\.tsx: setLoadError|ProfilePage\.tsx: setPrefsError/;

it('takes away what the last press was refused with before it asks again', () => {
  const sources = Object.entries(SOURCES).filter(([path]) => path.endsWith('.tsx') && !path.includes('__tests__'));
  expect(staleRefusals(sources).filter((place) => !ELSEWHERE.test(place))).toEqual([]);
  expect(staleRefusals([['a.tsx', "const f = async () => { try { await g(); } catch (e) { setError('No'); } };"]])).toHaveLength(1);
  expect(staleRefusals([['a.tsx', "const f = async () => { setError(null); try { await g(); } catch (e) { setError('No'); } };"]])).toEqual([]);
});

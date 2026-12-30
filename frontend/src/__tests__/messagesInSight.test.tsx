/**
 * What a press is answered with can be seen. A refused delete in the Map
 * Library was said at the top of its list, 1,500 pixels above a phone's
 * screen, and the press looked as if it had done nothing.
 */
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useMessageInSight } from '@/hooks/useMessageInSight';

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

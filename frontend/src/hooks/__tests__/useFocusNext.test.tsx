/**
 * The keyboard goes to the control named, once the change it was named with is
 * drawn. An answer from the server can come just after the page has drawn
 * something else, before React has run the effects of that: the first of them
 * took the request, found no such control yet, and the focus stayed on nothing.
 */
import { useLayoutEffect, useState } from 'react';
import { it, expect } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useFocusNext } from '../useFocusNext';

let drawSomethingElse: () => void;
/** A form whose answer comes right after `drawSomethingElse` is drawn, or with a press of Send. */
function Form() {
  const focusNext = useFocusNext();
  const [other, setOther] = useState(0);
  const [sent, setSent] = useState(false);
  drawSomethingElse = () => setOther((count) => count + 1);
  const answer = () => { focusNext('no-such-control', 'done'); setSent(true); };
  useLayoutEffect(() => { if (other === 1 && !sent) queueMicrotask(answer); });
  return <><p>Drawn {other}</p>{sent ? <button id="done">Done</button> : <button onClick={answer}>Send</button>}</>;
}

it('goes to the first of them on the page as the button pressed goes', () => {
  render(<Form />);
  const send = screen.getByRole('button', { name: 'Send' });
  act(() => send.focus());
  fireEvent.click(send);
  expect(screen.getByRole('button', { name: 'Done' })).toHaveFocus();
});

it('goes there where the answer comes between something else being drawn and its effects', async () => {
  render(<Form />);
  setTimeout(() => drawSomethingElse(), 0);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toHaveFocus());
});

it('is asked for once: what is drawn later moves nothing', () => {
  render(<Form />);
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  const done = screen.getByRole('button', { name: 'Done' });
  act(() => done.blur());
  act(() => drawSomethingElse());
  expect(done).not.toHaveFocus();
});

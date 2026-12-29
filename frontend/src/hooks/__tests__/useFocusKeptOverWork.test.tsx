/**
 * A button that turns itself off while it works has the keyboard again when
 * it is done, and one that stays off passes it on. A browser drops the focus
 * as the button is turned off, which jsdom does not, so each test drops it as
 * the browser would.
 */

import { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import appSource from '@/App?raw';
import { requestAnswered, requestOpened } from '@/services/requestsOpen';
import { SOURCES } from '@/test/caughtErrors';
import { isFocusOnNothing } from '@/utils/focusLost';
import { useFocusTrap } from '../useFocusTrap';
import { useFocusKeptOverWork } from '../useFocusKeptOverWork';

let finish = () => {};
function Page({ gone = false }: { gone?: boolean }) {
  const [busy, setBusy] = useState(false);
  useFocusKeptOverWork();
  finish = () => setBusy(false);
  return (
    <>
      {!gone && <button type="button" disabled={busy} onClick={() => setBusy(true)}>Duplicate</button>}
      <button type="button">Other</button>
      <p>Words</p>
    </>
  );
}

const button = (name: string) => screen.getByRole('button', { name });
/** Presses Duplicate with the focus on it, and drops the focus as it is turned off. */
async function press() {
  button('Duplicate').focus();
  await act(async () => { button('Duplicate').click(); });
  button('Duplicate').blur();
  expect(document.body).toHaveFocus();
}
const done = () => act(async () => { finish(); });

describe('a button that is off while it works', () => {
  it('has the focus again once it is on', async () => {
    render(<Page />);
    await press();
    await done();
    expect(button('Duplicate')).toHaveFocus();
  });

  it('leaves the focus where the user put it meanwhile', async () => {
    render(<Page />);
    await press();
    button('Other').focus();
    await done();
    expect(button('Other')).toHaveFocus();
  });

  it('leaves the focus on nothing after a press elsewhere, or where it was not on the button', async () => {
    render(<Page />);
    await press();
    fireEvent.pointerDown(screen.getByText('Words'));
    await done();
    expect(document.body).toHaveFocus();

    button('Duplicate').focus();
    button('Duplicate').blur();
    await act(async () => { button('Duplicate').click(); });
    await done();
    expect(document.body).toHaveFocus();
  });

  it('is let go when it has left the page', async () => {
    const { rerender } = render(<Page />);
    await press();
    rerender(<Page gone />);
    await done();
    expect(document.body).toHaveFocus();
  });

  it('is watched for over the whole app', () => {
    expect(appSource).toMatch(/function App\(\) \{\n {2}useFocusKeptOverWork\(\);/);
  });
});

/** Past the wait before a button that is off counts as off for good. */
const settled = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 130); }); });

/** Buttons that have nothing more to do once pressed, by name, under a heading. */
function Panel({ names }: { names: string[] }) {
  const [off, setOff] = useState<string[]>([]);
  useFocusKeptOverWork();
  finish = () => setOff([]);
  return (
    <main>
      <h2>Drawing</h2>
      {names.map((name) => (
        <button key={name} type="button" disabled={off.includes(name)} onClick={() => setOff([name])}>{name}</button>
      ))}
      <button type="button">Delete everything</button>
      <h2>Below</h2>
    </main>
  );
}
async function pressAndDrop(name: string) {
  button(name).focus();
  await act(async () => { button(name).click(); });
  button(name).blur();
}
const heading = () => screen.getByRole('heading', { name: 'Drawing' });

describe('a button that stays off once it is pressed', () => {
  it.each([
    ['Undo', 'Redo'], ['Redo', 'Undo'], ['Undo wall edit', 'Redo wall edit'],
    ['Zoom In', 'Zoom Out'], ['Zoom Out', 'Zoom In'],
    ['Move Lamp up', 'Move Lamp down'], ['Move Lamp down', 'Move Lamp up'],
  ])('passes the keyboard from %s to %s', async (from, to) => {
    render(<Panel names={['Move Rope up', from, to, 'Move Rope down']} />);
    await pressAndDrop(from);
    expect(document.body).toHaveFocus();
    await settled();
    expect(button(to)).toHaveFocus();
  });

  it('passes it to the heading over it, never to another action', async () => {
    render(<Panel names={['Save', 'Discard']} />);
    await pressAndDrop('Save');
    await settled();
    expect(heading()).toHaveFocus();
  });

  it('waits for the server, and for a key held down', async () => {
    render(<Panel names={['Save']} />);
    requestOpened();
    await pressAndDrop('Save');
    await settled();
    expect(document.body).toHaveFocus();
    requestAnswered();
    fireEvent.keyDown(document.body, { key: 'Enter' });
    await settled();
    expect(document.body).toHaveFocus();
    fireEvent.keyUp(document.body, { key: 'Enter' });
    await settled();
    expect(heading()).toHaveFocus();
  });

  it('has it back if it turns on after all, unless a key was pressed since', async () => {
    const { unmount } = render(<Panel names={['Save']} />);
    await pressAndDrop('Save');
    await settled();
    await done();
    expect(button('Save')).toHaveFocus();
    unmount();

    render(<Panel names={['Save']} />);
    await pressAndDrop('Save');
    await settled();
    fireEvent.keyDown(heading(), { key: 'ArrowDown' });
    await done();
    expect(heading()).toHaveFocus();
  });
});

describe('a button that waits long for the server', () => {
  const asked = async () => {
    requestOpened();
    await pressAndDrop('Save');
    expect(document.body).toHaveFocus();
    await waitFor(() => expect(heading()).toHaveFocus(), { timeout: 2000 });
  };

  it('leaves the keyboard on the heading over it, and has it back, whatever key was pressed there', async () => {
    render(<Panel names={['Undo', 'Redo', 'Save']} />);
    await asked();
    // Whatever places the focus once the work is done may still do so.
    expect(isFocusOnNothing()).toBe(true);
    fireEvent.keyDown(heading(), { key: 'Enter' });
    fireEvent.keyUp(heading(), { key: 'Enter' });
    requestAnswered();
    await done();
    expect(button('Save')).toHaveFocus();
    expect(isFocusOnNothing()).toBe(false);
  });

  it('leaves it on the heading where the button stays off', async () => {
    render(<Panel names={['Save']} />);
    await asked();
    requestAnswered();
    await settled();
    expect(heading()).toHaveFocus();
    expect(isFocusOnNothing()).toBe(false);
  });

  it('leaves it where the user has gone on', async () => {
    render(<Panel names={['Save']} />);
    await asked();
    button('Delete everything').focus();
    requestAnswered();
    await done();
    expect(button('Delete everything')).toHaveFocus();
  });

  it('keeps Tab in a dialog from its heading, both ways', () => {
    function Dialog() {
      const ref = useFocusTrap(true);
      return <div role="dialog" ref={ref}><h2 tabIndex={-1}>Drawing</h2><button type="button">Close</button><button type="button">Save</button><h3 tabIndex={-1}>End</h3></div>;
    }
    render(<Dialog />);
    heading().focus();
    fireEvent.keyDown(heading(), { key: 'Tab', shiftKey: true });
    expect(button('Save')).toHaveFocus();
    const end = screen.getByRole('heading', { name: 'End' });
    end.focus();
    fireEvent.keyDown(end, { key: 'Tab' });
    expect(button('Close')).toHaveFocus();
  });

  /** Any other way of asking would take the heading for the user's own choice, and leave the focus there. */
  it('is asked about in one place by everything that places a lost focus', () => {
    const own = Object.entries(SOURCES).filter(([, source]) => /document\.(body|activeElement) === document\.(activeElement|body)|(focused|active|activeElement) === document\.body/.test(source));
    expect(own.map(([path]) => path)).toEqual(['/src/utils/focusLost.ts']);
  });
});

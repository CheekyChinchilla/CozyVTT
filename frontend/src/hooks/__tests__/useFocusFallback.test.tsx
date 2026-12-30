/**
 * The control that had the focus leaves the page, and a browser, as jsdom,
 * then has it on nothing. It goes somewhere near.
 */
import { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import appSource from '@/App?raw';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { useFocusFallback } from '../useFocusFallback';

const button = (name: string) => screen.getByRole('button', { name });
/** Longer than the fallback waits, a little at a time, since React draws as each `act` ends. */
async function settled() {
  for (let part = 0; part < 8; part += 1) await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 10); }); });
}
/** Presses the button with the keyboard on it, and `then` before anything has settled. */
async function press(name: string, then = () => {}) {
  act(() => button(name).focus());
  fireEvent.click(button(name));
  act(then);
  await settled();
}

function Rows({ asks = false }: { asks?: boolean }) {
  useFocusFallback();
  const [rows, setRows] = useState(['rope', 'lamp', 'tent']);
  const [asked, setAsked] = useState<string | null>(null);
  const [shown, setShown] = useState(true);
  const remove = (row: string | null) => { setRows(rows.filter((one) => one !== row)); setAsked(null); };
  return (
    <main>
      <ul>
        {rows.map((row) => (
          <li key={row} data-testid={row}><button type="button" onClick={() => (asks ? setAsked(row) : remove(row))}>{`Remove ${row}`}</button></li>
        ))}
      </ul>
      <div data-testid="around">{shown && <button type="button" onClick={() => setShown(false)}>Dismiss</button>}</div>
      <button type="button">Add</button>
      <ConfirmDialog isOpen={asked !== null} title="Remove" message="Sure?" confirmLabel="Yes" onConfirm={() => remove(asked)} onCancel={() => setAsked(null)} />
    </main>
  );
}

describe('the focus after its control has left the page', () => {
  it('goes to the next row, from the last to the one before, and from the only one to the list', async () => {
    render(<Rows />);
    await press('Remove rope');
    expect(screen.getByTestId('lamp')).toHaveFocus();
    await press('Remove tent');
    expect(screen.getByTestId('lamp')).toHaveFocus();
    await press('Remove lamp');
    expect(screen.getByRole('list')).toHaveFocus();
  });

  it('goes to what a control that went alone was in', async () => {
    render(<Rows />);
    await press('Dismiss');
    expect(screen.getByTestId('around')).toHaveFocus();
  });

  it('goes to the main part where a question took the row it was asked from', async () => {
    render(<Rows asks />);
    await press('Remove rope');
    await press('Yes');
    expect(screen.queryByTestId('rope')).toBeNull();
    // Once the question has faded.
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus());
  });

  it('stays where the component or the user put it meanwhile', async () => {
    render(<Rows />);
    await press('Remove rope', () => button('Add').focus());
    expect(button('Add')).toHaveFocus();
  });

  it('is left on nothing where the user took it off a control that stayed', async () => {
    render(<Rows />);
    act(() => button('Remove rope').focus());
    act(() => button('Remove rope').blur());
    await act(async () => {});
    fireEvent.click(button('Remove rope'));
    await settled();
    expect(document.body).toHaveFocus();
  });

  it('goes on once a row that fades, out of reach meanwhile, has gone', async () => {
    render(<Rows />);
    const row = screen.getByTestId('rope');
    act(() => button('Remove rope').focus());
    // As a browser does with the focus in a part made inert, and jsdom does not.
    act(() => {
      row.setAttribute('inert', '');
      button('Remove rope').blur();
    });
    await settled();
    expect(document.body).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Remove rope', hidden: true }));
    await settled();
    expect(screen.getByTestId('lamp')).toHaveFocus();
  });

  it('goes to what a button is in once its own press has turned it off, and stays on one soon on again', async () => {
    function Zoom() {
      useFocusFallback();
      const [zoom, setZoom] = useState(1);
      const [working, setWorking] = useState(false);
      const work = () => { setWorking(true); setTimeout(() => setWorking(false), 5); };
      return (
        <main>
          <div data-testid="tools">
            <button type="button" disabled={zoom === 2} onClick={() => setZoom(2)}>Zoom in</button>
            <button type="button" disabled={working} onClick={work}>Roll</button>
          </div>
        </main>
      );
    }
    render(<Zoom />);
    await press('Zoom in');
    expect(screen.getByTestId('tools')).toHaveFocus();
    await press('Roll');
    expect(button('Roll')).toHaveFocus();
  });

  it('goes to the start of what came in its place, before what stands next', async () => {
    function Settings() {
      useFocusFallback();
      const [loaded, setLoaded] = useState(false);
      return (
        <main>
          {loaded ? <section key="loaded" data-testid="settings"><input aria-label="Name" /></section> : <section key="failed"><button type="button" onClick={() => setLoaded(true)}>Try again</button></section>}
          <section>Mail</section>
        </main>
      );
    }
    render(<Settings />);
    await press('Try again');
    expect(screen.getByTestId('settings')).toHaveFocus();
  });

  it('stays in a sheet open over the page, whose message has gone too by then', async () => {
    function Sheet() {
      useFocusFallback();
      const [state, setState] = useState<'refused' | 'sending' | 'sent'>('refused');
      const retry = () => { setState('sending'); setTimeout(() => setState('sent'), 5); };
      return (
        <>
          <main>The map</main>
          <div role="dialog" aria-label="Chat">
            <div role="log"><p key={state === 'sent' ? 'new' : 'old'}>Hello {state === 'refused' && <button type="button" onClick={retry}>Retry</button>}</p></div>
          </div>
        </>
      );
    }
    render(<Sheet />);
    await press('Retry');
    expect(screen.getByRole('log')).toHaveFocus();
  });

  it('goes to the sheet open over the page after a question asked from it', async () => {
    function Sheet() {
      useFocusFallback();
      const [asked, setAsked] = useState(true);
      return (
        <>
          <main>The map</main>
          <div role="dialog" aria-label="Party">Nobody</div>
          {asked && <div><button type="button" onClick={() => setAsked(false)}>Yes</button></div>}
        </>
      );
    }
    render(<Sheet />);
    await press('Yes');
    expect(screen.getByRole('dialog')).toHaveFocus();
  });

  it('is left to the page that has come in its place', async () => {
    render(<Rows />);
    await press('Remove rope', () => window.history.pushState(null, '', '/elsewhere'));
    expect(document.body).toHaveFocus();
    window.history.pushState(null, '', '/');
  });

  it('is seen to over the whole app', () => {
    expect(appSource).toMatch(/function App\(\) \{[^}]*\n {2}useFocusFallback\(\);/);
  });
});

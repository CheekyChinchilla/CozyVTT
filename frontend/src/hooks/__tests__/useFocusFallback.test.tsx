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
const settled = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 80); }); });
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

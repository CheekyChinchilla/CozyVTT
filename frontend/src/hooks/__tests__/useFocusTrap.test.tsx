/**
 * The dialog focus trap, alone and with one dialog open over another.
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { isAnyTrapOpen, useFocusTrap } from '../useFocusTrap';

function nextFrame(): Promise<void> {
  return act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
}

function Dialog({ name, onClose, children }: { name: string; onClose?: () => void; children?: React.ReactNode }) {
  const ref = useFocusTrap(true, onClose);
  return (
    <div ref={ref} role="dialog" aria-label={name}>
      <button type="button">Close {name}</button>
      {children}
    </div>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('one dialog over another', () => {
  function Stacked({ onBaseClose, onTopClose }: { onBaseClose: () => void; onTopClose: () => void }) {
    return (
      <>
        <Dialog name="Base" onClose={onBaseClose}>
          <input aria-label="Base field" />
        </Dialog>
        <Dialog name="Top" onClose={onTopClose}>
          <input aria-label="Top field" />
          <button type="button">Confirm</button>
        </Dialog>
      </>
    );
  }

  it('closes only the top dialog on Escape', async () => {
    const onBaseClose = vi.fn();
    const onTopClose = vi.fn();
    render(<Stacked onBaseClose={onBaseClose} onTopClose={onTopClose} />);
    await nextFrame();

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    expect(onTopClose).toHaveBeenCalledTimes(1);
    expect(onBaseClose).not.toHaveBeenCalled();
  });

  it('lets Tab reach the top dialog\'s middle controls', async () => {
    render(<Stacked onBaseClose={vi.fn()} onTopClose={vi.fn()} />);
    await nextFrame();
    const field = screen.getByLabelText('Top field');
    field.focus();

    const tab = fireEvent.keyDown(field, { key: 'Tab' });

    // Not cancelled: the browser moves focus to the next control itself.
    expect(tab).toBe(true);
    expect(document.activeElement).toBe(field);
  });

  it('hands Escape back to the lower dialog once the top one closes', async () => {
    const onBaseClose = vi.fn();
    function Harness() {
      const [top, setTop] = useState(true);
      return (
        <>
          <Dialog name="Base" onClose={onBaseClose} />
          {top && <Dialog name="Top" onClose={() => setTop(false)} />}
        </>
      );
    }
    render(<Harness />);
    await nextFrame();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Top' })).toBeNull();
    expect(onBaseClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onBaseClose).toHaveBeenCalledTimes(1);
  });
});

describe('Escape', () => {
  it('goes no further than the dialog it closes', async () => {
    const onWindowKey = vi.fn();
    window.addEventListener('keydown', onWindowKey);
    try {
      render(<Dialog name="Only" onClose={vi.fn()} />);
      await nextFrame();
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(onWindowKey).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', onWindowKey);
    }
  });
});

describe('where focus goes', () => {
  function Opener() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>Create User</button>
        {open && (
          <Dialog name="Create User" onClose={() => setOpen(false)}>
            <input aria-label="Email" data-autofocus />
          </Dialog>
        )}
      </>
    );
  }

  it('starts on the field marked data-autofocus, and returns to the opener on close', async () => {
    render(<Opener />);
    const opener = screen.getByRole('button', { name: 'Create User' });
    opener.focus();
    fireEvent.click(opener);
    await nextFrame();

    expect(document.activeElement).toBe(screen.getByLabelText('Email'));

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(document.activeElement).toBe(opener);
  });

  it('returns to an opener that was disabled while the dialog opened, once it is enabled again', async () => {
    // Remove is off while the server counts what is on a game system, and the
    // browser drops focus from a button that is turned off: nothing has focus
    // as the dialog opens.
    function Counting() {
      const [busy, setBusy] = useState(false);
      const [open, setOpen] = useState(false);
      return (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={(event) => {
              event.currentTarget.blur();
              setBusy(true);
              setTimeout(() => { setOpen(true); setBusy(false); }, 0);
            }}
          >
            Remove
          </button>
          {open && <Dialog name="Remove" onClose={() => setOpen(false)} />}
        </>
      );
    }
    render(<Counting />);
    const opener = screen.getByRole('button', { name: 'Remove' });
    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(document.body);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 5)));
    await nextFrame();
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement | null);

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(document.activeElement).toBe(opener);
  });

  it('returns to an opener that is still off as the dialog closes, once it is turned on again', async () => {
    // Save stays off while the stale-save dialog it opened waits for an
    // answer, and is turned on again only after Keep editing has closed it.
    function Saving() {
      const [busy, setBusy] = useState(false);
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" disabled={busy} onClick={() => { setBusy(true); setOpen(true); }}>
            Save
          </button>
          {open && (
            <Dialog
              name="Stale"
              onClose={() => {
                setOpen(false);
                setTimeout(() => setBusy(false), 0);
              }}
            />
          )}
        </>
      );
    }
    render(<Saving />);
    const opener = screen.getByRole('button', { name: 'Save' });
    opener.focus();
    fireEvent.click(opener);
    await nextFrame();

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(opener).toBeDisabled();
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 5)));
    expect(document.activeElement).toBe(opener);
  });

  it('leaves the focus alone when the user has put it elsewhere before the opener is turned on', async () => {
    function Saving() {
      const [busy, setBusy] = useState(false);
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" disabled={busy} onClick={() => { setBusy(true); setOpen(true); }}>
            Save
          </button>
          <button type="button">Elsewhere</button>
          {open && <Dialog name="Stale" onClose={() => setOpen(false)} />}
          <button type="button" onClick={() => setBusy(false)}>Done</button>
        </>
      );
    }
    render(<Saving />);
    const opener = screen.getByRole('button', { name: 'Save' });
    opener.focus();
    fireEvent.click(opener);
    await nextFrame();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    elsewhere.focus();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 5)));
    expect(document.activeElement).toBe(elsewhere);
  });

  it('does not return to something that has left the page', async () => {
    function Gone() {
      const [open, setOpen] = useState(false);
      const [shown, setShown] = useState(true);
      return (
        <>
          {shown && <button type="button" onClick={() => { setShown(false); setOpen(true); }}>Pick</button>}
          <button type="button">Elsewhere</button>
          {open && <Dialog name="Gone" onClose={() => setOpen(false)} />}
        </>
      );
    }
    render(<Gone />);
    const opener = screen.getByRole('button', { name: 'Pick' });
    opener.focus();
    fireEvent.click(opener);
    await nextFrame();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(opener.isConnected).toBe(false);
    expect(document.activeElement).not.toBe(opener);
  });

  it('leaves the focus where the user put it inside the dialog before its first frame', async () => {
    // On a slow device the frame can come after the user has already tapped a field.
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    render(<Dialog name="Plain"><input aria-label="Name" /></Dialog>);
    const field = screen.getByLabelText('Name');
    field.focus();
    act(() => { for (const frame of frames.splice(0)) frame(0); });
    expect(document.activeElement).toBe(field);
  });

  it('starts on the first control when nothing is marked', async () => {
    render(<Dialog name="Plain"><input aria-label="Name" /></Dialog>);
    await nextFrame();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close Plain' }));
  });
});

// The token editor's first control is a file input that is not on the screen,
// behind the picture's button. It took no focus, which stayed on the page
// behind, and Tab could not get in.
it('keeps Tab in a dialog from its heading, both ways', () => {
  render(<Dialog name="Drawing"><button type="button">Save</button><h3 tabIndex={-1}>End</h3></Dialog>);
  const dialog = screen.getByRole('dialog');
  dialog.tabIndex = -1;
  dialog.focus();
  fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
  expect(screen.getByRole('button', { name: 'Save' })).toHaveFocus();
  const end = screen.getByRole('heading', { name: 'End' });
  end.focus();
  fireEvent.keyDown(end, { key: 'Tab' });
  expect(screen.getByRole('button', { name: 'Close Drawing' })).toHaveFocus();
});

describe('controls that take no focus', () => {
  function Bare({ children }: { children: React.ReactNode }) {
    const ref = useFocusTrap(true);
    return <div ref={ref} role="dialog" aria-label="Edit">{children}</div>;
  }
  const tab = (shiftKey = false) => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Tab', shiftKey });

  const OUT_OF_REACH: [string, React.ReactElement][] = [
    ['not displayed', <input key="a" type="file" style={{ display: 'none' }} />],
    ['in a box not displayed', <div key="b" style={{ display: 'none' }}><button type="button">Gone</button></div>],
    ['hidden', <button key="c" type="button" hidden>Gone</button>],
    ['of the hidden kind', <input key="d" type="hidden" />],
    ['not visible', <button key="e" type="button" style={{ visibility: 'hidden' }}>Gone</button>],
    ['turned off by its fieldset', <fieldset key="f" disabled><button type="button">Off</button></fieldset>],
    ['in an inert box', <div key="g" inert><button type="button">Inert</button></div>],
    ['in a shut <details>', <details key="h"><summary tabIndex={-1}>More</summary><button type="button">Folded</button></details>],
    ['a tab that is not open', <button key="i" type="button" role="tab" tabIndex={-1}>Other</button>],
  ];

  it.each(OUT_OF_REACH)('starts on the first that does, past one %s, and goes round past it', async (_name, element) => {
    render(<><button type="button">Behind</button><Bare>{element}<button type="button">First</button><button type="button">Last</button>{element}</Bare></>);
    screen.getByRole('button', { name: 'Behind' }).focus();
    await nextFrame();
    expect(screen.getByRole('button', { name: 'First' })).toHaveFocus();

    expect(tab(true)).toBe(false);
    expect(screen.getByRole('button', { name: 'Last' })).toHaveFocus();
    expect(tab()).toBe(false);
    expect(screen.getByRole('button', { name: 'First' })).toHaveFocus();
  });

  it('goes round from the radio button that is chosen, though others stand after it', async () => {
    render(<Bare><button type="button">First</button><input type="radio" name="kind" aria-label="One" defaultChecked /><input type="radio" name="kind" aria-label="Two" /></Bare>);
    await nextFrame();
    screen.getByRole('radio', { name: 'One' }).focus();
    expect(tab()).toBe(false);
    expect(screen.getByRole('button', { name: 'First' })).toHaveFocus();
  });

  it('goes round from either radio button of a question not answered yet, which Tab passes together', async () => {
    const question = (name: string) => <><input type="radio" name={name} aria-label={`${name} one`} /><input type="radio" name={name} aria-label={`${name} two`} /></>;
    render(<Bare>{question('first')}{question('last')}</Bare>);
    await nextFrame();
    const radio = (name: string) => screen.getByRole('radio', { name });
    radio('last one').focus();
    expect(tab()).toBe(false);
    expect(radio('first one')).toHaveFocus();
    radio('first two').focus();
    expect(tab(true)).toBe(false);
    expect(radio('last two')).toHaveFocus();
  });

  it('keeps the focus on a dialog with nothing in it to take it', async () => {
    render(<Bare><p>Working</p></Bare>);
    await nextFrame();
    expect(screen.getByRole('dialog')).toHaveFocus();
    expect(tab()).toBe(false);
    expect(screen.getByRole('dialog')).toHaveFocus();
  });
});

// The map's keys stand aside while a dialog is open, which the map asks here.
describe('whether any dialog is open', () => {
  function Toggle({ open }: { open: boolean }) {
    const ref = useFocusTrap(open);
    return <div ref={ref}>{open ? <button type="button">Inside</button> : null}</div>;
  }

  it('is no while none is, yes while one is, and no again once it closes', () => {
    expect(isAnyTrapOpen()).toBe(false);
    const { rerender, unmount } = render(<Toggle open />);
    expect(isAnyTrapOpen()).toBe(true);

    rerender(<Toggle open={false} />);
    expect(isAnyTrapOpen()).toBe(false);
    unmount();
  });

  it('stays yes while the lower of two is still open', () => {
    const { rerender, unmount } = render(<><Toggle open /><Toggle open /></>);
    rerender(<><Toggle open /><Toggle open={false} /></>);

    expect(isAnyTrapOpen()).toBe(true);
    unmount();
    expect(isAnyTrapOpen()).toBe(false);
  });
});

/**
 * Removing a row keeps the keyboard in its list. The button pressed goes with
 * the row, and a browser, as jsdom, then has the focus on nothing.
 */

import { useRef, useState } from 'react';
import ts from 'typescript';
import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import appSource from '@/App?raw';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { FlexibleCharacterSheetEdit } from '@/components/character-sheets/flexible/FlexibleCharacterSheetEdit';
import { PackageSheetEditor } from '@/components/character-sheets/package/PackageSheetEditor';
import packageSheet from '@/components/character-sheets/__tests__/storedSheets/brine-and-bellows.json';
import type { Character } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { SOURCES } from '@/test/caughtErrors';
import { useFocusAfterRemove } from '../useFocusAfterRemove';
import { useFocusKeptOverWork } from '../useFocusKeptOverWork';
import { useSmallMenu } from '../useSmallMenu';

vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

function AppShell({ children }: { children: React.ReactNode }) {
  useFocusAfterRemove();
  return <>{children}</>;
}

const button = (name: string) => screen.getByRole('button', { name });
/** Once what was drawn has been answered. */
const settled = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });
/** Presses the button with the keyboard on it. */
async function press(target: HTMLElement) {
  target.focus();
  fireEvent.click(target);
  await settled();
}

/** Two lists, the way the sheets draw theirs: rows known by an id, an Add under each, and an Add of its own in every row. */
function Lists({ max = 9 }: { max?: number }) {
  const [rows, setRows] = useState(['rope', 'lamp', 'tent']);
  return (
    <AppShell>
      <h2>Things</h2>
      <div>
        {rows.map((row) => (
          <div key={row}>
            <button type="button" className="row">{`Add a note to ${row}`}</button>
            <button type="button" className="row" aria-label={`Remove ${row}`} onClick={() => setRows(rows.filter((one) => one !== row))}>x</button>
          </div>
        ))}
      </div>
      <button type="button" disabled={rows.length >= max}>+ Add thing</button>
      <div>
        <button type="button" className="row" aria-label="Remove sword">x</button>
        <button type="button">+ Add weapon</button>
      </div>
    </AppShell>
  );
}

describe('removing a row with the keyboard', () => {
  it('goes to the next row, from the last to the one before, and from the only one to the button that adds one', async () => {
    render(<Lists />);
    await press(button('Remove rope'));
    expect(button('Remove lamp')).toHaveFocus();
    await press(button('Remove tent'));
    expect(button('Remove lamp')).toHaveFocus();
    await press(button('Remove lamp'));
    expect(button('+ Add thing')).toHaveFocus();
  });

  it('goes to an Add that was off while the list was full', async () => {
    render(<Lists max={1} />);
    await press(button('Remove rope'));
    await press(button('Remove tent'));
    expect(button('+ Add thing')).toBeDisabled();
    await press(button('Remove lamp'));
    expect(button('+ Add thing')).toHaveFocus();
  });

  it('leaves the focus where the press or the user put it', async () => {
    render(<Lists />);
    // Pressed without the focus on it.
    await act(async () => {
      fireEvent.click(button('Remove rope'));
      await new Promise((resolve) => { setTimeout(resolve, 5); });
    });
    expect(document.body).toHaveFocus();

    button('Remove lamp').focus();
    fireEvent.click(button('Remove lamp'));
    button('+ Add weapon').focus();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });
    expect(button('+ Add weapon')).toHaveFocus();
  });

  it('is on for the whole app', () => {
    expect(appSource).toMatch(/function App\(\) \{[^}]*\n {2}useFocusAfterRemove\(\);/);
  });
});

/** A list that asks before it deletes, and drops the row once the server has answered. */
function Asked({ answer, menu = false }: { answer: Promise<void>; menu?: boolean }) {
  const [rows, setRows] = useState(['Cellar', 'Tower']);
  const [asked, setAsked] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [menuRef, openerRef] = [useRef<HTMLDivElement>(null), useRef<HTMLElement | null>(null)];
  useSmallMenu({ open: open !== null, menuRef, openerRef, onClose: () => setOpen(null) });
  const remove = async () => {
    const row = asked;
    setAsked(null);
    await answer;
    setRows((now) => now.filter((one) => one !== row));
  };
  return (
    <AppShell>
      <button type="button">New map</button>
      <ul>
        {rows.map((row) => (
          <li key={row}>
            {!menu && <button type="button" aria-label={`Delete ${row}`} title="Delete map" onClick={() => setAsked(row)}>x</button>}
            {menu && <button type="button" aria-label={`Actions for ${row}`} aria-controls={`menu-${row}`} onClick={(e) => { openerRef.current = e.currentTarget; setOpen(row); }}>...</button>}
            {menu && open === row && (
              <div ref={menuRef} id={`menu-${row}`}><button type="button" onClick={() => { setOpen(null); setAsked(row); }}>Delete map</button></div>
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog isOpen={asked !== null} title="Delete map" message="Sure?" confirmLabel="Delete" onConfirm={() => { void remove(); }} onCancel={() => setAsked(null)} />
    </AppShell>
  );
}

/** One row, in a panel of its own, beside another panel with the same buttons, hidden or not. */
function Panels({ children, hidden = false }: { children?: React.ReactNode; hidden?: boolean }) {
  const [here, setHere] = useState(true);
  return (
    <AppShell>
      <main>
        <button type="button" role="tab" id="own-tab">Own</button>
        <div role="tabpanel" aria-labelledby="own-tab">
          {children}
          <div>{here && <div className="row"><button type="button" aria-label="Remove rope" onClick={() => setHere(false)}>x</button></div>}</div>
        </div>
        <div role="tabpanel" style={hidden ? { visibility: 'hidden' } : undefined}>
          <button type="button" aria-label="Remove sword">x</button>
          <button type="button">Add weapon</button>
        </div>
      </main>
    </AppShell>
  );
}

describe('where the keyboard goes from a list with nothing left', () => {
  it.each([false, true])('stays in the panel of the list, on its tab, with another panel hidden: %s', async (hidden) => {
    render(<Panels hidden={hidden} />);
    await press(button('Remove rope'));
    expect(screen.getByRole('tab', { name: 'Own' })).toHaveFocus();
  });

  it('goes to the heading over the list, past an Add that is hidden, one that is off and one that sends a form', async () => {
    render(
      <Panels>
        <h2>Things</h2>
        <button type="button" style={{ visibility: 'hidden' }}>Add a hidden thing</button>
        <div style={{ display: 'none' }}><button type="button">Add a folded thing</button></div>
        <button type="button" disabled>Add a thing</button>
        <form><button type="submit">Create all</button></form>
      </Panels>,
    );
    await press(button('Remove rope'));
    expect(screen.getByRole('heading', { name: 'Things' })).toHaveFocus();
  });

  it('presses no other button of the rows that are left', async () => {
    function Stars() {
      const [rows, setRows] = useState(['moth', 'newt']);
      const [open, setOpen] = useState('moth');
      return (
        <AppShell>
          <button type="button">Create Custom</button>
          <div>
            {rows.map((row) => (
              <div key={row}>
                <button type="button" className="name" onClick={() => setOpen(row)}>{row}</button>
                <button type="button" className="star" aria-label={`Add ${row} to favorites`}>*</button>
                {open === row && <button type="button" aria-label={`Delete ${row}`} onClick={() => setRows(rows.filter((one) => one !== row))}>x</button>}
              </div>
            ))}
          </div>
        </AppShell>
      );
    }
    render(<Stars />);
    await press(button('Delete moth'));
    expect(button('Create Custom')).toHaveFocus();
  });
});

describe('removing a row that asks first', () => {
  /** An answer the test gives, and the question answered with the keyboard on its button. */
  function held() {
    let give: () => void = () => {};
    const answer = new Promise<void>((resolve) => { give = resolve; });
    return { answer, give: async () => { await act(async () => { give(); await answer; }); await settled(); } };
  }
  const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  it('goes to the next row once the server has answered, and from the last to the button that adds one', async () => {
    const { answer, give } = held();
    render(<Asked answer={answer} />);
    await press(button('Delete Cellar'));
    await press(button('Delete'));
    await gone();
    expect(button('Delete Cellar')).toHaveFocus();
    await give();
    expect(screen.queryByRole('button', { name: 'Delete Cellar' })).not.toBeInTheDocument();
    expect(button('Delete Tower')).toHaveFocus();

    await press(button('Delete Tower'));
    await press(button('Delete'));
    await gone();
    await waitFor(() => expect(button('New map')).toHaveFocus());
  });

  it("goes to the next row's menu from a Delete in a row's menu", async () => {
    const { answer, give } = held();
    render(<Asked answer={answer} menu />);
    await press(button('Actions for Cellar'));
    await press(button('Delete map'));
    await press(button('Delete'));
    await gone();
    await give();
    expect(button('Actions for Tower')).toHaveFocus();
  });

  it('moves nothing once the keyboard has been used elsewhere, or the question is refused', async () => {
    const { answer, give } = held();
    render(<Asked answer={answer} />);
    await press(button('Delete Cellar'));
    await press(button('Cancel'));
    await gone();
    expect(button('Delete Cellar')).toHaveFocus();

    await press(button('Delete Cellar'));
    await press(button('Delete'));
    await gone();
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    button('New map').focus();
    await give();
    expect(button('New map')).toHaveFocus();
  });
});

describe('removing a part of a sheet', () => {
  it('keeps the keyboard among the sections of a Flexible sheet', async () => {
    const sections = ['Stats', 'More stats'].map((title, at) => ({
      id: `s${at}`, type: 'stats', title, fields: [{ id: `f${at}`, name: 'Grit', value: 1 }],
    }));
    const character = { id: 'c', userId: 'u', name: 'Maren', gameSystem: null, campaignId: null, data: { sections } } as unknown as Character;
    render(<AppShell><FlexibleCharacterSheetEdit character={character} onSave={vi.fn()} onCancel={vi.fn()} /></AppShell>);

    await press(screen.getAllByTitle('Remove section')[0]);
    expect(screen.getAllByTitle('Remove section')).toHaveLength(1);
    expect(screen.getByTitle('Remove section')).toHaveFocus();
    await press(screen.getByTitle('Remove section'));
    expect(button('Add Section')).toHaveFocus();
  });

  it('keeps the keyboard in a table of an installed system', async () => {
    clearInstalledSystems();
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
    const character = { id: 'c', userId: 'u', name: 'Maren', gameSystem: EXAMPLE_ID, campaignId: null, data: packageSheet } as unknown as Character;
    render(<AppShell><PackageSheetEditor character={character} onSave={vi.fn()} onCancel={vi.fn()} entry={installedEntry(EXAMPLE_ID)!} readerIsGm /></AppShell>);

    const add = screen.getAllByRole('button', { name: /^Add Row: / })[0];
    const removes = () => [...add.parentElement!.querySelectorAll<HTMLElement>('tbody button[aria-label^="Remove "]')];
    fireEvent.click(add);
    const before = removes();
    expect(before.length).toBeGreaterThan(1);
    await press(before[0]);
    expect(before[1]).toHaveFocus();
    await press(before[before.length - 1]);
    expect(removes()[removes().length - 1]).toHaveFocus();
    while (removes().length > 0) await press(removes()[0]);
    expect(add).toHaveFocus();
  });
});

describe('Load more', () => {
  /** With what gives a button that was off while it worked the focus back, as in the app. */
  function App({ children }: { children: React.ReactNode }) {
    useFocusKeptOverWork();
    return <AppShell>{children}</AppShell>;
  }
  /** What it loads is drawn as the press is over, and the focus goes there once it is. */
  const pressMore = async () => {
    await press(button('Load more'));
    await settled();
  };
  const PARTS = [['rope'], ['lamp', 'cord'], ['tent']];
  /** A list that comes in parts, a moment after they are asked for, with `Load more` until all is there. The chat's come above. */
  function Parts({ row = (name) => <button key={name} type="button">{name}</button>, above = false, fails = false, note }: {
    row?: (name: string) => React.ReactNode; above?: boolean; fails?: boolean; note?: React.ReactNode;
  }) {
    const [shown, setShown] = useState(1);
    const [loading, setLoading] = useState(false);
    const [asked, setAsked] = useState(false);
    const more = () => {
      setLoading(true);
      setAsked(true);
      setTimeout(() => { setLoading(false); if (!fails) setShown((n) => n + 1); }, 2);
    };
    const parts = PARTS.slice(0, shown);
    const load = shown < PARTS.length && <button type="button" disabled={loading} onClick={more}>{loading ? 'Loading' : 'Load more'}</button>;
    return (
      <App>
        <main>
          <h2>Things</h2>
          {above && load}
          <div>{(above ? [...parts].reverse() : parts).flat().map(row)}</div>
          {asked && note}
          {!above && load}
          <button type="button">Place all</button>
        </main>
      </App>
    );
  }
  const message = (name: string) => <div key={name} data-message-id={name}>{name}<button type="button">{`Whisper back to ${name}`}</button></div>;

  it('goes to the first of what came, each time and once it has gone', async () => {
    render(<Parts />);
    await pressMore();
    expect(button('lamp')).toHaveFocus();
    await pressMore();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(button('tent')).toHaveFocus();
  });

  it('goes to the oldest message that came, past one sent meanwhile', async () => {
    render(<Parts above row={message} note={message('sent meanwhile')} />);
    await pressMore();
    expect(screen.getByText('lamp')).toHaveFocus();
    await pressMore();
    expect(screen.getByText('tent')).toHaveFocus();
  });

  it('stays where nothing came, whatever is said of it', async () => {
    render(<Parts fails note={<p role="alert">Not loaded. <button type="button">Dismiss</button></p>} />);
    await pressMore();
    expect(button('Dismiss')).toBeInTheDocument();
    expect(button('Load more')).toHaveFocus();
  });

  it('waits for a key held down, and leaves the focus where a key put it meanwhile', async () => {
    render(<Parts />);
    button('Load more').focus();
    fireEvent.keyDown(button('Load more'), { key: 'Enter' });
    await pressMore();
    expect(button('lamp')).not.toHaveFocus();
    fireEvent.keyUp(document.body, { key: 'Enter' });
    await settled();
    expect(button('lamp')).toHaveFocus();

    button('Load more').focus();
    fireEvent.click(button('Load more'));
    fireEvent.keyDown(document.body, { key: 'Tab' });
    fireEvent.keyUp(document.body, { key: 'Tab' });
    button('Place all').focus();
    await settled();
    await settled();
    expect(button('Place all')).toHaveFocus();
  });

  it('goes to the heading where it has gone and what came has nothing to press', async () => {
    render(<Parts row={(name) => <p key={name}>{name}</p>} />);
    await pressMore();
    await pressMore();
    expect(screen.getByRole('heading', { name: 'Things' })).toHaveFocus();
  });

  /** Every list of the app that comes in parts, by the button that asks for the next. */
  it('is what each such button of the app is called, over rows it can find', () => {
    const words = (path: string, source: string) => {
      const found: string[] = [];
      const look = (node: ts.Node) => {
        if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isJsxText(node)) found.push(node.text.trim());
        ts.forEachChild(node, look);
      };
      look(ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
      return found.filter((text) => /^(load|show|see|fetch|view|get) (more|older|earlier|the next)\b/i.test(text));
    };
    const asks = Object.entries(SOURCES).filter(([path, source]) => path.endsWith('.tsx') && /\b(more|older|earlier|the next)\b/i.test(source))
      .map(([path, source]) => [path, words(path, source)] as const).filter(([, found]) => found.length > 0);
    expect(asks.map(([path]) => path.replace(/^.*\//, '')).sort()).toEqual(['AssetGrid.tsx', 'ChatPanel.tsx', 'CreatureLibrary.tsx']);
    for (const [path, found] of asks) expect(found.every((text) => /^load more\b/i.test(text)), path).toBe(true);
  });
});

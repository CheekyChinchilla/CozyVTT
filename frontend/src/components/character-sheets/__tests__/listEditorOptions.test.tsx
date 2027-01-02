/**
 * The Flexible sheet's list editor, as an installed game system's sheet uses
 * it as well: a list there may have no checkboxes, and holds as many entries
 * as any other sheet's list. Each entry's box is named by the list and the
 * entry's place, so a screen reader can tell one list's entries from
 * another's.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { ListSection } from '@/types/flexible-character-sheet';
import { FLEXIBLE_MAX_ROWS, SHEET_LIST_MAX } from '@/constants/sheetLimits';
import { ListEditor } from '../flexible/components/sections/ListEditor';
import { listFullMessage } from '../ListLimitNote';

// The real limits draw 500 and 1,000 rows, which takes seconds in jsdom with
// coverage on and several times that on a CI runner. The editor takes both
// from this module, so the limits are made small here. The Flexible limit stays
// above the sheet list limit, as the real ones are.
vi.mock('@/constants/sheetLimits', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/constants/sheetLimits')>()),
  SHEET_LIST_MAX: 6,
  FLEXIBLE_MAX_ROWS: 12,
}));

const list = (count: number): ListSection => ({
  id: 'cargo',
  title: 'Cargo',
  type: 'list',
  items: Array.from({ length: count }, (_, i) => ({ id: `i${i}`, text: `Crate ${i}`, checked: false })),
});

describe('the list editor', () => {
  it('names each entry\'s box by the list and its place', () => {
    render(<ListEditor called="Cargo" section={list(2)} onUpdate={vi.fn()} />);
    expect(screen.getByRole('textbox', { name: 'Cargo, entry 1' })).toHaveValue('Crate 0');
    expect(screen.getByRole('textbox', { name: 'Cargo, entry 2' })).toHaveValue('Crate 1');
  });

  it('offers a tick on each entry, and adds an entry unticked, as it always has', () => {
    const onUpdate = vi.fn();
    render(<ListEditor called="Cargo" section={list(1)} onUpdate={onUpdate} />);
    expect(screen.getByRole('button', { name: 'Crate 0 done in Cargo' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Add Item/ }));
    expect(onUpdate.mock.calls[0][0].items[1]).toEqual({ id: expect.any(String), text: '', checked: false });
  });

  it('offers no tick in a list without checkboxes, and adds an entry with none', () => {
    const onUpdate = vi.fn();
    render(<ListEditor called="Cargo" section={list(1)} onUpdate={onUpdate} checkable={false} />);
    expect(screen.queryByRole('button', { name: 'Crate 0 done in Cargo' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Add Item/ }));
    expect(onUpdate.mock.calls[0][0].items[1]).toEqual({ id: expect.any(String), text: '' });
  });

  it('stops adding at a limit of its own where it is given one', () => {
    render(<ListEditor called="Cargo" section={list(SHEET_LIST_MAX)} onUpdate={vi.fn()} max={SHEET_LIST_MAX} />);
    expect(screen.getByRole('button', { name: /Add Item/ })).toBeDisabled();
    expect(screen.getByText(listFullMessage(SHEET_LIST_MAX))).toBeInTheDocument();
  });

  it('stops adding at the Flexible sheet\'s limit where it is given none', () => {
    const { unmount } = render(<ListEditor called="Cargo" section={list(SHEET_LIST_MAX)} onUpdate={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Add Item/ })).toBeEnabled();
    unmount();
    render(<ListEditor called="Cargo" section={list(FLEXIBLE_MAX_ROWS)} onUpdate={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Add Item/ })).toBeDisabled();
  });
});

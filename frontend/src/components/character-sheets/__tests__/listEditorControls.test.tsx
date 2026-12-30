/**
 * The list editor's controls, for the keyboard and for a finger: an entry's
 * box shows where focus is, the tick and the buttons are 44 px on a touch
 * screen, each button is named by its entry, and an entry moves with
 * buttons as well as by dragging. jsdom evaluates no media query and draws
 * nothing, so the classes are what is checked; the screenshots show the sizes.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { ListSection } from '@/types/flexible-character-sheet';
import { ListEditor } from '../flexible/components/sections/ListEditor';

const list = (...texts: string[]): ListSection => ({
  id: 'cargo',
  title: 'Cargo',
  type: 'list',
  items: texts.map((text, i) => ({ id: `i${i}`, text, checked: false })),
});

const classes = (element: HTMLElement) => [...element.classList];

describe('the list editor\'s controls', () => {
  it('shows a ring round the box that has focus, as the sheet\'s other boxes do', () => {
    render(<ListEditor called="Cargo" section={list('Tar')} onUpdate={vi.fn()} />);
    expect(classes(screen.getByRole('textbox', { name: 'Cargo, entry 1' }))).toEqual(expect.arrayContaining(['field-line']));
  });

  it('is 44 px high and wide on a touch screen: the box, the tick, the buttons and Add Item', () => {
    render(<ListEditor called="Cargo" section={list('Tar')} onUpdate={vi.fn()} />);
    expect(classes(screen.getByRole('textbox', { name: 'Cargo, entry 1' }))).toContain('pointer-coarse:min-h-11');
    for (const name of ['Tar done in Cargo', 'Move Tar up in Cargo', 'Move Tar down in Cargo', 'Remove Tar from Cargo']) {
      expect(classes(screen.getByRole('button', { name }))).toContain('touch-target');
    }
    expect(classes(screen.getByRole('button', { name: /Add Item/ }))).toContain('pointer-coarse:min-h-11');
  });

  it('names each remove button by its entry, or by its place while the entry is empty', () => {
    render(<ListEditor called="Cargo" section={list('Tar', '  ', 'Rope')} onUpdate={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Remove Tar from Cargo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove entry 2 from Cargo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove Rope from Cargo' })).toBeInTheDocument();
  });

  it('moves an entry up or down by a button, and offers no move past either end', () => {
    const onUpdate = vi.fn();
    render(<ListEditor called="Cargo" section={list('Tar', 'Rope', 'Nails')} onUpdate={onUpdate} />);
    expect(screen.getByRole('button', { name: 'Move Tar up in Cargo' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Nails down in Cargo' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Move Rope up in Cargo' }));
    expect(onUpdate.mock.calls[0][0].items.map((item: { text: string }) => item.text)).toEqual(['Rope', 'Tar', 'Nails']);
    fireEvent.click(screen.getByRole('button', { name: 'Move Rope down in Cargo' }));
    expect(onUpdate.mock.calls[1][0].items.map((item: { text: string }) => item.text)).toEqual(['Tar', 'Nails', 'Rope']);
  });

  it('says plainly how to add the first entry', () => {
    render(<ListEditor called="Cargo" section={list()} onUpdate={vi.fn()} />);
    expect(screen.getByText('No items yet. Add one below.')).toBeInTheDocument();
  });
});

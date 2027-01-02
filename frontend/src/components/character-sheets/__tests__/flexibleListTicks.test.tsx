/**
 * A ticked and an unticked entry in a Flexible list, read by a screen reader.
 *
 * The tick was a picture alone, so both read the same. Each entry that can be
 * ticked is now a read-only checkbox named by its words.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ListDisplay } from '../flexible/components/sections/ListDisplay';
import type { ListSection } from '@/types/flexible-character-sheet';

const PACK: ListSection = {
  id: 'pack',
  title: 'Pack',
  type: 'list',
  items: [
    { id: 'a', text: 'Rope', checked: true },
    { id: 'b', text: 'Lantern', checked: false },
    { id: 'c', text: 'A note to self' },
  ],
};

describe('a Flexible list on the sheet', () => {
  it('says whether each entry is ticked, by its name', () => {
    render(<ListDisplay section={PACK} called="Pack" />);

    expect(screen.getByRole('checkbox', { name: 'Rope, Pack' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Lantern, Pack' })).not.toBeChecked();
  });

  it('says the ticks cannot be changed here', () => {
    render(<ListDisplay section={PACK} called="Pack" />);

    for (const tick of screen.getAllByRole('checkbox')) expect(tick).toHaveAttribute('aria-readonly', 'true');
  });

  it('gives an entry that cannot be ticked no checkbox', () => {
    render(<ListDisplay section={PACK} called="Pack" />);

    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    expect(screen.getByText('A note to self')).toBeInTheDocument();
  });

  it('keeps each entry an item of the list', () => {
    render(<ListDisplay section={PACK} called="Pack" />);

    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });
});

/**
 * The line over a sheet the page cannot draw, for each reason it cannot:
 * a system an older version had, a package this server has not installed
 * (or could not load), and a package whose definition did not reach the
 * page or could not be read here. Each says what is true for its case; the
 * first keeps the words it had before packages.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Character, CharacterData } from '@/types';
import { UnsupportedSystemSheet } from '../UnsupportedSystemSheet';

const character: Character = {
  id: 'char-1', userId: 'owner', name: 'Old Hero', gameSystem: 'tidewater-tales', campaignId: null, tokenImageUrl: null,
  data: { sections: [{ id: 'story', title: 'Story', type: 'text', value: 'Every word of it' }] } as CharacterData,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

const note = () => screen.getByRole('note').textContent;

describe('the line over a sheet of a system an older version had', () => {
  it('keeps its words for a character', () => {
    render(<UnsupportedSystemSheet character={character} reason="retired" />);
    expect(note()).toBe('This character was made for a game system CozyVTT no longer supports. Its data is kept; you can export or delete it.');
  });

  it('keeps its words for a template', () => {
    render(<UnsupportedSystemSheet character={character} reason="retired" isTemplate />);
    expect(note()).toBe('This template was made for a game system CozyVTT no longer supports. Its data is kept; you can delete it.');
  });

  it('is the one shown when no reason is given', () => {
    render(<UnsupportedSystemSheet character={character} />);
    expect(note()).toContain('no longer supports');
  });
});

describe('the line over a sheet of a package this server does not hold', () => {
  it('says the system is not installed here, or could not be loaded by the server, for a character', () => {
    render(<UnsupportedSystemSheet character={character} reason="notInstalled" />);
    expect(note()).toBe('This character was made for a game system that is not installed on this server, or that the server could not load. Its data is kept; you can export or delete it.');
    expect(screen.queryByText(/no longer supports/)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Try again/ })).toBeNull();
  });

  it('says the same for a template, with no Export', () => {
    render(<UnsupportedSystemSheet character={character} reason="notInstalled" isTemplate />);
    expect(note()).toBe('This template was made for a game system that is not installed on this server, or that the server could not load. Its data is kept; you can delete it.');
  });
});

describe('the line over a sheet of a package whose definition could not be loaded', () => {
  it('names the system, says its sheet could not be loaded, and offers to try again', async () => {
    const onRetry = vi.fn();
    render(<UnsupportedSystemSheet character={character} reason="unreadable" systemName="Brine & Bellows" onRetry={onRetry} />);
    expect(note()).toBe('The sheet of this character\'s game system, Brine & Bellows, could not be loaded, so its data is shown as stored and cannot be changed here. Nothing has been changed.');
    expect(screen.queryByText(/no longer supports/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /^Try again/ }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('says so without a name for a system the page has no name for, and for a template', () => {
    render(<UnsupportedSystemSheet character={character} reason="unreadable" isTemplate />);
    expect(note()).toBe('The sheet of this template\'s game system could not be loaded, so its data is shown as stored and cannot be changed here. Nothing has been changed.');
    expect(screen.queryByRole('button', { name: /^Try again/ })).toBeNull();
  });

  it('shows a name holding markup as text', () => {
    render(<UnsupportedSystemSheet character={character} reason="unreadable" systemName="<b>Bold</b>" />);
    expect(note()).toContain('<b>Bold</b>');
    expect(document.querySelector('b')).toBeNull();
  });
});

it('shows the data, read-only, in every case', () => {
  for (const reason of ['retired', 'notInstalled', 'unreadable'] as const) {
    const { unmount } = render(<UnsupportedSystemSheet character={character} reason={reason} />);
    expect(screen.getByText('Every word of it')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Edit|Save/ })).toBeNull();
    unmount();
  }
});

describe("the read-only sheet's own heading", () => {
  it('keeps "Flexible Character Sheet" for a system an older version had', () => {
    render(<UnsupportedSystemSheet character={character} reason="retired" />);
    expect(screen.getByText('Flexible Character Sheet')).toBeInTheDocument();
  });

  it('says read-only, not Flexible, for a package not installed or not loaded', () => {
    for (const reason of ['notInstalled', 'unreadable'] as const) {
      const { unmount } = render(<UnsupportedSystemSheet character={character} reason={reason} />);
      expect(screen.queryByText('Flexible Character Sheet')).toBeNull();
      expect(screen.getByText('Read-only')).toBeInTheDocument();
      unmount();
    }
  });
});


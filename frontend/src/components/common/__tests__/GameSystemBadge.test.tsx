/**
 * The game system badge, for every code it can be given: the systems this
 * build knows, none (a Flexible sheet), and a code it does not know, such as
 * the value of a system CozyVTT no longer supports.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import GameSystemBadge from '../GameSystemBadge';
import { GameSystem } from '@/types';
import { GAME_SYSTEM_SHORT_LABELS, UNSUPPORTED_SYSTEM_LABEL } from '@/constants/game-systems';
import { clearInstalledSystems, holdListedSystems } from '@/game-systems/installedSystems';
import { BUILT_IN_ROWS, EXAMPLE_ID, exampleRow } from '@/test/examplePackage';

beforeEach(() => clearInstalledSystems());

describe('GameSystemBadge', () => {
  it('shows each system by its short label', () => {
    for (const system of Object.values(GameSystem)) {
      const { unmount } = render(<GameSystemBadge gameSystem={system} />);
      expect(screen.getByText(GAME_SYSTEM_SHORT_LABELS[system])).toBeTruthy();
      unmount();
    }
  });

  it('shows Flexible for no system', () => {
    render(<GameSystemBadge gameSystem={null} />);
    expect(screen.getByText('Flexible')).toBeTruthy();
  });

  it('shows a code it does not know as Unsupported system, in the Flexible badge\'s colours', () => {
    render(<GameSystemBadge gameSystem={'MY_SYSTEM' as GameSystem} showFull />);
    expect(screen.queryByText('MY_SYSTEM')).toBeNull();
    const badge = screen.getByText(UNSUPPORTED_SYSTEM_LABEL);
    expect(badge.className).toContain('text-ink-muted');
  });

  it('shows an installed package by its short label and tint, its name in full on hover', () => {
    holdListedSystems([...BUILT_IN_ROWS, exampleRow({ tint: 'amber' })]);
    render(<GameSystemBadge gameSystem={EXAMPLE_ID} />);
    const badge = screen.getByText('B&B');
    expect(badge.className).toContain('text-warning-ink');
    expect(badge.className).toContain('bg-warning/10');
    expect(badge.getAttribute('title')).toBe('Brine & Bellows');
  });

  it('shows an installed package by its name in full when asked, plain where it names no tint', () => {
    holdListedSystems([exampleRow({ tint: null })]);
    render(<GameSystemBadge gameSystem={EXAMPLE_ID} showFull />);
    expect(screen.getByText('Brine & Bellows').className).toContain('text-ink-muted');
  });

  it('shows a package id the list lacks as Unsupported system, and the package once the list arrives', () => {
    holdListedSystems(BUILT_IN_ROWS);
    render(<GameSystemBadge gameSystem={EXAMPLE_ID} />);
    expect(screen.getByText(UNSUPPORTED_SYSTEM_LABEL)).toBeTruthy();
    expect(screen.queryByText(EXAMPLE_ID)).toBeNull();
    act(() => holdListedSystems([...BUILT_IN_ROWS, exampleRow()]));
    expect(screen.getByText('B&B')).toBeTruthy();
  });

  it('shows a package\'s name as text, whatever it holds', () => {
    holdListedSystems([exampleRow({ name: '<b>Bold</b>' })]);
    const { container } = render(<GameSystemBadge gameSystem={EXAMPLE_ID} />);
    expect(screen.getByText('<b>Bold</b>')).toBeTruthy();
    expect(container.querySelector('b')).toBeNull();
  });
});

/**
 * The token details card on its own: its close button. What it shows for
 * whom is driven through MapCanvas (MapCanvasInput.test.tsx, "the card a
 * hovered token shows", and MapCanvasTouch.test.tsx, the selection's card).
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { TokenLayer, TokenType, type Token } from '@/types';
import TokenDetailsCard from '../TokenDetailsCard';

const wolf = {
  id: 'tok-wolf', name: 'Dire Wolf', imageUrl: '', position: { x: 4, y: 19 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, type: TokenType.NPC, conditions: [], rotation: 0, controlledBy: null, characterId: null,
} as unknown as Token;

describe('TokenDetailsCard', () => {
  it('has no close button unless it is given something to close', () => {
    render(<TokenDetailsCard token={wolf} square={wolf.position} hp={null} cannotMove={null} />);

    expect(screen.getByText('Dire Wolf')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close details' })).toBeNull();
  });

  it("labels the hit points HP, or by an installed game system's own word where it is given one", () => {
    const hp = { current: 7, max: 12, temp: 0 };
    const { rerender } = render(<TokenDetailsCard token={wolf} square={wolf.position} hp={hp} cannotMove={null} />);
    expect(screen.getByText('HP')).toBeInTheDocument();
    rerender(<TokenDetailsCard token={wolf} square={wolf.position} hp={hp} hpLabel="Vigor" cannotMove={null} />);
    expect(screen.getByText('Vigor')).toHaveAttribute('title', 'Vigor');
    expect(screen.queryByText('HP')).toBeNull();
  });

  it("names the token's square beside its name, or how far it stands from the edges on a line of its own under it", () => {
    const { rerender } = render(<TokenDetailsCard token={wolf} square={wolf.position} hp={null} cannotMove={null} />);
    const name = () => screen.getByText('Dire Wolf');
    expect(name().parentElement).toHaveTextContent('Dire Wolf(4, 19)');

    rerender(<TokenDetailsCard token={wolf} square={wolf.position} standing="20 ft across, 76 ft down" hp={null} cannotMove={null} />);
    expect(name().parentElement).toHaveTextContent(/^Dire Wolf$/);
    expect(screen.getByText('20 ft across, 76 ft down')).toBeInTheDocument();
    expect(screen.queryByText('(4, 19)')).toBeNull();
  });

  it('closes on its close button', () => {
    const onClose = vi.fn();
    render(<TokenDetailsCard token={wolf} square={wolf.position} hp={null} cannotMove={null} onClose={onClose} />);

    fireEvent.click(screen.getByRole('button', { name: 'Close details' }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // It was 32 pixels square, and the card shows only after a finger's or a
  // pen's tap. jsdom cannot show a touch screen's size, so the classes are
  // what is checked.
  it('has a close button big enough for a finger, with its cross in the middle', () => {
    render(<TokenDetailsCard token={wolf} square={wolf.position} hp={null} cannotMove={null} onClose={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Close details' }).className.split(/\s+/))
      .toEqual(expect.arrayContaining(['touch-target', 'inline-flex', 'items-center', 'justify-center']));
  });

  // The compact layout's dock places it; elsewhere it keeps its corner.
  it('keeps the map’s bottom left corner unless docked, and the dock’s width when docked', () => {
    const { rerender } = render(<TokenDetailsCard token={wolf} square={wolf.position} hp={null} cannotMove={null} />);
    const card = () => screen.getByText('Dire Wolf').closest('.glass-panel')!.className.split(/\s+/);
    expect(card()).toEqual(expect.arrayContaining(['absolute', 'bottom-4', 'left-4', 'w-88', 'max-w-[calc(100%-2rem)]']));

    rerender(<TokenDetailsCard token={wolf} square={wolf.position} hp={null} cannotMove={null} docked />);
    expect(card()).toEqual(expect.arrayContaining(['relative', 'w-full', 'sm:w-88']));
    expect(card()).not.toEqual(expect.arrayContaining(['absolute']));
  });

  // Beside the AoE panel the dock can be 240 pixels wide: the place cut the
  // name to its first letter there.
  it('gives the name a line of its own in a low dock, then its place', () => {
    render(<TokenDetailsCard token={wolf} square={wolf.position} hp={null} cannotMove={null} docked low />);
    const name = screen.getByText('Dire Wolf');
    const lines = name.closest('.flex-1')!;
    const place = within(lines as HTMLElement).getByText(`(${wolf.position.x}, ${wolf.position.y})`);
    expect(name.parentElement).not.toContainElement(place);
    const text = lines.textContent!;
    expect(text.indexOf('Dire Wolf')).toBeLessThan(text.indexOf(place.textContent!));
    // The picture is small until the dock has room for the large one.
    expect(screen.getByText('D').className.split(/\s+/)).toEqual(expect.arrayContaining(['w-10', 'h-10', '@min-[20rem]/dock:w-18', '@min-[20rem]/dock:h-18']));
  });

  // "Carried 0 ft (0 sq)" broke onto two lines, and pushed the place it is
  // leaving out of the card.
  it('says how far a held token has come in place of where it stands, on one line, without the picture in a narrow dock', () => {
    const carried = <span>Carried 15 ft (3 sq)</span>;
    const { rerender } = render(<TokenDetailsCard token={wolf} square={wolf.position} hp={null} cannotMove={null} docked low carried={carried} />);
    expect(screen.getByText('Carried 15 ft (3 sq)').parentElement!.className.split(' ')).toContain('truncate');
    expect(screen.queryByText(`(${wolf.position.x}, ${wolf.position.y})`)).toBeNull();
    expect(screen.getByText('D').className.split(/\s+/)).toEqual(expect.arrayContaining(['hidden', '@min-[20rem]/dock:flex', 'w-10']));

    rerender(<TokenDetailsCard token={wolf} square={wolf.position} standing="20 ft across, 76 ft down" hp={null} cannotMove={null} docked low carried={carried} />);
    expect(screen.queryByText('20 ft across, 76 ft down')).toBeNull();
  });
});

/**
 * The stat block a creature is shown in, by the game system it is read as:
 * the one its label names where the page holds it, the campaign's
 * otherwise.
 *
 * - A creature of an installed package with a `creatures` block shows that
 *   block's sections, its hit points under the package's name for them, the
 *   lists the package names under its titles, and its notes; never the AC,
 *   speed, rating or six scores every stat block keeps, which hold neutral
 *   values for it. Its roll buttons roll where the host has a table.
 * - Its values may be from before the package was last updated: one out of
 *   its part's bounds reads as none, and nothing throws.
 * - A stat block naming a package the page does not hold shows a notice, its
 *   lists and its notes, and none of the envelope's numbers.
 * - A 5E creature keeps its 5E stat block in a campaign of another system.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import StatBlockViewer from '../StatBlockViewer';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import type { NpcStatBlock } from '@/types';

const NEUTRAL = { ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };

const crab = (values: unknown, extra: Partial<NpcStatBlock> = {}): NpcStatBlock => ({
  ...NEUTRAL,
  gameSystem: EXAMPLE_ID,
  hpMax: 10,
  values: values as Record<string, unknown>,
  traits: [{ name: 'Sidestep', description: 'Moves sideways through the shallows.' }],
  actions: [{ name: 'Pinch', description: 'A claw closes on a hand.' }],
  reactions: [{ name: 'Burrow', description: 'Not a list this game uses.' }],
  notes: 'Lives under the north pier.',
  ...extra,
});

const FILLED = { grit: 60, knack: 45, nerve: 50, knacks: [{ id: 'a', knack_name: 'Climb', value: 70 }] };

function hold(): void {
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage())).toBe(true);
}

afterEach(() => clearInstalledSystems());

describe("a package creature's stat block", () => {
  it("shows its sections, its hit points by the package's name, its lists under the package's titles and its notes", () => {
    hold();
    const { container } = render(<StatBlockViewer statBlock={crab(FILLED)} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} />);
    const text = container.textContent ?? '';
    expect(screen.getByRole('region', { name: 'Makings' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Knacks' })).toBeTruthy();
    expect(screen.getByText('Grit')).toBeTruthy();
    expect(screen.getByText('60')).toBeTruthy();
    // Quickness, floor(knack / 10).
    expect(screen.getByText('Quickness')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
    expect(screen.getByText('Climb')).toBeTruthy();
    // floor((grit + nerve) / 10) is 11, worked out over the stored 10.
    expect(text).toContain('Stamina 11');
    expect(screen.getByRole('region', { name: 'Habits' }).textContent).toContain('Sidestep');
    expect(screen.getByRole('region', { name: 'Attacks' }).textContent).toContain('Pinch');
    expect(text).not.toContain('Burrow');
    expect(text).toContain('Lives under the north pier.');
  });

  it('shows none of the envelope: no AC, speed, rating or six scores', () => {
    hold();
    const { container } = render(<StatBlockViewer statBlock={crab(FILLED, { challengeRating: '1' })} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} />);
    const text = container.textContent ?? '';
    for (const word of ['AC', 'Speed', 'CR', 'STR', 'DEX', 'CHA']) expect(text).not.toMatch(new RegExp(`\\b${word}\\b`));
    expect(screen.queryByText('10')).toBeNull();
  });

  it("gives its rolls buttons where the host can roll, with the target in the roll's name", () => {
    hold();
    const onRoll = vi.fn();
    render(<StatBlockViewer statBlock={crab(FILLED)} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} onRoll={onRoll} />);
    fireEvent.click(screen.getByRole('button', { name: 'Roll Grit' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d100', 'Grit — target: 60');
    fireEvent.click(screen.getByRole('button', { name: 'Roll Climb' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d100', 'Climb — target: 70');
  });

  it('has no roll buttons where the host has no table', () => {
    hold();
    render(<StatBlockViewer statBlock={crab(FILLED)} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} />);
    expect(screen.queryByRole('button', { name: /^Roll / })).toBeNull();
  });

  it("reads a value out of its part's bounds, or of the wrong kind, as none, and never throws", () => {
    hold();
    const odd = { grit: 400, knack: 'lots', nerve: { deep: true }, knacks: [{ id: 'a', knack_name: 7, value: -5 }, 'not a row', null] };
    const { container } = render(<StatBlockViewer statBlock={crab(odd)} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} onRoll={vi.fn()} />);
    // Grit 400 is past its 300: Stamina comes to nothing, and the stored maximum is shown.
    expect(container.textContent).toContain('Stamina 10');
    expect(screen.getByRole('button', { name: 'Roll Grit' })).toBeTruthy();
    for (const values of [undefined, null, 7, 'grit', [1, 2], { knacks: 'many' }]) {
      expect(() => render(<StatBlockViewer statBlock={crab(values)} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} onRoll={vi.fn()} />)).not.toThrow();
    }
  });
});

describe('a stat block naming a package the page does not hold', () => {
  it('shows a notice, its lists and its notes, and none of the envelope as numbers', () => {
    const { container } = render(<StatBlockViewer statBlock={crab(FILLED)} tokenName="Dock Crab" gameSystem="FIFTH_EDITION" />);
    const text = container.textContent ?? '';
    expect(screen.getByRole('status').textContent).toBe(
      `This creature was made for ${EXAMPLE_ID}, which is not installed here. Its numbers are kept, and show again once that game system is installed.`,
    );
    expect(screen.getByRole('region', { name: 'Traits' }).textContent).toContain('Sidestep');
    expect(screen.getByRole('region', { name: 'Reactions' }).textContent).toContain('Burrow');
    expect(text).toContain('Lives under the north pier.');
    expect(text).not.toMatch(/\d/);
  });

  it('says it is loading the game system while the page lists it and waits for its definition, then shows the creature', () => {
    holdListedSystems([exampleRow()]);
    const { container } = render(<StatBlockViewer statBlock={crab(FILLED)} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} />);
    expect(screen.getByRole('status').textContent).toBe('Loading game system…');
    expect(container.textContent).not.toMatch(/\d/);
    act(() => { holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage()); });
    expect(screen.getByRole('region', { name: 'Makings' })).toBeTruthy();
  });
});

describe('a stat block labelled with another system', () => {
  const fifth: NpcStatBlock = {
    ac: 13, speed: '30 ft.', hpMax: 11, challengeRating: '1/2', gameSystem: 'FIFTH_EDITION',
    abilities: { str: 10, dex: 14, con: 12, int: 6, wis: 10, cha: 6 },
  };

  it.each([
    ['a Horror d100 campaign', 'HORROR_D100'],
    ['a Fantasy d20 campaign', 'FANTASY_D20'],
    ['a campaign with no system', null],
  ])('shows a 5E creature as 5E in %s', (_case, campaignSystem) => {
    const { container: inCampaign } = render(<StatBlockViewer statBlock={fifth} tokenName="Reed Lurker" gameSystem={campaignSystem} />);
    const { container: inFifth } = render(<StatBlockViewer statBlock={fifth} tokenName="Reed Lurker" gameSystem="FIFTH_EDITION" />);
    expect(inCampaign.innerHTML).toBe(inFifth.innerHTML);
  });

  it("shows a 5E creature as 5E in a package's campaign", () => {
    hold();
    const { container: inCampaign } = render(<StatBlockViewer statBlock={fifth} tokenName="Reed Lurker" gameSystem={EXAMPLE_ID} />);
    const { container: inFifth } = render(<StatBlockViewer statBlock={fifth} tokenName="Reed Lurker" gameSystem="FIFTH_EDITION" />);
    expect(inCampaign.innerHTML).toBe(inFifth.innerHTML);
    expect(screen.queryByRole('region', { name: 'Makings' })).toBeNull();
  });

  it('shows an unlabelled stat block as the campaign\'s system does', () => {
    const { container: unlabelled } = render(<StatBlockViewer statBlock={{ ...fifth, gameSystem: undefined }} tokenName="Reed Lurker" gameSystem="HORROR_D100" />);
    const { container: horror } = render(<StatBlockViewer statBlock={{ ...fifth, gameSystem: 'HORROR_D100' }} tokenName="Reed Lurker" gameSystem="HORROR_D100" />);
    expect(unlabelled.innerHTML).toBe(horror.innerHTML);
  });
});

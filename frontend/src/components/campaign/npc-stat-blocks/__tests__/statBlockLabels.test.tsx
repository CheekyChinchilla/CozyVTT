/**
 * Each label of a creature's stat block belongs to the box under it, in
 * every game system: a click on it goes to the box.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { labelsWithNoBox } from '@/test/labels';
import type { NpcStatBlock } from '@/types';
import StatBlockEditor from '../StatBlockEditor';
import { blankStatBlock } from '../creatureModel';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gm', platformRole: 'USER' }, authenticated: true }) }));
vi.mock('@/services/api', () => {
  const client = { getGameSystemDefinition: () => new Promise(() => undefined), listGameSystems: () => Promise.resolve([]) };
  return { api: client, default: client };
});

const block: NpcStatBlock = { ac: 12, hpMax: 9, speed: '30 ft.', abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 } };

const edit = (statBlock: NpcStatBlock, gameSystem: string | null) => render(
  <QueryClientProvider client={new QueryClient()}>
    <StatBlockEditor statBlock={statBlock} onChange={() => undefined} gameSystem={gameSystem} />
  </QueryClientProvider>,
);

afterEach(() => clearInstalledSystems());

describe('the labels of a stat block', () => {
  it.each([
    ['FIFTH_EDITION', 'DEX', 'DEX'],
    ['HORROR_D100', 'DEX', 'DEX'],
    ['FANTASY_D20', 'dex', 'dex modifier'],
    [null, 'DEX', 'DEX'],
  ])('each belong to a box in %s', async (gameSystem, label, box) => {
    edit(block, gameSystem);
    await userEvent.click(screen.getByText(label));
    expect(screen.getByRole('spinbutton', { name: box })).toHaveFocus();
    for (const closed of screen.getAllByRole('button').filter((button) => button.getAttribute('aria-expanded') === 'false')) await userEvent.click(closed);
    expect(labelsWithNoBox()).toEqual([]);
  });

  it('each belong to a box in an installed game system', () => {
    holdListedSystems([exampleRow()]);
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage())).toBe(true);
    edit(blankStatBlock(EXAMPLE_ID), EXAMPLE_ID);
    expect(document.querySelectorAll('label').length).toBeGreaterThan(0);
    expect(labelsWithNoBox()).toEqual([]);
  });
});

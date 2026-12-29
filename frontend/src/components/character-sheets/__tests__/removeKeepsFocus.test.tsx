/**
 * Removing an entry of a tabbed sheet keeps the keyboard in its list, on every
 * tab of every sheet: on the same button of the next entry, or else of the one
 * before, or else on the list's own Add, or its heading. A sheet's tabs are
 * the buttons of the panel every list is in, and the last entry of a list left
 * the keyboard on nothing.
 */
import type { ReactElement } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Character } from '@/types';
import { useFocusAfterRemove } from '@/hooks/useFocusAfterRemove';
import { FifthEditionCharacterEditor } from '../fifth-edition/FifthEditionCharacterEditor';
import { FantasyD20CharacterEditor } from '../fantasy-d20/FantasyD20CharacterEditor';
import { HorrorD100CharacterEditor } from '../horror-d100/HorrorD100CharacterEditor';
import fifthSheet from './storedSheets/5e.json';
import fantasySheet from './storedSheets/fantasy-d20.json';
import horrorSheet from './storedSheets/horror-d100.json';

vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

function AppShell({ children }: { children: ReactElement }) {
  useFocusAfterRemove();
  return children;
}

const character = (gameSystem: string, data: object) =>
  ({ id: 'c', userId: 'u', name: 'Aldra', gameSystem, campaignId: null, data: structuredClone(data) }) as unknown as Character;
const callbacks = { onSave: async () => {}, onCancel: () => {} };

/** The stored horror sheet has a skill of every kind: these are enough of them here. */
const fewSkills = {
  ...horrorSheet,
  skills: { ...Object.fromEntries(Object.entries(horrorSheet.skills).filter(([, skill]) => !Array.isArray(skill))), firearm: horrorSheet.skills.firearm, knowledge: horrorSheet.skills.knowledge, own: horrorSheet.skills.own },
};

/** Each sheet's tabs that hold a list, with the Add the keyboard is on after the last entry of each, from the last list up. */
const TABS: { sheet: string; tab: string; draw: () => ReactElement; adds: string[] }[] = [
  ...[
    { tab: 'Stats & Skills', adds: ['+ Add Skill'] },
    { tab: 'Combat', adds: ['Add Damage Roll: name 3092', 'Add property to name 3092', '+ Add Attack', '+ Add Hit Die'] },
    { tab: 'Spells', adds: ['+ Add Spell'] },
    { tab: 'Inventory', adds: ['+ Add Item'] },
    { tab: 'Features', adds: ['+ Add Feature'] },
  ].map((one) => ({ sheet: '5E', draw: () => <FifthEditionCharacterEditor character={character('FIFTH_EDITION', fifthSheet)} {...callbacks} />, ...one })),
  ...[
    { tab: 'Stats & Skills', adds: ['Add Lore'] },
    { tab: 'Combat', adds: ['Add Strike'] },
    { tab: 'Spells', adds: ['Add Ritual', 'Add Innate Spell', 'Add Focus Spell', 'Add Spell', 'Add Cantrip'] },
    { tab: 'Inventory', adds: ['Add Item'] },
    { tab: 'Feats & Features', adds: [...['Bonus', 'General', 'Skill', 'Class', 'Ancestry & Heritage'].map((kind) => `Add Feat: ${kind} Feats`), 'Add Feature'] },
  ].map((one) => ({ sheet: 'Fantasy d20', draw: () => <FantasyD20CharacterEditor character={character('FANTASY_D20', fantasySheet)} {...callbacks} />, ...one })),
  ...[
    { tab: 'Skills', adds: ['Add Skill', 'Add Mental skill', 'Add Combat skill'] },
    { tab: 'Combat', adds: ['Add Armor', 'Add Weapon'] },
    { tab: 'Possessions', adds: ['Add Contact'] },
    { tab: 'Story', adds: ['Add Note'] },
  ].map((one) => ({ sheet: 'Horror d100', draw: () => <HorrorD100CharacterEditor character={character('HORROR_D100', fewSkills)} {...callbacks} />, ...one })),
];

const nameOf = (el: Element | null) => (el?.getAttribute('aria-label') ?? el?.textContent ?? '').trim();
const removes = () => within(screen.getByRole('tabpanel')).queryAllByRole('button', { name: /^(remove|delete)\b/i });

describe('removing every entry of a sheet, the last first', () => {
  it.each(TABS)('$sheet, $tab: stays in each list to its end', async ({ tab, draw, adds }) => {
    render(<AppShell>{draw()}</AppShell>);
    fireEvent.click(screen.getByRole('tab', { name: tab }));
    const reached: string[] = [];
    for (let left = removes(); left.length > 0; left = removes()) {
      const pressed = left[left.length - 1];
      const before = left[left.length - 2];
      pressed.focus();
      fireEvent.click(pressed);
      await waitFor(() => expect(document.body).not.toHaveFocus());
      expect(pressed).not.toBeInTheDocument();
      // The same button of the entry before, or the end of this list.
      if (document.activeElement !== before) reached.push(nameOf(document.activeElement));
    }
    expect(reached).toEqual(adds);
  });
});

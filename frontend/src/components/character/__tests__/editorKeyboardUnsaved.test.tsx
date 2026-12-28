/**
 * A change made with the keyboard is an unsaved change.
 *
 * The 5E, Fantasy d20 and Horror d100 editors counted changes only once
 * something had been typed or pressed with the pointer. A button pressed with
 * Enter or Space changed the sheet and was not counted, so Escape closed the
 * editor without asking and the change was lost.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CharacterSheetEditorModal from '../CharacterSheetEditorModal';
import { fantasyD20Character } from '@/components/character-sheets/fantasy-d20/__tests__/fantasyD20Fixture';
import { fifthEditionCharacter } from '@/components/character-sheets/fifth-edition/__tests__/fifthEditionFixture';
import { horrorD100Character } from '@/components/character-sheets/horror-d100/__tests__/sheetFixture';
import type { Character } from '@/types';
import { waitForDialogFocus } from '@/test/dialogFocus';

vi.mock('@/hooks/queries', () => ({
  useServerConfigQuery: () => ({ data: undefined }),
}));
vi.mock('@/contexts/ToastContext', () => ({
  useToast: () => ({ showToast: vi.fn() }),
}));
vi.mock('@/services/api', () => ({
  api: { updateCharacter: vi.fn() },
}));

const flexible = { ...fantasyD20Character(), gameSystem: null, data: { sections: [] } } as Character;

/** Presses `key` on a control as the keyboard does: with no pointer event before the click it makes. */
async function press(control: HTMLElement, key: '{Enter}' | ' ') {
  control.focus();
  expect(control).toHaveFocus();
  await userEvent.keyboard(key);
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });

const colour = (name: string) => async () => {
  await press(screen.getByTitle('Change theme color'), '{Enter}');
  await press(button(name), '{Enter}');
};
const onTab = async (name: RegExp) => { await press(screen.getByRole('tab', { name }), '{Enter}'); };

const changes: { system: string; what: string; character: () => Character; change: () => Promise<void> }[] = [
  { system: '5E', what: 'a colour', character: fifthEditionCharacter, change: colour('Royal Blue') },
  {
    system: '5E', what: 'an attack added', character: fifthEditionCharacter,
    change: async () => { await onTab(/Combat/); await press(button(/Add Attack/), '{Enter}'); },
  },
  { system: 'Fantasy d20', what: 'a colour', character: fantasyD20Character, change: colour('Golden') },
  { system: 'Fantasy d20', what: 'a lore added', character: fantasyD20Character, change: () => press(button(/Add Lore/), '{Enter}') },
  { system: 'Horror d100', what: 'a colour', character: horrorD100Character, change: colour('Noir Shadow') },
  {
    system: 'Horror d100', what: 'a skill ticked', character: horrorD100Character,
    change: async () => { await onTab(/Skills/); await press(screen.getAllByRole('checkbox')[0], ' '); },
  },
  {
    system: 'Flexible', what: 'a section added', character: () => flexible,
    change: async () => { await press(button(/Add Section/), '{Enter}'); await press(button(/Attributes/), '{Enter}'); },
  },
];

describe('leaving a sheet changed with the keyboard alone', () => {
  it.each(changes)('asks about $what on a $system sheet', async ({ character, change }) => {
    const onClose = vi.fn();
    render(<CharacterSheetEditorModal character={character()} onClose={onClose} />);
    await waitForDialogFocus();

    await change();
    await userEvent.keyboard('{Escape}');

    expect(screen.getByText('Discard Changes?')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('leaving a sheet whose stored numbers the editor corrects as it opens', () => {
  const drifted = (made: Character, block: 'stats' | 'attributes', part: string): Character => {
    const data = JSON.parse(JSON.stringify(made.data)) as Record<string, Record<string, unknown>>;
    return { ...made, data: { ...data, [block]: { ...data[block], [part]: { score: 18, modifier: -2 } }, themeColor: '#abc' } } as unknown as Character;
  };

  it.each([
    { system: '5E', character: () => drifted(fifthEditionCharacter(), 'stats', 'strength') },
    { system: 'Fantasy d20', character: () => drifted(fantasyD20Character(), 'attributes', 'wisdom') },
  ])('does not ask on a $system sheet that nobody changed', async ({ character }) => {
    const onClose = vi.fn();
    render(<CharacterSheetEditorModal character={character()} onClose={onClose} />);
    await waitForDialogFocus();

    await onTab(/Combat/);
    await userEvent.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalled();
  });
});

/**
 * A feature's or a feat's text is never lost by opening and saving a sheet.
 *
 * The 5E and Fantasy d20 editors leave out a feature row with no name when
 * they save. One whose description held text went the same way: typed before
 * the name, or left under a name that had been cleared, the text was gone
 * with nothing said. Save now asks for the name. A Fantasy d20 feat's two
 * texts, `notes` and `description`, become one that holds both.
 */
import type { FC } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Character, CharacterData } from '@/types';
import { FifthEditionCharacterEditor } from '../fifth-edition/FifthEditionCharacterEditor';
import { FantasyD20CharacterEditor } from '../fantasy-d20/FantasyD20CharacterEditor';
import { fifthEditionCharacter } from '../fifth-edition/__tests__/fifthEditionFixture';
import { fantasyD20Character } from '../fantasy-d20/__tests__/fantasyD20Fixture';

vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

interface Case {
  editor: string;
  Editor: FC<{ character: Character; onSave: (data: CharacterData) => Promise<void>; onCancel: () => void }>;
  sheet: (features: unknown) => Character;
  field: 'featuresAndTraits' | 'classFeatures';
  tab: string;
  box: string;
  ask: string;
}
const CASES: Case[] = [
  {
    editor: '5E', Editor: FifthEditionCharacterEditor, sheet: (featuresAndTraits) => fifthEditionCharacter({ featuresAndTraits }),
    field: 'featuresAndTraits', tab: 'Features', box: 'Feature', ask: 'Name this feature, or remove it',
  },
  {
    editor: 'Fantasy d20', Editor: FantasyD20CharacterEditor, sheet: (classFeatures) => fantasyD20Character({ classFeatures }),
    field: 'classFeatures', tab: 'Feats & Features', box: 'Class feature', ask: 'Name this class feature, or remove it',
  },
];

function open({ Editor }: Pick<Case, 'Editor'>, character: Character) {
  const onSave = vi.fn<(data: CharacterData) => Promise<void>>().mockResolvedValue(undefined);
  render(<Editor character={character} onSave={onSave} onCancel={vi.fn()} />);
  return onSave;
}
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const kept = async (onSave: ReturnType<typeof open>, field: string): Promise<unknown> => {
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  return (onSave.mock.calls[0][0] as Record<string, unknown>)[field];
};

describe.each(CASES)('a feature in the $editor editor', (entry) => {
  const { sheet, field, tab, box, ask } = entry;
  const toTab = () => fireEvent.click(screen.getByRole('tab', { name: tab }));

  it('whose description was typed before its name is asked to be named, and saved with both', async () => {
    const onSave = open(entry, sheet([]));
    toTab();
    fireEvent.click(screen.getByRole('button', { name: /Add Feature/ }));
    type(`${box} 1 description`, 'Typed before the name.');
    fireEvent.click(screen.getAllByRole('tab')[0]);
    save();
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(ask);
    expect(screen.getByLabelText(`${box} 1 name`)).toBeInvalid();
    expect(screen.getByLabelText(`${box} 1 description`)).toHaveValue('Typed before the name.');

    type(`${box} 1 name`, 'Second Wind');
    save();
    expect(await kept(onSave, field)).toEqual([{ name: 'Second Wind', description: 'Typed before the name.' }]);
  });

  it('whose name was cleared keeps its text', () => {
    const onSave = open(entry, sheet([{ name: 'Second Wind', description: 'Regain hit points.' }]));
    toTab();
    type(`${box} 1 name`, ' ');
    save();
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByLabelText(`${box} 1 description`)).toHaveValue('Regain hit points.');
  });

  it('left wholly blank is still left out', async () => {
    const onSave = open(entry, sheet([{ name: 'Darkvision', description: '' }]));
    toTab();
    fireEvent.click(screen.getByRole('button', { name: /Add Feature/ }));
    save();
    expect(await kept(onSave, field)).toEqual([{ name: 'Darkvision', description: '' }]);
  });

  it('stored with text and no name is shown', () => {
    open(entry, sheet([{ name: 'Darkvision', description: '' }, { description: 'From an old sheet.' }]));
    toTab();
    expect(screen.getByLabelText(`${box} 2 description`)).toHaveValue('From an old sheet.');
  });
});

it('shows a 5E feature with no name from the field older templates wrote, too', () => {
  open(CASES[0], fifthEditionCharacter({ featuresAndTraits: ['Mine'], features: [{ name: '', description: 'Theirs.' }] }));
  fireEvent.click(screen.getByRole('tab', { name: 'Features' }));
  expect(screen.getByLabelText('Feature 2 description')).toHaveValue('Theirs.');
});

describe('a Fantasy d20 feat with either text, both or neither', () => {
  const CATEGORIES = ['ancestryAndHeritage', 'class', 'skill', 'general', 'bonus'];
  const stored = [
    { name: 'Both', level: 1, description: 'Its description.', notes: 'Its notes.' },
    { name: 'Notes only', level: 2, notes: 'Only notes.' },
    { name: 'Notes beside an empty box', level: 3, description: '', notes: 'More notes.' },
    { name: 'Description only', level: 4, description: 'Only a description.' },
    { name: 'Neither', level: 5 },
  ];

  it('keeps every word of both, in every category', async () => {
    const onSave = open(CASES[1], fantasyD20Character({ feats: Object.fromEntries(CATEGORIES.map((key) => [key, stored])) }));
    save();
    const feats = await kept(onSave, 'feats');
    const now = [
      { name: 'Both', level: 1, description: 'Its description.\n\nIts notes.' },
      { name: 'Notes only', level: 2, description: 'Only notes.' },
      { name: 'Notes beside an empty box', level: 3, description: 'More notes.' },
      { name: 'Description only', level: 4, description: 'Only a description.' },
      { name: 'Neither', level: 5 },
    ];
    expect(feats).toEqual(Object.fromEntries(CATEGORIES.map((key) => [key, now])));
  });
});

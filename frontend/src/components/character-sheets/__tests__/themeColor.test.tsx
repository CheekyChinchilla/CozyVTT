/**
 * The custom header colour on each editable sheet.
 *
 * The server accepts a preset name or a six-digit `#rrggbb` colour. The hex box
 * let anything from `#` to six digits through, so `#fff`, a colour any browser
 * understands, was sent as typed and the whole save was refused. A stored
 * three-digit colour also opened as the default preset and was saved over.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FifthEditionCharacterEditor } from '../fifth-edition/FifthEditionCharacterEditor';
import { FantasyD20CharacterEditor } from '../fantasy-d20/FantasyD20CharacterEditor';
import { HorrorD100CharacterEditor } from '../horror-d100/HorrorD100CharacterEditor';
import { fantasyD20Character } from '../fantasy-d20/__tests__/fantasyD20Fixture';
import { horrorD100Character } from '../horror-d100/__tests__/sheetFixture';
import type { Character, CharacterData } from '../../../types';
import { COLOR_PRESETS as FIVE_E_PRESETS } from '../fifth-edition/colorPresets';
import { COLOR_PRESETS as FANTASY_D20_PRESETS } from '../fantasy-d20/colorPresets';
import { COLOR_PRESETS as HORROR_D100_PRESETS } from '../horror-d100/colorPresets';
import { expectFolds } from '@/test/foldingHeading';

vi.mock('@/hooks/queries', () => ({
  useServerConfigQuery: () => ({ data: undefined }),
}));

const ability = { score: 10, modifier: 0 };

function fifthEditionCharacter(overrides: Record<string, unknown> = {}): Character {
  return {
    id: 'char-1',
    userId: 'user-1',
    name: 'Aldra',
    gameSystem: 'FIFTH_EDITION',
    campaignId: null,
    tokenImageUrl: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    data: {
      characterName: 'Aldra',
      class: 'Fighter',
      level: 1,
      race: 'Human',
      proficiencyBonus: 2,
      stats: {
        strength: ability, dexterity: ability, constitution: ability,
        intelligence: ability, wisdom: ability, charisma: ability,
      },
      ...overrides,
    },
  } as unknown as Character;
}

type EditorProps = {
  character: Character;
  onSave: (data: CharacterData, showToast?: boolean, tokenImageUrl?: string) => Promise<void>;
  onCancel: () => void;
  onDirtyChange?: (dirty: boolean) => void;
};

const EDITORS: { system: string; Editor: React.FC<EditorProps>; character: (o?: Record<string, unknown>) => Character }[] = [
  { system: '5E', Editor: FifthEditionCharacterEditor, character: fifthEditionCharacter },
  { system: 'Fantasy d20', Editor: FantasyD20CharacterEditor, character: fantasyD20Character },
  { system: 'Horror d100', Editor: HorrorD100CharacterEditor, character: horrorD100Character },
];

function open({ Editor, character }: (typeof EDITORS)[number], sheet: Record<string, unknown> = {}) {
  const onSave = vi.fn<EditorProps['onSave']>().mockResolvedValue(undefined);
  render(<Editor character={character(sheet)} onSave={onSave} onCancel={vi.fn()} />);
  fireEvent.click(screen.getByTitle('Change theme color'));
  return onSave;
}

const hexBox = () => screen.getByLabelText('Custom colour hex code') as HTMLInputElement;
const savedColour = (onSave: ReturnType<typeof open>) =>
  (onSave.mock.calls[0][0] as unknown as { themeColor?: string }).themeColor;

describe.each(EDITORS)('$system custom colour', (entry) => {
  it('saves a three-digit colour as the six-digit form the server accepts', async () => {
    const onSave = open(entry);
    fireEvent.change(hexBox(), { target: { value: '#fff' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(savedColour(onSave)).toBe('#ffffff');
  });

  it('refuses an unfinished colour with a message, and does not save', async () => {
    const onSave = open(entry);
    fireEvent.change(hexBox(), { target: { value: '#12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/#rgb or #rrggbb/);
    expect(hexBox()).toHaveAttribute('aria-invalid', 'true');
    expect(hexBox()).toHaveAccessibleDescription(/#rgb or #rrggbb/);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('opens a stored three-digit colour as that colour', async () => {
    const onSave = open(entry, { themeColor: '#abc' });
    expect(hexBox().value).toBe('#aabbcc');

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(savedColour(onSave)).toBe('#aabbcc');
  });
});

/** A preset name no list offers, as a sheet saved under an older list holds. */
const UNLISTED = 'Retired Preset';

const PRESETS: Record<string, readonly { name: string }[]> = {
  '5E': FIVE_E_PRESETS,
  'Fantasy d20': FANTASY_D20_PRESETS,
  'Horror d100': HORROR_D100_PRESETS,
};

async function save(onSave: ReturnType<typeof open>) {
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  return savedColour(onSave);
}

describe.each(EDITORS)('$system colour stored under a name its list does not have', (entry) => {
  it('is saved back as it was when no colour is picked', async () => {
    expect(await save(open(entry, { themeColor: UNLISTED }))).toBe(UNLISTED);
  });

  it('gives way to a preset that is picked, the first one included', async () => {
    const [first, second] = PRESETS[entry.system];
    const onSave = open(entry, { themeColor: UNLISTED });
    fireEvent.click(screen.getByRole('button', { name: second.name }));
    fireEvent.click(screen.getByTitle('Change theme color'));
    fireEvent.click(screen.getByRole('button', { name: first.name }));
    expect(await save(onSave)).toBe(first.name);
  });

  it('gives way to a custom colour that is typed', async () => {
    const onSave = open(entry, { themeColor: UNLISTED });
    fireEvent.change(hexBox(), { target: { value: '#336699' } });
    expect(await save(onSave)).toBe('#336699');
  });

  // A value the server would refuse (stored before colours were checked)
  // is not kept: sent back, it would have the whole save refused.
  it('is not kept when the server would refuse it, and the first preset is saved', async () => {
    expect(await save(open(entry, { themeColor: '9 lives; url(x)' }))).toBe(PRESETS[entry.system][0].name);
  });

  it('counts as no change on opening', () => {
    const onDirtyChange = vi.fn();
    const { Editor, character } = entry;
    const { container } = render(<Editor character={character({ themeColor: UNLISTED })} onSave={vi.fn()} onCancel={vi.fn()} onDirtyChange={onDirtyChange} />);
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);
    expect(container.textContent).not.toContain(UNLISTED);
  });
});

describe.each(EDITORS)('$system theme colour button', ({ Editor, character }) => {
  it('says whether the colours are open', async () => {
    render(<Editor character={character()} onSave={vi.fn()} onCancel={vi.fn()} />);
    await expectFolds(() => screen.getByTitle('Change theme color'), hexBox, false);
  });
});

describe.each(EDITORS)('$system theme colour presets', (entry) => {
  it('say which colour is picked, and none once a colour is typed', () => {
    const [first, second] = PRESETS[entry.system];
    open(entry, { themeColor: second.name });
    const preset = (name: string) => screen.getByRole('button', { name });
    expect(preset(second.name)).toHaveAttribute('aria-pressed', 'true');
    expect(preset(first.name)).toHaveAttribute('aria-pressed', 'false');

    fireEvent.change(hexBox(), { target: { value: '#336699' } });
    expect(preset(second.name)).toHaveAttribute('aria-pressed', 'false');
  });
});

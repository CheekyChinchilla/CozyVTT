/**
 * The 5E editor holds a sheet to what the server stores.
 *
 * It let a player clear Race or Class, lower Armor Class or maximum hit points
 * to 0, type any custom skill bonus, give an attack more properties or longer
 * damage text than a sheet keeps, and push the spell save DC below 1. The
 * server refused each save, and when the box was on another tab the player was
 * left looking for it. The boxes now stop where the server does, and Save
 * names what typing cannot prevent and opens the tab it is on.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FifthEditionCharacterEditor } from '../FifthEditionCharacterEditor';
import { FIFTH_EDITION_SHEET, fifthEditionCharacter } from './fifthEditionFixture';
import { FIFTH_EDITION_WEAPON_PROPERTIES_MAX, SHEET_SHORT_TEXT_MAX } from '@/constants/sheetLimits';

vi.mock('@/hooks/queries', () => ({
  useServerConfigQuery: () => ({ data: undefined }),
}));

const stats = FIFTH_EDITION_SHEET.stats as Record<string, { score: number; modifier: number }>;

function open(overrides: Record<string, unknown> = {}) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(<FifthEditionCharacterEditor character={fifthEditionCharacter(overrides)} onSave={onSave} onCancel={vi.fn()} />);
  return onSave;
}
const tab = (name: RegExp) => fireEvent.click(screen.getByRole('tab', { name }));
const pressSave = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));
const shownTab = () => screen.getAllByRole('tab').find((b) => b.getAttribute('aria-selected') === 'true')?.textContent;
const spear = { name: 'Spear', attackBonus: 2, damageRoll: '1d6', damageType: 'piercing', range: 20, properties: [] as string[] };

describe('the boxes', () => {
  it('stop Armor Class and maximum hit points at 1', () => {
    open();
    tab(/Combat/);
    expect(screen.getByLabelText('Armor Class')).toHaveAttribute('min', '1');
    expect(screen.getByLabelText('Maximum hit points')).toHaveAttribute('min', '1');
  });

  it('hold Race and Class to the length a sheet keeps', () => {
    open();
    expect(screen.getByLabelText('Race')).toHaveAttribute('maxLength', String(SHEET_SHORT_TEXT_MAX));
    expect(screen.getByLabelText('Class')).toHaveAttribute('maxLength', String(SHEET_SHORT_TEXT_MAX));
  });

  it('hold a custom skill\'s other bonus to -30 to +30', () => {
    open({ customSkills: [{ name: 'Cartography', ability: 'wisdom', proficient: true }] });
    const box = screen.getByLabelText('Other bonus to Cartography');
    expect([box.getAttribute('min'), box.getAttribute('max')]).toEqual(['-30', '30']);
  });

  it('hold an attack\'s further damage lines to the lengths a sheet keeps', () => {
    open({ attacks: [{ ...spear, additionalDamage: [{ label: '', damageRoll: '', damageType: '' }] }] });
    tab(/Combat/);
    expect(screen.getByLabelText('When damage roll 1 of Spear applies')).toHaveAttribute('maxLength', '60');
    expect(screen.getByLabelText('Damage roll 1 of Spear')).toHaveAttribute('maxLength', '60');
    expect(screen.getByLabelText('Damage type of roll 1 of Spear')).toHaveAttribute('maxLength', '40');
  });

  it('stop adding properties to an attack that has as many as a sheet keeps', () => {
    const properties = Array.from({ length: FIFTH_EDITION_WEAPON_PROPERTIES_MAX }, (_, i) => `rune ${i}`);
    open({ attacks: [{ ...spear, properties }] });
    tab(/Combat/);
    expect(screen.getByRole('button', { name: 'finesse, Spear' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Add property to / })).toBeDisabled();
    // One already on can still be taken off.
    expect(screen.getByRole('button', { name: 'Remove rune 0 from Spear' })).toBeEnabled();
  });

  it('keep the spell save DC other bonus from taking the DC below 1', () => {
    // Wisdom 1 (-5) and proficiency +2: 8 + 2 - 5 = 5, so -4 is the lowest.
    open({ stats: { ...stats, wisdom: { score: 1, modifier: -5 } }, spellcasting: { ability: 'Wisdom', spellSaveDCOtherBonus: 0 } });
    tab(/Spells/);
    expect(screen.getByLabelText('Spell save DC other bonus')).toHaveAttribute('min', '-4');
  });
});

describe('the boxes the server limits in length', () => {
  it.each([
    [/Stats/, ['Alignment', 'Background']],
    [/Combat/, ['Damage Roll', 'Damage Type']],
    [/Spells/, ['Spellcasting Class', 'Spellcasting Ability']],
    [/Biography/, ['Age', 'Height', 'Weight', 'Eyes', 'Skin', 'Hair']],
  ])('stop at the one-line limit on %s', (name, labels) => {
    open({ attacks: [spear] });
    tab(name);
    for (const label of labels) expect(screen.getByLabelText(label)).toHaveAttribute('maxLength', String(SHEET_SHORT_TEXT_MAX));
  });

  it('stop each proficiency box at 2,000 characters', () => {
    open();
    tab(/Features/);
    for (const label of ['Armor', 'Weapons', 'Tools', 'Languages']) expect(screen.getByLabelText(label)).toHaveAttribute('maxLength', '2000');
  });
});

describe('passive Perception', () => {
  it('keeps its other bonus from taking it below 1', () => {
    // 10 + Perception +0 leaves -9 as the lowest.
    open();
    expect(screen.getByLabelText('Other bonus to passive Perception')).toHaveAttribute('min', '-9');
  });

  it('is named on Save when Perception takes it below 1', () => {
    const onSave = open();
    fireEvent.change(screen.getByLabelText('Other bonus to Perception'), { target: { value: '-20' } });
    pressSave();

    expect(screen.getByRole('alert')).toHaveTextContent('Passive Perception must be at least 1. Raise its Other bonus.');
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe('saving', () => {
  it('names a blank Race and Class, and saves nothing', () => {
    const onSave = open({ race: '', class: ' ' });
    pressSave();

    expect(screen.getByRole('alert')).toHaveTextContent('Race is required');
    expect(screen.getByRole('alert')).toHaveTextContent('Class is required');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('opens the tab a refused box is on', () => {
    const onSave = open({ hp: { maximum: 0, current: 0, temporary: 0 } });
    pressSave();

    expect(shownTab()).toContain('Combat');
    expect(screen.getAllByText('Maximum hit points must be at least 1').length).toBeGreaterThan(0);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('saves a sheet stored without hit points as it was', async () => {
    const onSave = open({ hp: undefined });
    pressSave();

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('hp');
  });

  it('names an attack whose name was typed and cleared', () => {
    const onSave = open({ attacks: [spear] });
    tab(/Combat/);
    fireEvent.change(screen.getByLabelText('Name of attack 1'), { target: { value: '' } });
    tab(/Stats/);
    pressSave();

    expect(shownTab()).toContain('Combat');
    expect(screen.getAllByText('Name this attack, or remove it').length).toBeGreaterThan(0);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('names an item and a spell with no name', () => {
    open({
      inventory: [{ name: '', quantity: 1 }],
      spellcasting: { ability: 'Wisdom', spells: [{ level: 1, name: '', prepared: false, ritual: false, concentration: false }] },
    });
    pressSave();

    expect(screen.getByRole('alert')).toHaveTextContent('Name this item, or remove it');
    expect(screen.getByRole('alert')).toHaveTextContent('Name this spell, or remove it');
  });

  it('names a spell save DC below 1', () => {
    const onSave = open({ stats: { ...stats, wisdom: { score: 1, modifier: -5 } }, spellcasting: { ability: 'Wisdom', spellSaveDCOtherBonus: -10 } });
    pressSave();

    expect(shownTab()).toContain('Spells');
    expect(screen.getAllByText('The spell save DC must be at least 1. Raise its Other bonus.').length).toBeGreaterThan(0);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('stops naming a box once it is changed', () => {
    open({ race: '' });
    pressSave();
    fireEvent.change(screen.getByLabelText('Race'), { target: { value: 'Dwarf' } });

    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('goes through once everything is filled in', async () => {
    const onSave = open({ race: '' });
    pressSave();
    fireEvent.change(screen.getByLabelText('Race'), { target: { value: 'Dwarf' } });
    pressSave();

    await waitFor(() => expect(onSave).toHaveBeenCalled());
  });
});

describe('a box with a message under it', () => {
  it('is described by that message', () => {
    open({
      armorClass: 0,
      hp: { maximum: 0, current: 0, temporary: 0 },
      hitDice: [{ class: '', die: 'd10', maximum: 1, remaining: 1 }],
      attacks: [{ ...spear, name: '' }],
      inventory: [{ name: '', quantity: 1 }],
      stats: { ...stats, wisdom: { score: 1, modifier: -5 } },
      spellcasting: { ability: 'Wisdom', spellSaveDCOtherBonus: -10, spells: [{ level: 1, name: '', prepared: false, ritual: false, concentration: false }] },
    });
    fireEvent.change(screen.getByLabelText('Other bonus to Perception'), { target: { value: '-20' } });
    pressSave();

    const boxes: [RegExp, string[]][] = [
      [/Stats/, ['Other bonus to passive Perception']],
      [/Combat/, ['Armor Class', 'Maximum hit points', 'Class of hit dice 1', 'Name of attack 1']],
      [/Spells/, ['Spell save DC other bonus', 'Name of spell 1']],
      [/Inventory/, ['Name of item 1']],
    ];
    for (const [name, labels] of boxes) {
      tab(name);
      for (const label of labels) {
        const box = screen.getByLabelText(label);
        expect(box, label).toHaveAttribute('aria-invalid', 'true');
        expect(box, label).toHaveAccessibleDescription(/\S/);
      }
    }
    tab(/Stats/);
    const score = screen.getByLabelText('Strength score');
    expect(score).not.toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(score, { target: { value: '99' } });
    expect(score).toHaveAttribute('aria-invalid', 'true');
    expect(score).toHaveAccessibleDescription(/\S/);
  });
});

describe('what Save named', () => {
  it('goes once the spell save DC is fixed by raising the ability', () => {
    // Wisdom 1 (-5), other -5: 8 + 2 - 5 - 5 = 0.
    open({ stats: { ...stats, wisdom: { score: 1, modifier: -5 } }, spellcasting: { ability: 'Wisdom', spellSaveDCOtherBonus: -5 } });
    pressSave();
    expect(screen.getByRole('alert')).toHaveTextContent('The spell save DC must be at least 1');

    tab(/Stats/);
    fireEvent.change(screen.getByLabelText('Wisdom score'), { target: { value: '10' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('goes once passive Perception is fixed through the skill', () => {
    open();
    fireEvent.change(screen.getByLabelText('Other bonus to Perception'), { target: { value: '-20' } });
    pressSave();
    expect(screen.getByRole('alert')).toHaveTextContent('Passive Perception must be at least 1');

    fireEvent.change(screen.getByLabelText('Other bonus to Perception'), { target: { value: '0' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not come back when the save then fails', async () => {
    const onSave = open({ race: '' });
    const answered = Promise.reject(new Error('offline'));
    onSave.mockReturnValueOnce(answered);
    pressSave();
    fireEvent.change(screen.getByLabelText('Race'), { target: { value: 'Dwarf' } });
    pressSave();

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
    await expect(answered).rejects.toThrow('offline');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('stays on an unnamed item when its attunement is ticked', () => {
    open({ inventory: [{ name: '', quantity: 1 }] });
    pressSave();
    tab(/Inventory/);
    fireEvent.click(screen.getByLabelText('Requires Attunement'));

    expect(screen.getByRole('alert')).toHaveTextContent('Name this item, or remove it');
  });
});

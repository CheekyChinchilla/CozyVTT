/**
 * Every box in the 5E editor is named by its label.
 *
 * Most labels were not tied to their boxes, so a screen reader announced a box
 * by its placeholder, or by nothing: Proficiency Bonus, Armor Class, the hit
 * points, an attack's bonus and damage, an item's quantity and weight, the
 * coins and the whole Biography tab.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { FifthEditionCharacterEditor } from '../FifthEditionCharacterEditor';
import { fifthEditionCharacter } from './fifthEditionFixture';

vi.mock('@/hooks/queries', () => ({
  useServerConfigQuery: () => ({ data: undefined }),
}));

const sheet = {
  customSkills: [{ name: "Thieves' Tools", ability: 'dexterity', proficient: true }],
  attacks: [{ name: 'Spear', attackBonus: 2, damageRoll: '1d6', damageType: 'piercing', range: 20, additionalDamage: [{ label: 'Two hands', damageRoll: '1d8', damageType: 'piercing' }] }],
  spellcasting: { ability: 'Wisdom', cantrips: [], spells: [{ level: 1, name: 'Bless', prepared: false, ritual: false, concentration: false }] },
};

function open() {
  render(<FifthEditionCharacterEditor character={fifthEditionCharacter(sheet)} onSave={vi.fn()} onCancel={vi.fn()} />);
}

describe('the character details', () => {
  it('names the Alignment and Background boxes by their labels', () => {
    open();
    expect(screen.getByLabelText('Alignment')).toHaveValue('Neutral');
    expect(screen.getByLabelText('Background')).toHaveValue('Acolyte');
  });

  // The example is the SRD 5.1's own background.
  it('suggests a background the open rules have', () => {
    open();
    expect(screen.getByLabelText('Background')).toHaveAttribute('placeholder', 'e.g., Acolyte');
  });
});

describe.each([
  ['Stats & Skills', /Stats/, [
    'Character name', 'Level', 'Race', 'Class', 'Experience Points', 'Proficiency Bonus',
    'Strength score', 'Charisma score',
    "Name of skill 1", "Other bonus to Thieves' Tools",
    'Expertise in Stealth', "Proficient in Thieves' Tools", "Expertise in Thieves' Tools",
  ]],
  ['Combat', /Combat/, [
    'Armor Class', 'Initiative', 'Speed (ft)', 'Maximum hit points', 'Current hit points', 'Temporary hit points',
    'Death save success 1', 'Death save failure 3',
    'Class of hit dice 1', 'Hit die of row 1', 'Hit dice left in row 1', 'Hit dice in row 1 at full',
    'Name of attack 1', 'Attack Bonus: Spear', 'Damage Roll: Spear', 'Damage Type: Spear', 'Range (ft): Spear', 'Notes: Spear',
    'When damage roll 1 of Spear applies', 'Damage roll 1 of Spear', 'Damage type of roll 1 of Spear',
  ]],
  ['Spells', /Spells/, ['Spell Save DC', 'Spell Attack Bonus', 'Cantrips', 'Level of spell 1', 'Name of spell 1',
    'Total level 1 spell slots', 'Used level 9 spell slots', 'Prepared: Bless', 'Ritual: Bless', 'Concentration: Bless']],
  ['Inventory', /Inventory/, [
    'Copper (CP)', 'Platinum (PP)', 'Name of item 1', 'Quantity: Rope', 'Weight (lb): Rope', 'Value (gp): Rope', 'Notes: Rope',
    'Equipped: Rope', 'Requires Attunement: Rope',
  ]],
  ['Features', /Features/, ['Armor', 'Weapons', 'Tools', 'Languages', 'Additional Features & Traits']],
  ['Biography', /Biography/, [
    'Age', 'Height', 'Weight', 'Eyes', 'Skin', 'Hair', 'Personality Traits', 'Ideals', 'Bonds', 'Flaws',
    'Backstory', 'Name', 'Description', 'Treasure & Other Notes',
  ]],
])('the %s tab', (_tab, tab, labels) => {
  it.each(labels)('names the %s box', (label) => {
    open();
    fireEvent.click(screen.getByRole('tab', { name: tab }));
    expect(screen.getAllByLabelText(label, { exact: true }).length).toBeGreaterThan(0);
  });
});

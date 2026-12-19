/**
 * A table of an installed game system whose rows each have several rolls
 * (`rowRolls`): a button for each, named by the roll's label and the row,
 * showing the label where the row has more than one, reached row by row
 * with Tab; a roll the sheet cannot make left out alone; every roll of a
 * table for the GM alone sent as a secret roll; a roll mode changing only
 * the rolls that begin with one d20; and the roll picker listing each.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Character, CharacterData } from '@/types';
import type { PackageNamedRoll, PackageTableSection, SystemPackage } from '@/utils/rules/packageDefinition';
import type { PackageSheet, PackageSheetValues } from '@/utils/rules/packageSheet';
import type { RollMode } from '@/utils/rollModes';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { PackageSheetView } from '../PackageSheetView';
import { packageCharacterRolls, rowRoll, rowRolls } from '../rolls';
import { ownKeys, tableRows } from '../sheetValues';

beforeEach(() => clearInstalledSystems());

const ATTACK: PackageNamedRoll = { dice: '1d20 + {edge}', label: 'Attack' };
const DAMAGE: PackageNamedRoll = { dice: '{edge}d6', label: 'Damage' };

/** The example package, rolling with advantage, with `rolls` on each row of its Tools; `change` made after. */
function withRolls(rolls: PackageNamedRoll[] | null, change: (tools: PackageTableSection, definition: SystemPackage) => void = () => {}): SystemPackage {
  const definition = examplePackage();
  definition.dice = { ...definition.dice, advantage: true };
  const tools = definition.sheet.sections.find((each) => each.id === 'tools');
  if (tools?.type !== 'table') throw new Error('The example has no Tools');
  if (rolls !== null) {
    delete tools.rowRoll;
    tools.rowRolls = rolls;
  }
  change(tools, definition);
  return definition;
}

const TOOLS = [{ id: 'a', tool: 'Adze', edge: 3 }, { id: 'b', tool: 'Maul', edge: 5 }];

function sheet(definition: SystemPackage, data: Record<string, unknown> = { tools: TOOLS }, rollMode: RollMode = 'normal', readerIsGm = false) {
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
  const entry = installedEntry(EXAMPLE_ID);
  if (entry === undefined) throw new Error('The definition was not held');
  const character: Character = {
    id: 'char-1', userId: 'owner', campaignId: 'camp-1', gameSystem: EXAMPLE_ID, name: 'Wren Tallow', tokenImageUrl: null,
    data: { name: 'Wren Tallow', grit: 41, ...data } as CharacterData,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const onRoll = vi.fn();
  render(<PackageSheetView character={character} entry={entry} onRoll={onRoll} rollMode={rollMode} readerIsGm={readerIsGm} />);
  return onRoll;
}

/** The roll buttons of the Tools table, in the order they are drawn. */
const toolButtons = (): HTMLElement[] => within(screen.getByRole('region', { name: 'Tools' })).queryAllByRole('button', { name: /^Roll / });

type User = ReturnType<typeof userEvent.setup>;

describe('a table whose rows have several rolls', () => {
  it('draws a button for each roll of each row, read out as the roll\'s label and the row, and showing the label', () => {
    sheet(withRolls([ATTACK, DAMAGE]));
    const buttons = toolButtons();
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual(['Roll Attack: Adze', 'Roll Damage: Adze', 'Roll Attack: Maul', 'Roll Damage: Maul']);
    expect(buttons.map((button) => button.textContent)).toEqual(['Attack', 'Damage', 'Attack', 'Damage']);
    for (const button of buttons) expect(button).toHaveClass('touch-target');
  });

  it('draws the dice mark alone for a table with one roll, a rowRoll or a list of one, as before', () => {
    sheet(withRolls(null, (tools) => { tools.rowRoll = { dice: '1d20 + {edge}', label: 'Strike' }; }));
    expect(toolButtons().map((button) => [button.getAttribute('aria-label'), button.textContent])).toEqual([['Roll Strike: Adze', ''], ['Roll Strike: Maul', '']]);
  });

  it('draws the dice mark alone for a list of one roll', () => {
    sheet(withRolls([ATTACK]));
    expect(toolButtons().map((button) => [button.getAttribute('aria-label'), button.textContent])).toEqual([['Roll Attack: Adze', ''], ['Roll Attack: Maul', '']]);
  });

  it('draws six buttons in a row, each a touch target, in one cell of a table that scrolls in its own box', () => {
    const six = Array.from({ length: 6 }, (_, i): PackageNamedRoll => ({ dice: `${i + 1}d6 + {edge}`, label: `Roll ${i + 1}` }));
    sheet(withRolls(six));
    const rows = within(screen.getByRole('region', { name: 'Tools' })).getAllByRole('row').slice(1);
    for (const row of rows) {
      const buttons = within(row).getAllByRole('button');
      expect(buttons).toHaveLength(6);
      // One cell holds them all, side by side.
      expect(new Set(buttons.map((button) => button.parentElement))).toHaveProperty('size', 1);
      expect(buttons[0].parentElement).toHaveClass('flex', 'whitespace-nowrap');
      for (const button of buttons) expect(button).toHaveClass('touch-target', 'shrink-0');
    }
    expect(screen.getByRole('region', { name: 'Tools' }).querySelector('table')?.parentElement).toHaveClass('overflow-x-auto');
  });

  it('is reached with Tab row by row, each roll of a row in the list\'s order', async () => {
    const user: User = userEvent.setup();
    sheet(withRolls([ATTACK, DAMAGE, { dice: '1d100', label: 'Mend' }]));
    const buttons = toolButtons();
    buttons[0].focus();
    const reached = [document.activeElement?.getAttribute('aria-label')];
    for (let i = 1; i < buttons.length; i += 1) {
      await user.tab();
      reached.push(document.activeElement?.getAttribute('aria-label'));
    }
    expect(reached).toEqual(['Roll Attack: Adze', 'Roll Damage: Adze', 'Roll Mend: Adze', 'Roll Attack: Maul', 'Roll Damage: Maul', 'Roll Mend: Maul']);
  });

  it('rolls each on Enter and on Space, a roll mode changing only the roll that begins with one d20', async () => {
    const user: User = userEvent.setup();
    const onRoll = sheet(withRolls([ATTACK, DAMAGE]), { tools: TOOLS }, 'advantage');
    screen.getByRole('button', { name: 'Roll Attack: Maul' }).focus();
    await user.keyboard('{Enter}');
    screen.getByRole('button', { name: 'Roll Damage: Maul' }).focus();
    await user.keyboard(' ');
    expect(onRoll.mock.calls).toEqual([['2d20kh1 + 5', 'Attack: Maul (Advantage)'], ['5d6', 'Damage: Maul']]);
  });

  it('leaves out only the roll that needs a number the row has not, and keeps the others', () => {
    sheet(withRolls([ATTACK, { dice: '1d6 + {heft}', label: 'Bash' }, DAMAGE], (tools) => {
      tools.columns.push({ id: 'heft', label: 'Heft', type: 'number' });
    }), { tools: [{ id: 'a', tool: 'Adze', edge: 3 }, { id: 'b', tool: 'Maul', edge: 5, heft: 2 }] });
    expect(toolButtons().map((button) => button.getAttribute('aria-label'))).toEqual([
      'Roll Attack: Adze', 'Roll Damage: Adze', 'Roll Attack: Maul', 'Roll Bash: Maul', 'Roll Damage: Maul',
    ]);
  });

  it('sends every roll of a table for the GM alone as a secret roll', async () => {
    const user: User = userEvent.setup();
    const onRoll = sheet(withRolls([ATTACK, DAMAGE], (tools) => { tools.gmOnly = true; }), { tools: TOOLS }, 'normal', true);
    for (const button of toolButtons()) await user.click(button);
    expect(onRoll.mock.calls).toEqual([
      ['1d20 + 3', 'Attack: Adze', true], ['3d6', 'Damage: Adze', true], ['1d20 + 5', 'Attack: Maul', true], ['5d6', 'Damage: Maul', true],
    ]);
  });
});

describe('the rolls of a row with several', () => {
  /** The Tools table of `definition`, its values over `data`, and its rows. */
  function reading(definition: SystemPackage, data: Record<string, unknown>) {
    holdListedSystems([exampleRow()]);
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
    const entry = installedEntry(EXAMPLE_ID);
    if (entry?.kind !== 'package' || entry.definition === null || entry.sheet === null) throw new Error('The definition was not held');
    const tools = entry.definition.sheet.sections.find((each) => each.id === 'tools');
    if (tools?.type !== 'table') throw new Error('No Tools');
    return { entry, sheet: entry.sheet, definition: entry.definition, tools, values: entry.sheet.over(data), rows: tableRows(tools, ownKeys(data)) };
  }

  it('are each named by the label and the row, held against its own target, and take a roll mode only where they begin with one d20', () => {
    const { tools, values, rows } = reading(withRolls([
      { ...ATTACK, target: 'edge * 10' }, { ...DAMAGE, zeroPool: '1d4' }, { dice: '1d20 + {edge}d6', label: 'Surge' },
    ]), { tools: TOOLS });
    expect(rowRolls(tools, rows[0], values)).toEqual([
      { expression: '1d20 + 3', name: 'Attack: Adze', label: 'Attack', target: 30, purpose: 'Attack: Adze - target: 30', secret: false, rollMode: true, part: 'tools', at: 0 },
      { expression: '3d6', name: 'Damage: Adze', label: 'Damage', target: null, purpose: 'Damage: Adze', secret: false, rollMode: false, part: 'tools', at: 1 },
      { expression: '1d20 + 3d6', name: 'Surge: Adze', label: 'Surge', target: null, purpose: 'Surge: Adze', secret: false, rollMode: false, part: 'tools', at: 2 },
    ]);
    // The first roll of the list is the row's one roll, as for a rowRoll.
    expect(rowRoll(tools, rows[0], values)).toEqual(rowRolls(tools, rows[0], values)[0]);
  });

  it('are listed by the roll picker, each named by the label and the row, a roll mode offered only where it changes the roll', () => {
    const { definition, sheet: made } = reading(withRolls([ATTACK, DAMAGE]), { tools: TOOLS });
    const rolls = packageCharacterRolls(definition, made, { tools: TOOLS }, false);
    expect(rolls.groups?.find((group) => group.title === 'Tools')?.rolls).toEqual([
      { key: 'row:a:0', label: 'Attack: Adze (1d20 + 3)', expression: '1d20 + 3', purpose: 'Attack: Adze', supportsAdvantage: true },
      { key: 'row:a:1', label: 'Damage: Adze (3d6)', expression: '3d6', purpose: 'Damage: Adze', supportsAdvantage: false },
      { key: 'row:b:0', label: 'Attack: Maul (1d20 + 5)', expression: '1d20 + 5', purpose: 'Attack: Maul', supportsAdvantage: true },
      { key: 'row:b:1', label: 'Damage: Maul (5d6)', expression: '5d6', purpose: 'Damage: Maul', supportsAdvantage: false },
    ]);
  });

  it('are listed as secret rolls by the roll picker for a table for the GM alone', () => {
    const { definition, sheet: made } = reading(withRolls([ATTACK, DAMAGE], (tools) => { tools.gmOnly = true; }), { tools: TOOLS });
    const listed = packageCharacterRolls(definition, made, { tools: TOOLS }, true).groups?.find((group) => group.title === 'Tools')?.rolls ?? [];
    expect(listed).toHaveLength(4);
    for (const roll of listed) expect(roll.secret).toBe(true);
  });

  it('work each target out once for each button, so a table of 1,000 rows and six targeted rolls costs 6,000 targets to draw and to list', () => {
    const six = Array.from({ length: 6 }, (_, i): PackageNamedRoll => ({ dice: '1d20 + {edge}', target: `edge + ${i}`, label: `Roll ${i + 1}` }));
    const rows = Array.from({ length: 1000 }, (_, i) => ({ id: `row-${i}`, tool: `Tool ${i}`, edge: i % 20 }));
    const { definition, sheet: made, tools, values } = reading(withRolls(six), { tools: rows });
    let targets = 0;
    const counting = (inner: PackageSheetValues): PackageSheetValues => ({
      ...inner,
      rollTarget: (part, row, at) => {
        // The example's other rolls, of fields and of Trades, are asked too.
        if (part === 'tools') targets += 1;
        return inner.rollTarget(part, row, at);
      },
    });
    const drawn = tableRows(tools, ownKeys({ tools: rows })).flatMap((row) => rowRolls(tools, row, counting(values)));
    expect(drawn).toHaveLength(6000);
    expect(targets).toBe(6000);
    expect(drawn[6 * 7 + 5].target).toBe(12);

    targets = 0;
    const countingSheet: PackageSheet = { ...made, over: (data) => counting(made.over(data)) };
    const listed = packageCharacterRolls(definition, countingSheet, { tools: rows }, false).groups?.find((group) => group.title === 'Tools')?.rolls ?? [];
    expect(listed).toHaveLength(6000);
    expect(targets).toBe(6000);
  });
});

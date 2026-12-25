/**
 * Whose name a roll from the picker is filed under.
 *
 * The picker holds the character, so it supplies the name a roll goes to the
 * dice log with. Opened from an obscured token, that name would put the
 * character's real name in front of the whole table, so the token's public
 * name is passed in and used instead.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import CharacterRollPicker from '../CharacterRollPicker';
import userEvent from '@testing-library/user-event';
import { expectFolds } from '@/test/foldingHeading';
import { MAX_ROLL_PURPOSE_LENGTH } from '@/constants/diceLimits';
import { anyMenuShown, menuOpened, whenMenuOpens } from '@/components/ui/openMenus';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import type { Character, CharacterData, GameSystem, SystemId } from '@/types';

const maren: Character = {
  id: 'char-1',
  userId: 'alice',
  campaignId: 'camp-1',
  gameSystem: 'FANTASY_D20' as GameSystem,
  name: 'Maren',
  data: {
    characterName: 'Maren',
    class: 'Champion',
    level: 5,
    ancestry: 'Human',
    heritage: 'Versatile',
    attributes: {
      strength: { score: 18, modifier: 4 },
      dexterity: { score: 12, modifier: 1 },
      constitution: { score: 14, modifier: 2 },
      intelligence: { score: 10, modifier: 0 },
      wisdom: { score: 12, modifier: 1 },
      charisma: { score: 16, modifier: 3 },
    },
  } as unknown as CharacterData,
  tokenImageUrl: null,
  createdAt: '',
  updatedAt: '',
};

function rollStrength(publicName?: string) {
  const onRoll = vi.fn();
  render(
    <CharacterRollPicker
      character={maren}
      publicName={publicName}
      onRoll={onRoll}
      onClose={() => undefined}
      anchorX={0}
      anchorY={0}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: /^STR / }));
  expect(onRoll).toHaveBeenCalledTimes(1);
  return onRoll.mock.calls[0] as [string, string, string | undefined];
}

describe('the name a roll is filed under', () => {
  it("is the character's, when the picker is opened for the character", () => {
    const [expression, , name] = rollStrength();
    expect(expression).toMatch(/^1d20/);
    expect(name).toBe('Maren');
  });

  it('is the public name when one is given, so an obscured token is not named in the dice log', () => {
    const [, , name] = rollStrength('Unknown creature');
    expect(name).toBe('Unknown creature');
  });
});

describe('the close button', () => {
  it('is named Close', () => {
    const onClose = vi.fn();
    render(<CharacterRollPicker character={maren} onRoll={vi.fn()} onClose={onClose} anchorX={0} anchorY={0} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // It was 20 pixels square. The size is set on a touch screen only, which
  // jsdom cannot show, so the classes are what is checked.
  it('is big enough for a finger, with its cross in the middle', () => {
    render(<CharacterRollPicker character={maren} onRoll={vi.fn()} onClose={vi.fn()} anchorX={0} anchorY={0} />);
    expect(screen.getByRole('button', { name: 'Close' }).className.split(/\s+/))
      .toEqual(expect.arrayContaining(['touch-target', 'inline-flex', 'items-center', 'justify-center']));
  });
});

describe('the roll mode', () => {
  // The picker's mode and a sheet's Roll mode apply one helper, so these pin
  // what the picker rolled before it used it.
  it('rolls a Fantasy d20 check twice with Fortune, keeping the higher, and the log says so', () => {
    const onRoll = vi.fn();
    render(<CharacterRollPicker character={maren} onRoll={onRoll} onClose={() => undefined} anchorX={0} anchorY={0} />);
    fireEvent.click(screen.getByRole('button', { name: 'Roll mode: Normal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Fortune' }));
    fireEvent.click(screen.getByRole('button', { name: /^STR / }));
    expect(onRoll).toHaveBeenCalledWith('2d20kh1+4', 'Strength Check (Fortune)', 'Maren');
  });
});

describe('the initiative entry', () => {
  const wren = (extra: Record<string, unknown>): Character => ({
    ...maren,
    gameSystem: 'FIFTH_EDITION' as GameSystem,
    name: 'Wren',
    data: {
      characterName: 'Wren',
      stats: { dexterity: { score: 14, modifier: 2 } },
      ...extra,
    } as unknown as CharacterData,
  });

  function openFor(character: Character) {
    const onRollInitiative = vi.fn();
    render(
      <CharacterRollPicker
        character={character}
        onRoll={vi.fn()}
        onRollInitiative={onRollInitiative}
        onClose={() => undefined}
        anchorX={0}
        anchorY={0}
      />
    );
    return onRollInitiative;
  }

  it('shows the two d20s a 5E character with advantage on initiative rolls', () => {
    openFor(wren({ initiativeAdvantage: true }));
    expect(screen.getByRole('button', { name: /Roll Initiative/ })).toHaveTextContent('Roll Initiative2d20kh1+2');
  });

  it('shows one d20 when the box is off', () => {
    openFor(wren({ initiativeAdvantage: false }));
    expect(screen.getByRole('button', { name: /Roll Initiative/ })).toHaveTextContent('Roll Initiative1d20+2');
  });

  // The server works out the roll from the sheet; the picker's Roll mode
  // does not reach it.
  it('sends no roll of its own, whatever the roll mode', () => {
    const onRollInitiative = openFor(wren({ initiativeAdvantage: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Roll mode: Normal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Disadvantage' }));
    fireEvent.click(screen.getByRole('button', { name: /Roll Initiative/ }));
    expect(onRollInitiative).toHaveBeenCalledWith();
  });

  describe('for a character of an installed game system', () => {
    // knack 65: the example package's Quickness, floor(knack / 10), is 6.
    const pilot: Character = {
      ...maren,
      gameSystem: EXAMPLE_ID as SystemId,
      name: 'Tamsin',
      data: { name: 'Tamsin', knack: 65 } as unknown as CharacterData,
    };

    afterEach(() => clearInstalledSystems());

    it("shows the package's roll with the sheet's numbers, once the package's definition is held", () => {
      holdListedSystems([exampleRow()]);
      holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
      openFor(pilot);
      expect(screen.getByRole('button', { name: /Roll Initiative/ })).toHaveTextContent('Roll Initiative1d10 + 6');
    });

    it("offers to set the initiative at the field's number, named as the package names it", () => {
      const definition = examplePackage();
      definition.table = { ...definition.table, initiative: { kind: 'field', field: 'knack' } };
      holdListedSystems([exampleRow()]);
      holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
      const onRollInitiative = openFor(pilot);
      const button = screen.getByRole('button', { name: /Set Initiative/ });
      expect(button).toHaveTextContent('Set InitiativeKnack 65');
      fireEvent.click(button);
      expect(onRollInitiative).toHaveBeenCalledWith();
    });
  });
});

describe('the rolls of a character of an installed game system', () => {
  // The example package's sheet: grit 41 gives Haul, floor(grit / 20), 2.
  const tamsin: Character = {
    ...maren,
    gameSystem: EXAMPLE_ID as SystemId,
    name: 'Tamsin',
    data: {
      name: 'Tamsin', grit: 41, knack: 65, nerve: 55,
      trades: { caulk: { value: 30 } },
      tools: [{ id: 'a', tool: 'Adze', edge: 3 }, { id: 'b', tool: 'Mallet' }],
    } as unknown as CharacterData,
  };

  afterEach(() => clearInstalledSystems());

  function hold() {
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  }

  function openFor(character: Character) {
    const onRoll = vi.fn();
    render(<CharacterRollPicker character={character} onRoll={onRoll} onClose={() => undefined} anchorX={0} anchorY={0} />);
    return onRoll;
  }

  it("lists the sheet's rolls under its sections' titles, with the sheet's numbers in the dice and the target in the label", () => {
    hold();
    const onRoll = openFor(tamsin);
    expect(screen.getByText('Makings')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Grit (1d100, target: 41)' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d100', 'Grit - target: 41', 'Tamsin');
    fireEvent.click(screen.getByRole('button', { name: 'Haul (1d6 + 2)' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d6 + 2', 'Haul', 'Tamsin');
  });

  it('leaves out a roll whose placeholder has no number on the sheet', () => {
    hold();
    openFor({ ...tamsin, data: { ...(tamsin.data as object), grit: undefined } as unknown as CharacterData });
    expect(screen.queryByRole('button', { name: /^Haul/ })).toBeNull();
    // The row with no Edge has none either.
    expect(screen.queryByRole('button', { name: /^Mallet/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Grit (1d100)' })).toBeInTheDocument();
  });

  it('lists a row\'s roll from a table whose rows the package fixes and from one whose rows a player added', () => {
    hold();
    const onRoll = openFor(tamsin);
    expect(screen.getByText('Trades')).toBeInTheDocument();
    expect(screen.getByText('Tools')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Caulk (1d100, target: 30)' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d100', 'Caulk - target: 30', 'Tamsin');
    fireEvent.click(screen.getByRole('button', { name: 'Adze (1d6 + 3)' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d6 + 3', 'Adze', 'Tamsin');
  });

  /** The example package, rolling twice for advantage where `advantage`, with Tools rolling a d20 and the label given. */
  function holdRollingTwice(advantage: boolean, label = 'Strike') {
    const definition = examplePackage();
    definition.dice = { ...definition.dice, advantage: advantage };
    const tools = definition.sheet.sections.find((each) => each.id === 'tools');
    if (tools?.type === 'table') tools.rowRoll = { dice: '1d20 + {edge}', label };
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
  }

  it('offers Roll mode where the package rolls twice for advantage, and rolls a d20 roll twice in it', () => {
    holdRollingTwice(true);
    const onRoll = openFor(tamsin);
    fireEvent.click(screen.getByRole('button', { name: 'Roll mode: Normal' }));
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(expect.arrayContaining(['Advantage', 'Disadvantage']));
    fireEvent.click(screen.getByRole('button', { name: 'Advantage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Strike: Adze (1d20 + 3)' }));
    expect(onRoll).toHaveBeenLastCalledWith('2d20kh1 + 3', 'Strike: Adze (Advantage)', 'Tamsin');
  });

  it('rolls a roll that takes its dice from the sheet as written in a mode, even where it comes to one d20', () => {
    const definition = examplePackage();
    definition.dice = { ...definition.dice, advantage: true };
    const makings = definition.sheet.sections.find((each) => each.id === 'makings');
    if (makings?.type === 'group') makings.fields.push({ id: 'pool', label: 'Pool', type: 'number', min: 0, max: 10, roll: { dice: '{pool}d20 + 3' } });
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
    const onRoll = openFor({ ...tamsin, data: { ...(tamsin.data as object), pool: 1 } as unknown as CharacterData });
    fireEvent.click(screen.getByRole('button', { name: 'Roll mode: Normal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Advantage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pool (1d20 + 3)' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d20 + 3', 'Pool', 'Tamsin');
  });

  it('rolls a roll that counts successes as written in a mode, a d20 beside the count included', () => {
    const definition = examplePackage();
    definition.dice = { ...definition.dice, advantage: true };
    const makings = definition.sheet.sections.find((each) => each.id === 'makings');
    // The example's Hammer counts successes as Mend.
    if (makings?.type === 'group') makings.fields.push({ id: 'aim', label: 'Aim', type: 'number', roll: { dice: '1d20 + 6d6=2,4,6x2' } });
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
    const onRoll = openFor({ ...tamsin, data: { ...(tamsin.data as object), hammer: 4, aim: 1 } as unknown as CharacterData });
    fireEvent.click(screen.getByRole('button', { name: 'Roll mode: Normal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Disadvantage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mend (4d6>=5)' }));
    expect(onRoll).toHaveBeenLastCalledWith('4d6>=5', 'Mend', 'Tamsin');
    fireEvent.click(screen.getByRole('button', { name: 'Aim (1d20 + 6d6=2,4,6x2)' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d20 + 6d6=2,4,6x2', 'Aim', 'Tamsin');
  });

  it('lists a pool\'s zeroPool where the sheet leaves it no dice, and rolls it under the roll\'s own name', () => {
    const definition = examplePackage();
    definition.dice = { ...definition.dice, advantage: true };
    const makings = definition.sheet.sections.find((each) => each.id === 'makings');
    if (makings?.type === 'group') makings.fields.push({ id: 'pool', label: 'Pool', type: 'number', min: 0, max: 10, roll: { dice: '{pool}d6kh1', zeroPool: '2d6kl1' } });
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
    const onRoll = openFor({ ...tamsin, data: { ...(tamsin.data as object), pool: 0 } as unknown as CharacterData });
    fireEvent.click(screen.getByRole('button', { name: 'Roll mode: Normal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Advantage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pool (2d6kl1)' }));
    expect(onRoll).toHaveBeenLastCalledWith('2d6kl1', 'Pool', 'Tamsin');
  });

  it('leaves a d100 roll as written in a mode', () => {
    holdRollingTwice(true);
    const onRoll = openFor(tamsin);
    fireEvent.click(screen.getByRole('button', { name: 'Roll mode: Normal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Disadvantage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Grit (1d100, target: 41)' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d100', 'Grit - target: 41', 'Tamsin');
  });

  it('offers no Roll mode where the package does not roll twice', () => {
    holdRollingTwice(false);
    const onRoll = openFor(tamsin);
    expect(screen.queryByRole('button', { name: /^Roll mode: / })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Strike: Adze (1d20 + 3)' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d20 + 3', 'Strike: Adze', 'Tamsin');
  });

  it('names a roll within 300 characters, with its roll mode', () => {
    holdRollingTwice(true, 'S'.repeat(200));
    const longTool = 'Adze '.repeat(100).trim();
    const onRoll = openFor({ ...tamsin, data: { ...(tamsin.data as object), tools: [{ id: 'a', tool: longTool, edge: 3 }] } as unknown as CharacterData });
    fireEvent.click(screen.getByRole('button', { name: 'Roll mode: Normal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Disadvantage' }));
    fireEvent.click(screen.getByRole('button', { name: /^S+: Adze/ }));
    const [, purpose] = onRoll.mock.lastCall as [string, string];
    expect(purpose.endsWith('… (Disadvantage)')).toBe(true);
    expect(purpose.length).toBeLessThanOrEqual(MAX_ROLL_PURPOSE_LENGTH);
  });

  it('hands the host a roll of a part for the GM alone marked secret, and any other roll as before', () => {
    const definition = examplePackage();
    const makings = definition.sheet.sections.find((each) => each.id === 'makings');
    if (makings?.type === 'group') makings.fields.push({ id: 'secret', label: 'Secret', type: 'number', gmOnly: true, roll: { dice: '1d100', target: 'secret' } });
    const tools = definition.sheet.sections.find((each) => each.id === 'tools');
    if (tools?.type === 'table') tools.gmOnly = true;
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
    // The server sends the parts for the GM alone to the GM.
    const onRoll = openFor({ ...tamsin, data: { ...(tamsin.data as object), secret: 12 } as unknown as CharacterData });
    fireEvent.click(screen.getByRole('button', { name: 'Secret (1d100, target: 12)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Adze (1d6 + 3)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Grit (1d100, target: 41)' }));
    expect(onRoll.mock.calls).toEqual([
      ['1d100', 'Secret - target: 12', 'Tamsin', true],
      ['1d6 + 3', 'Adze', 'Tamsin', true],
      ['1d100', 'Grit - target: 41', 'Tamsin'],
    ]);
  });

  it('hands the host a pool of a part for the GM alone marked secret in any mode, its dice and its zeroPool alike', () => {
    const definition = examplePackage();
    definition.dice = { ...definition.dice, advantage: true };
    const makings = definition.sheet.sections.find((each) => each.id === 'makings');
    if (makings?.type === 'group') {
      makings.fields.push(
        { id: 'deep', label: 'Deep', type: 'number', min: 0, max: 10, gmOnly: true, roll: { dice: '{deep}d6kh1', zeroPool: '2d6kl1' } },
        { id: 'shallow', label: 'Shallow', type: 'number', min: 0, max: 10, gmOnly: true, roll: { dice: '{shallow}d6kh1', zeroPool: '2d6kl1' } },
      );
    }
    const tools = definition.sheet.sections.find((each) => each.id === 'tools');
    if (tools?.type === 'table') {
      tools.gmOnly = true;
      tools.rowRoll = { dice: '{edge}d6kh1', zeroPool: '2d6kl1' };
    }
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
    const data = { ...(tamsin.data as object), deep: 2, shallow: 0, tools: [{ id: 'a', tool: 'Adze', edge: 2 }, { id: 'b', tool: 'Mallet', edge: 0 }] };
    const onRoll = openFor({ ...tamsin, data: data as unknown as CharacterData });
    fireEvent.click(screen.getByRole('button', { name: 'Roll mode: Normal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Advantage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Deep (2d6kh1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Shallow (2d6kl1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Adze (2d6kh1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mallet (2d6kl1)' }));
    expect(onRoll.mock.calls).toEqual([
      ['2d6kh1', 'Deep', 'Tamsin', true],
      ['2d6kl1', 'Shallow', 'Tamsin', true],
      ['2d6kh1', 'Adze', 'Tamsin', true],
      ['2d6kl1', 'Mallet', 'Tamsin', true],
    ]);
  });

  it('lists a worked-out field for the GM alone for the GM, and not for a player', () => {
    const definition = examplePackage();
    const makings = definition.sheet.sections.find((each) => each.id === 'makings');
    if (makings?.type === 'group') {
      makings.fields.push({ id: 'knack_half', label: 'Knack, quietly', type: 'computed', formula: 'floor(knack / 2)', gmOnly: true, roll: { dice: '1d100', target: 'knack_half' } });
    }
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
    const { unmount } = render(<CharacterRollPicker character={tamsin} readerIsGm onRoll={vi.fn()} onClose={() => undefined} anchorX={0} anchorY={0} />);
    expect(screen.getByRole('button', { name: 'Knack, quietly (1d100, target: 32)' })).toBeInTheDocument();
    unmount();
    openFor(tamsin);
    expect(screen.queryByRole('button', { name: /^Knack, quietly/ })).toBeNull();
  });

  it('says a character of a held package that gives no rolls has nothing to roll', () => {
    const definition = examplePackage();
    for (const section of definition.sheet.sections) {
      if (section.type === 'group') for (const field of section.fields) if (field.type === 'number' || field.type === 'computed') delete field.roll;
      if (section.type === 'table') delete section.rowRoll;
    }
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
    openFor(tamsin);
    expect(screen.getByText(/No rollable stats found/)).toBeInTheDocument();
    expect(screen.queryByText('Loading game system…')).toBeNull();
  });

  it('lets a long name or section title wrap in its row', () => {
    hold();
    openFor(tamsin);
    const label = screen.getByText('Grit (1d100, target: 41)');
    expect(label.className.split(/\s+/)).toEqual(expect.arrayContaining(['min-w-0', 'wrap-break-word']));
    expect(screen.getByText('Makings').className.split(/\s+/)).toEqual(expect.arrayContaining(['wrap-break-word']));
  });
});

// The panel library takes a press in a divider's strip whenever the pressed
// element is inside its group ([data-group]); the picker is opened from the
// roster, the tracker and the map, all inside it.
describe('where it is drawn', () => {
  it('is on the body, outside the panel group it is opened from', () => {
    render(
      <div data-group>
        <CharacterRollPicker character={maren} onRoll={vi.fn()} onClose={vi.fn()} anchorX={0} anchorY={0} />
      </div>,
    );

    const picker = screen.getByText('Roll for Maren').closest('.fixed');
    expect(picker).not.toBeNull();
    expect(picker?.closest('[data-group]')).toBeNull();
    expect(picker?.parentElement).toBe(document.body);
  });
});

// The map asks, so a tap on it that closes the picker is not the first of a
// double tap to ping.
// Placed as the map's menus are (components/ui/menu.ts flipOntoScreen): the
// screen is jsdom's, 1,024 by 768, and the picker measures 300 by 400.
describe('near the edge of the screen', () => {
  const originalRect = HTMLDivElement.prototype.getBoundingClientRect;
  afterEach(() => { HTMLDivElement.prototype.getBoundingClientRect = originalRect; });

  it('flips to the left of and above the point', () => {
    HTMLDivElement.prototype.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 300, bottom: 400, width: 300, height: 400, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    render(<CharacterRollPicker character={maren} onRoll={vi.fn()} onClose={vi.fn()} anchorX={900} anchorY={600} />);

    const picker = screen.getByText(/^Roll for Maren/).closest<HTMLElement>('.fixed')!;
    expect([picker.style.left, picker.style.top]).toEqual(['600px', '200px']);
  });
});

describe('while it is open', () => {
  it('is a menu on the screen, until it closes', () => {
    const { unmount } = render(<CharacterRollPicker character={maren} onRoll={vi.fn()} onClose={vi.fn()} anchorX={0} anchorY={0} />);
    expect(anyMenuShown()).toBe(true);
    unmount();
    expect(anyMenuShown()).toBe(false);
  });
});

// A long-press that opens another menu, the map's or a list's, brings no
// mousedown here; and this one's opening closes theirs the same way.
describe('beside another menu', () => {
  it('says it has opened, and closes when another menu opens, not on its own opening', () => {
    const told = vi.fn();
    const stop = whenMenuOpens(told);
    const onClose = vi.fn();
    try {
      render(<CharacterRollPicker character={maren} onRoll={vi.fn()} onClose={onClose} anchorX={0} anchorY={0} />);
      expect(told).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      stop();
    }

    act(() => { menuOpened(); });

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

// The Horror d100 sheet calls STR, CON and the rest characteristics; the menu
// headed their rolls "Abilities", the d20 systems' word.
describe('the heading over a character\'s first group of rolls', () => {
  const picker = (character: Character) =>
    render(<CharacterRollPicker character={character} onRoll={vi.fn()} onClose={() => undefined} anchorX={0} anchorY={0} />);

  it('is Characteristics for a Horror d100 character, as its sheet names them', () => {
    picker({
      ...maren,
      gameSystem: 'HORROR_D100' as GameSystem,
      data: {
        characterName: 'Edda', profession: 'Clerk', era: 'Modern',
        characteristics: { STR: 12, CON: 12, SIZ: 13, INT: 16, POW: 11, DEX: 14, CHA: 13 },
      } as unknown as CharacterData,
    });
    expect(screen.getByText('Characteristics')).toBeInTheDocument();
    expect(screen.queryByText('Abilities')).toBeNull();
    expect(screen.getByRole('button', { name: /^Effort/ })).toBeInTheDocument();
  });

  it('stays Abilities for the other systems', () => {
    picker(maren);
    expect(screen.getByText('Abilities')).toBeInTheDocument();
    expect(screen.queryByText('Characteristics')).toBeNull();
  });
});

it('tells a screen reader whether the roll modes are open, and calls the list no menu', async () => {
  render(<CharacterRollPicker character={maren} onRoll={vi.fn()} onClose={vi.fn()} anchorX={0} anchorY={0} />);
  const control = () => screen.getByRole('button', { name: 'Roll mode: Normal' });
  // A menu would promise arrow keys, which these plain buttons do not have.
  expect(control()).not.toHaveAttribute('aria-haspopup');
  await expectFolds(control, () => screen.getByRole('button', { name: 'Fortune' }), false);
});

it('names the Roll mode button by what it is and its value, and marks the mode chosen', async () => {
  render(<CharacterRollPicker character={maren} onRoll={vi.fn()} onClose={vi.fn()} anchorX={0} anchorY={0} />);
  const button = screen.getByRole('button', { name: 'Roll mode: Normal' });
  // The words on the button stay the mode alone.
  expect(button).toHaveTextContent(/^Normal$/);
  await userEvent.click(button);
  expect(screen.getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Fortune' })).toHaveAttribute('aria-pressed', 'false');
  await userEvent.click(screen.getByRole('button', { name: 'Fortune' }));
  expect(button).toHaveAccessibleName('Roll mode: Fortune');
  await userEvent.click(button);
  expect(screen.getByRole('button', { name: 'Fortune' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'false');
});

describe('a picker with no character to read', () => {
  it('has the reason read out', async () => {
    render(<CharacterRollPicker onRoll={vi.fn()} onClose={() => undefined} anchorX={0} anchorY={0} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('No character provided');
  });
});

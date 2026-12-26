/**
 * Whose name a stat-block roll goes to the dice log with.
 *
 * The log goes to the whole table, and the server takes the name the client
 * sends. So this picker is where an obscured or hidden creature must not be
 * named; the helper is tested on its own, and this pins the call sites.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import NpcRollPicker from '../NpcRollPicker';
import userEvent from '@testing-library/user-event';
import { expectFolds } from '@/test/foldingHeading';
import { anyMenuShown, menuOpened, whenMenuOpens } from '@/components/ui/openMenus';
import type { NpcStatBlock, Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';

const goblin: NpcStatBlock = {
  ac: 15,
  hpMax: 7,
  speed: '30 ft.',
  abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 },
  skills: { stealth: 6 },
  challengeRating: '1/4',
  actions: [
    {
      name: 'Handaxe',
      description: 'Melee Weapon Attack: +3 to hit, reach 5 ft. Hit: 4 (1d6 + 1) slashing damage.',
    },
  ],
};

const token = (over: Partial<Token>): Token => ({
  id: 'g', name: 'Goblin', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: 'hostile' as Token['disposition'], hp: null, showHpBar: false, notes: '', initiative: null,
  statBlock: goblin, ...over,
});

function rollHandaxe(t: Token): string | undefined {
  const onRoll = vi.fn();
  render(<NpcRollPicker token={t} gameSystem="FIFTH_EDITION" onRoll={onRoll} onClose={() => undefined} anchorX={0} anchorY={0} />);
  fireEvent.click(screen.getByRole('button', { name: /^Handaxe \(Attack/ }));
  expect(onRoll).toHaveBeenCalledTimes(1);
  return (onRoll.mock.calls[0] as [string, string, string | undefined])[2];
}

describe('the name a stat-block roll is filed under', () => {
  it("is the token's for an ordinary creature", () => {
    expect(rollHandaxe(token({}))).toBe('Goblin');
  });

  it('is Unknown creature for an obscured token', () => {
    expect(rollHandaxe(token({ obscured: true }))).toBe('Unknown creature');
  });

  it('is Unknown creature for a hidden token, which players are not sent at all', () => {
    expect(rollHandaxe(token({ visible: false }))).toBe('Unknown creature');
  });
});

function rollCustom(t: Token): string | undefined {
  const onRoll = vi.fn();
  render(<NpcRollPicker token={t} gameSystem="FIFTH_EDITION" onRoll={onRoll} onClose={() => undefined} anchorX={0} anchorY={0} />);
  fireEvent.change(screen.getByPlaceholderText('e.g. 2d6+3'), { target: { value: '1d20+2' } });
  fireEvent.click(screen.getByTitle('Roll'));
  expect(onRoll).toHaveBeenCalledTimes(1);
  return (onRoll.mock.calls[0] as [string, string, string | undefined])[2];
}

// The custom roll box at the foot of the picker files its roll under the
// token's name too, and the guide promises the same rule there.
describe('the name a custom roll from the picker is filed under', () => {
  it("is the token's for an ordinary creature", () => {
    expect(rollCustom(token({}))).toBe('Goblin');
  });

  it.each([
    ['an obscured token', { obscured: true }],
    ['a hidden token', { visible: false }],
    ['a token on the spirit layer, which players on the material plane are not sent', { layer: TokenLayer.SPIRIT }],
  ])('is Unknown creature for %s', (_what, over) => {
    expect(rollCustom(token(over as Partial<Token>))).toBe('Unknown creature');
  });
});

describe('a stat-block roll for a spirit-plane creature', () => {
  it('is filed under Unknown creature, since the dice log reaches players on the material plane', () => {
    expect(rollHandaxe(token({ layer: TokenLayer.SPIRIT }))).toBe('Unknown creature');
  });
});


describe('the close button', () => {
  it('is named Close', () => {
    const onClose = vi.fn();
    render(<NpcRollPicker token={token({})} gameSystem="FIFTH_EDITION" onRoll={vi.fn()} onClose={onClose} anchorX={0} anchorY={0} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // It was 20 pixels square. The size is set on a touch screen only, which
  // jsdom cannot show, so the classes are what is checked.
  it('is big enough for a finger, with its cross in the middle', () => {
    render(<NpcRollPicker token={token({})} gameSystem="FIFTH_EDITION" onRoll={vi.fn()} onClose={vi.fn()} anchorX={0} anchorY={0} />);
    expect(screen.getByRole('button', { name: 'Close' }).className.split(/\s+/))
      .toEqual(expect.arrayContaining(['touch-target', 'inline-flex', 'items-center', 'justify-center']));
  });
});

describe('the roll mode', () => {
  function rollWithDisadvantage(option: RegExp) {
    const onRoll = vi.fn();
    render(<NpcRollPicker token={token({})} gameSystem="FIFTH_EDITION" onRoll={onRoll} onClose={() => undefined} anchorX={0} anchorY={0} />);
    fireEvent.click(screen.getByRole('button', { name: 'Roll mode: Normal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Disadvantage' }));
    fireEvent.click(screen.getByRole('button', { name: option }));
    return onRoll.mock.calls[0] as [string, string, string | undefined];
  }

  it('rolls an attack twice with Disadvantage, keeping the lower, and the log says so', () => {
    expect(rollWithDisadvantage(/^Handaxe \(Attack/).slice(0, 2)).toEqual(['2d20kl1+3', 'Handaxe Attack (Disadvantage)']);
  });

  it('leaves the damage as it is', () => {
    const [expression, purpose] = rollWithDisadvantage(/^Handaxe \(Damage/);
    expect(expression).not.toMatch(/2d20/);
    expect(purpose).not.toMatch(/Disadvantage/);
  });
});

// The panel library takes a press in a divider's strip whenever the pressed
// element is inside its group ([data-group]); the picker is opened from the
// map and the tracker, both inside it.
describe('where it is drawn', () => {
  it('is on the body, outside the panel group it is opened from', () => {
    render(
      <div data-group>
        <NpcRollPicker token={token({})} gameSystem="FIFTH_EDITION" onRoll={vi.fn()} onClose={vi.fn()} anchorX={0} anchorY={0} />
      </div>,
    );

    const picker = screen.getByText('Roll for Goblin').closest('.fixed');
    expect(picker).not.toBeNull();
    expect(picker?.closest('[data-group]')).toBeNull();
    expect(picker?.parentElement).toBe(document.body);
  });
});

// Placed as the map's menus are (components/ui/menu.ts flipOntoScreen): the
// screen is jsdom's, 1,024 by 768, and the picker measures 300 by 400.
describe('near the edge of the screen', () => {
  const originalRect = HTMLDivElement.prototype.getBoundingClientRect;
  afterEach(() => { HTMLDivElement.prototype.getBoundingClientRect = originalRect; });

  it('flips to the left of and above the point', () => {
    HTMLDivElement.prototype.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 300, bottom: 400, width: 300, height: 400, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    render(<NpcRollPicker token={token({})} gameSystem="FIFTH_EDITION" onRoll={vi.fn()} onClose={vi.fn()} anchorX={900} anchorY={600} />);

    const picker = screen.getByText('Roll for Goblin').closest<HTMLElement>('.fixed')!;
    expect([picker.style.left, picker.style.top]).toEqual(['600px', '200px']);
  });
});

// The map asks, so a tap on it that closes the picker is not the first of a
// double tap to ping.
describe('while it is open', () => {
  it('is a menu on the screen, until it closes', () => {
    const { unmount } = render(<NpcRollPicker token={token({})} gameSystem="FIFTH_EDITION" onRoll={vi.fn()} onClose={vi.fn()} anchorX={0} anchorY={0} />);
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
      render(<NpcRollPicker token={token({})} gameSystem="FIFTH_EDITION" onRoll={vi.fn()} onClose={onClose} anchorX={0} anchorY={0} />);
      expect(told).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      stop();
    }

    act(() => { menuOpened(); });

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('the order of the list', () => {
  it('shows the attacks and actions first, then the saves, the skills and the abilities', () => {
    render(<NpcRollPicker token={token({})} gameSystem="FIFTH_EDITION" onRoll={vi.fn()} onClose={() => undefined} anchorX={0} anchorY={0} />);
    const headings = screen.getAllByText(/^(Combat|Saving Throws|Skills|Abilities)$/).map((el) => el.textContent);
    expect(headings).toEqual(['Combat', 'Saving Throws', 'Skills', 'Abilities']);
    const rolls = screen.getAllByRole('button').filter((b) => /Attack|Save|Stealth|STR/.test(b.textContent ?? ''));
    expect(rolls[0].textContent).toMatch(/^Handaxe \(Attack/);
  });
});

it('tells a screen reader whether the roll modes are open, and calls the list no menu', async () => {
  render(<NpcRollPicker token={token({})} gameSystem="FIFTH_EDITION" onRoll={vi.fn()} onClose={vi.fn()} anchorX={0} anchorY={0} />);
  const control = () => screen.getByRole('button', { name: 'Roll mode: Normal' });
  // A menu would promise arrow keys, which these plain buttons do not have.
  expect(control()).not.toHaveAttribute('aria-haspopup');
  await expectFolds(control, () => screen.getByRole('button', { name: 'Advantage' }), false);
});

it('names the Roll mode button by what it is and its value, and marks the mode chosen', async () => {
  render(<NpcRollPicker token={token({})} gameSystem="FIFTH_EDITION" onRoll={vi.fn()} onClose={vi.fn()} anchorX={0} anchorY={0} />);
  const button = screen.getByRole('button', { name: 'Roll mode: Normal' });
  // The words on the button stay the mode alone.
  expect(button).toHaveTextContent(/^Normal$/);
  await userEvent.click(button);
  expect(screen.getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Advantage' })).toHaveAttribute('aria-pressed', 'false');
  await userEvent.click(screen.getByRole('button', { name: 'Advantage' }));
  expect(button).toHaveAccessibleName('Roll mode: Advantage');
  await userEvent.click(button);
  expect(screen.getByRole('button', { name: 'Advantage' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'false');
});

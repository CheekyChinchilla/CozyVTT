/**
 * Dice notation is drawn as it is typed.
 *
 * The dice roller's box and the dice log use a monospace font, and a font
 * that joins characters drew `>=` as one sign and `<=` as another. A player
 * reading the log then typed that single sign, which no roll takes. Every
 * place a roll's expression is typed or shown turns joined characters off:
 * index.css gives `font-variant-ligatures: none` to every monospace element
 * and to `ligatures-none`, the class for text in another font that shows an
 * expression. jsdom applies no stylesheet, so this holds the rule and the
 * classes each surface carries.
 */

import { it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import indexCss from '../../../index.css?raw';
import type { Character, DiceMacro, DiceRollAck, DiceRollEvent, DiceRolledEvent, NpcStatBlock, Token } from '@/types';
import type { FantasyD20CharacterData } from '@/types/game-systems';
import { GameSystem, TokenLayer, TokenType } from '@/types';
import { rollDice as parse } from '@/utils/dice-parser';

vi.mock('framer-motion', () => {
  // One component a tag, so a draw keeps what it drew: a new one each time
  // would put a fresh box under the test's hands at every keystroke.
  const drawn = new Map<PropertyKey, (props: { children?: unknown }) => unknown>();
  const plainDiv = ({ children, ...rest }: { children?: unknown }) => {
    const plain = Object.fromEntries(Object.entries(rest).filter(([k]) => !/^(initial|animate|exit|transition|layout|whileHover|whileTap)$/.test(k)));
    return createElement('div', plain, children as never);
  };
  return {
    useReducedMotionConfig: () => false,
    motion: new Proxy({}, {
      get: (_target, tag) => {
        if (!drawn.has(tag)) drawn.set(tag, (props) => plainDiv(props));
        return drawn.get(tag);
      },
    }),
    AnimatePresence: ({ children }: { children?: unknown }) => <>{children as never}</>,
  };
});
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ userRole: 'PLAYER', campaign: { id: 'campaign-1', status: 'ACTIVE', memberships: [], characters: [] } }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me', displayName: 'Me' } }) }));

const rollDice = vi.fn<(roll: DiceRollEvent) => Promise<DiceRollAck>>();
const socket = {
  onDiceRolled: vi.fn(),
  onDiceRolledSecret: vi.fn(),
  onDiceHistoryCleared: vi.fn(),
  on: vi.fn(),
  off: vi.fn(),
  isConnected: () => true,
  rollDice: (roll: DiceRollEvent) => rollDice(roll),
};
vi.mock('@/contexts/WebSocketContext', () => ({
  useWebSocket: () => ({ socket, status: 'connected', reconnectCount: 0, joinedEpoch: 1 }),
  // The roll picker follows its character on the same socket.
  useOptionalWebSocket: () => ({ socket }),
}));
vi.mock('@/services/dice.service', () => ({ getDiceRolls: vi.fn().mockResolvedValue([]) }));

const SAVED: DiceMacro = {
  id: 'm1', userId: 'me', campaignId: 'campaign-1', name: 'Tide charms', expression: '6d6>=5',
  characterName: null, purpose: null, createdAt: '', updatedAt: '',
};
vi.mock('@/services/api', () => {
  const client = {
    listDiceMacros: vi.fn(() => Promise.resolve({ macros: [SAVED] })),
    createDiceMacro: vi.fn(() => Promise.reject({
      isAxiosError: true,
      response: { data: { error: 'Validation Error', message: 'Faces after = are listed one by one, as in "6d6=4,5,6"' } },
    })),
    updateDiceMacro: vi.fn(),
    deleteDiceMacro: vi.fn(),
  };
  return { api: client, default: client };
});

import DiceRoller from '../DiceRoller';
import DiceResult from '../DiceResult';
import DiceMacroManager from '../DiceMacroManager';
import CustomRollFooter from '../CustomRollFooter';
import CharacterRollPicker from '../CharacterRollPicker';
import NpcRollPicker from '../NpcRollPicker';

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { value: () => undefined, configurable: true });
});

/** Whether `el` is drawn with joined characters turned off: it, or what it sits in, carries the rule. */
function drawnAsTyped(el: Element | null | undefined): boolean {
  return !!el?.closest('.font-mono, .ligatures-none, code, kbd, samp, pre');
}

it('turns joined characters off for every monospace element and for ligatures-none, in index.css', () => {
  const text = indexCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = [...text.matchAll(/([^{};]+)\{([^{}]*)\}/g)].find(([, , body]) => /font-variant-ligatures\s*:\s*none/.test(body));
  expect(rule).toBeDefined();
  const selectors = (rule?.[1] ?? '').split(',').map((s) => s.trim());
  expect(selectors).toEqual(expect.arrayContaining(['.font-mono', '.ligatures-none', 'code', 'kbd', 'samp', 'pre']));
});

const counted = (expression: string): DiceRolledEvent => {
  const breakdown = parse(expression);
  return {
    id: 'r1', userId: 'u1', userName: 'Bryn Calloway', characterName: null, expression, result: breakdown.total, purpose: null,
    timestamp: '2026-12-01T12:00:00.000Z', secret: false, breakdown,
  };
};

it('draws the expression and the dice as typed in the dice log, both layouts', () => {
  const roll = counted('1d20 + 6d6>=5');
  const dense = render(<DiceResult roll={roll} isCurrentUser={false} dense />);
  const second = dense.container.firstElementChild?.firstElementChild?.children[1];
  expect(second?.children.length).toBeGreaterThanOrEqual(2);
  for (const part of [...(second?.children ?? [])].slice(0, 2)) expect(drawnAsTyped(part), part.textContent ?? '').toBe(true);
  dense.unmount();

  const card = render(<DiceResult roll={roll} isCurrentUser={false} />).container;
  expect(drawnAsTyped(within(card).getByText('1d20 + 6d6>=5'))).toBe(true);
  expect(drawnAsTyped(within(card).getByText(/^Formula:/))).toBe(true);
  expect(drawnAsTyped(within(card).getByText('6d6>=5:'))).toBe(true);
  for (const die of card.querySelectorAll('[data-die]')) expect(drawnAsTyped(die)).toBe(true);
});

it('draws the roller\'s box, its chips and its refusal as typed', async () => {
  rollDice.mockResolvedValueOnce({ ok: false, error: 'Invalid dice expression: A success count is written with >=, <= or = and no spaces, as in "6d6>=5" or "6d6=2,4,6"' });
  render(<DiceRoller />);
  const box = screen.getByPlaceholderText(/2d6\+3/);
  expect(drawnAsTyped(box)).toBe(true);
  expect(drawnAsTyped(screen.getByRole('button', { name: '4d6kh3' }))).toBe(true);
  fireEvent.change(box, { target: { value: '1d20' } });
  fireEvent.click(screen.getByRole('button', { name: /^Roll$/ }));
  const refusal = await screen.findByText(/as in "6d6>=5"/);
  expect(drawnAsTyped(refusal)).toBe(true);
});

/** A handler that stays the same from one draw to the next, as the dice panel's does. */
const onMacrosChanged = () => undefined;

it('draws the saved-roll form, list and refusal as typed', async () => {
  render(<DiceMacroManager isOpen onClose={() => undefined} campaignId="campaign-1" onMacrosChanged={onMacrosChanged} />);
  const listed = await screen.findByText('6d6>=5');
  expect(drawnAsTyped(listed)).toBe(true);
  const box = screen.getByLabelText('Macro expression');
  expect(drawnAsTyped(box)).toBe(true);
  fireEvent.change(screen.getByLabelText('Macro name'), { target: { value: 'Charms' } });
  fireEvent.change(box, { target: { value: '6d6=4-6' } });
  fireEvent.click(screen.getByRole('button', { name: /^Add/ }));
  const refusal = await screen.findByRole('alert');
  expect(refusal).toHaveTextContent('as in "6d6=4,5,6"');
  expect(drawnAsTyped(refusal)).toBe(true);
});

it('draws the custom roll box and its refusal as typed', () => {
  render(<CustomRollFooter onRoll={() => undefined} />);
  const box = screen.getByPlaceholderText('e.g. 2d6+3');
  expect(drawnAsTyped(box)).toBe(true);
  fireEvent.change(box, { target: { value: '6d6>5' } });
  fireEvent.click(screen.getByRole('button', { name: /roll/i }));
  const refusal = screen.getByText(/as in "6d6>=5"/);
  expect(drawnAsTyped(refusal)).toBe(true);
});

const maren: Character = {
  id: 'char-1', userId: 'me', campaignId: 'campaign-1', gameSystem: GameSystem.FANTASY_D20, name: 'Maren',
  data: {
    characterName: 'Maren', class: 'Warden', level: 3, ancestry: 'Human', heritage: 'Versatile',
    attributes: {
      strength: { score: 18, modifier: 4 }, dexterity: { score: 12, modifier: 1 }, constitution: { score: 14, modifier: 2 },
      intelligence: { score: 10, modifier: 0 }, wisdom: { score: 12, modifier: 1 }, charisma: { score: 16, modifier: 3 },
    },
  } satisfies FantasyD20CharacterData,
  tokenImageUrl: null, createdAt: '', updatedAt: '',
};

const statBlock: NpcStatBlock = {
  ac: 15, hpMax: 7, speed: '30 ft.', abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 },
  actions: [{ name: 'Handaxe', description: 'Melee Weapon Attack: +3 to hit, reach 5 ft. Hit: 4 (1d6 + 1) slashing damage.' }],
};
const reefEel: Token = {
  id: 'g', name: 'Reef Eel', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, statBlock,
};

/** The label of each roll a picker lists, which may hold its dice: the text beside its die. */
function rollLabels(): HTMLElement[] {
  return screen.getAllByRole('button')
    .map((button) => button.querySelector('svg + span.min-w-0'))
    .filter((label): label is HTMLElement => label instanceof HTMLElement);
}

it('draws the character picker\'s rolls, its initiative roll and its custom roll box as typed', async () => {
  render(<CharacterRollPicker character={maren} onRoll={() => undefined} onRollInitiative={() => undefined} onClose={() => undefined} anchorX={0} anchorY={0} />);
  await waitFor(() => expect(rollLabels().length).toBeGreaterThan(0));
  for (const label of rollLabels()) expect(drawnAsTyped(label), label.textContent ?? '').toBe(true);
  const initiative = screen.getByRole('button', { name: /Roll Initiative/ });
  const dice = [...initiative.querySelectorAll('span')].find((span) => /\dd\d/.test(span.textContent ?? ''));
  expect(dice).toBeDefined();
  expect(drawnAsTyped(dice)).toBe(true);
  expect(drawnAsTyped(screen.getByPlaceholderText('e.g. 2d6+3'))).toBe(true);
});

it('draws the creature picker\'s rolls and its custom roll box as typed', () => {
  render(<NpcRollPicker token={reefEel} gameSystem="FIFTH_EDITION" onRoll={() => undefined} onClose={() => undefined} anchorX={0} anchorY={0} />);
  expect(rollLabels().length).toBeGreaterThan(0);
  for (const label of rollLabels()) expect(drawnAsTyped(label), label.textContent ?? '').toBe(true);
  expect(drawnAsTyped(screen.getByPlaceholderText('e.g. 2d6+3'))).toBe(true);
});

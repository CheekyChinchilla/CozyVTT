/**
 * The roll modes a creature's Roll... offers, the same on every path to it:
 * the picker handed the campaign's game system, the map's token menu and
 * the initiative tracker's. They are those of the system the creature's
 * stat block belongs to: the one its label names, where the page holds it,
 * and the campaign's otherwise. 5E's and Fantasy d20's own, none in Horror
 * d100, an installed package's creature's where it allows advantage, and
 * 5E's for an unlabelled block in a campaign with no system, one CozyVTT
 * does not know, or an installed package, whose unlabelled stat blocks are
 * 5E's.
 *
 * The map's stand-ins are those of MapCanvasPreparing.test.tsx, the
 * tracker's those of InitiativeTrackerMenu.test.tsx, sharing one campaign.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { CampaignMap, CombatantEntry, NpcStatBlock, Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const h = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const state = { gameSystem: 'FIFTH_EDITION' as string | null, map: null as unknown };
  const rolled: unknown[] = [];
  return {
    state,
    rolled,
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
    snapshot: () => version,
    set(patch: Partial<typeof state>) {
      Object.assign(state, patch);
      version += 1;
      listeners.forEach((l) => l());
    },
  };
});

vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/CampaignContext', async () => {
  const { useSyncExternalStore } = await import('react');
  const mapActions = (await import('@/test/viewedMapContext')).mapActionsFor(() => h.state.map, () => undefined);
  const noop = () => undefined;
  return {
    useCampaign: () => {
      useSyncExternalStore(h.subscribe, h.snapshot);
      return {
        currentMap: h.state.map,
        viewedMap: h.state.map,
        setCurrentMap: noop,
        ...mapActions,
        userRole: 'GM',
        campaign: {
          id: 'campaign-1', name: 'Fen Road', status: 'ACTIVE', spiritLayerEnabled: false,
          memberships: [], characters: [], gameSystem: h.state.gameSystem,
        },
        updateCampaignSpiritLayer: noop,
        gmViewBothPlanes: false,
        playerSpiritVisible: false,
        setPlayerSpiritVisible: noop,
        activeVibeEffect: null,
        updateVibe: noop,
        activeAtmosphereEffect: null,
        characterHpCache: {},
      };
    },
  };
});

vi.mock('@/contexts/WebSocketContext', async () => {
  const { useSyncExternalStore } = await import('react');
  const raw = { on: () => raw, off: () => raw, emit: () => raw };
  const client = new Proxy({
    getSocket: () => raw,
    rollDice: (roll: unknown) => { h.rolled.push(roll); return Promise.resolve({ ok: true, id: 'roll-1' }); },
  } as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      return () => () => undefined;
    },
  });
  return {
    useWebSocket: () => {
      useSyncExternalStore(h.subscribe, h.snapshot);
      return { socket: client, joinedEpoch: 1, status: 'connected', reconnectCount: 0, isConnected: true };
    },
  };
});

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me', displayName: 'Me', platformRole: 'USER' } }) }));
vi.mock('@/services/map.service', () => ({
  default: { updateMap: vi.fn().mockResolvedValue({}), getMaps: vi.fn().mockResolvedValue([]), getMap: vi.fn() },
}));
vi.mock('@/services/api', () => {
  const client = new Proxy({}, { get: () => vi.fn().mockResolvedValue({}) });
  return { api: client, default: client };
});

import NpcRollPicker from '../NpcRollPicker';
import MapCanvas from '../MapCanvas';
import InitiativeTracker from '../InitiativeTracker';
import { useGameStore } from '@/stores/gameStore';

const marshSprite: NpcStatBlock = {
  ac: 15,
  hpMax: 7,
  speed: '30 ft.',
  abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 },
  skills: { stealth: 6 },
  challengeRating: '1/4',
  actions: [{ name: 'Reed Dart', description: 'Ranged Weapon Attack: +3 to hit. Hit: 4 (1d6 + 1) piercing damage.' }],
};

const sprite: Token = {
  id: 'tok-sprite', name: 'Marsh Sprite', characterId: null, imageUrl: '', position: { x: 0, y: 19 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, statBlock: marshSprite,
};

const MAP = {
  id: 'map-1', campaignId: 'campaign-1', name: 'Fen', imageUrl: '/api/assets/maps/x', width: 20, height: 20, gridSize: 50,
  tokens: [], wallSegments: [], lights: [], fogEnabled: false, lightingEnabled: false, globalIllumination: true,
  explorationEnabled: false,
} as unknown as CampaignMap;

const ADVANTAGE_PACKAGE = 'package that allows advantage';
const PLAIN_PACKAGE = 'package that does not';
const STANDARD = ['Normal', 'Advantage', 'Disadvantage'];

/**
 * Each campaign: what it holds as its game system, the modes its creature
 * rolls offer (null for none), and the attack as it is rolled in the
 * second of them, or as it is when there are none; null where the stat
 * block gives no attack roll.
 */
const CAMPAIGNS: ReadonlyArray<[string, string | null, string[] | null, string | null]> = [
  ['5E', 'FIFTH_EDITION', STANDARD, '2d20kh1+3'],
  ['Fantasy d20', 'FANTASY_D20', ['Normal', 'Fortune', 'Misfortune'], '2d20kh1+3'],
  ['Horror d100', 'HORROR_D100', null, null],
  ['no system', null, STANDARD, '2d20kh1+3'],
  ['a system CozyVTT does not know', 'SOMETHING_ELSE', STANDARD, '2d20kh1+3'],
  ['an installed package that allows advantage', ADVANTAGE_PACKAGE, STANDARD, '2d20kh1+3'],
  ['an installed package that does not', PLAIN_PACKAGE, STANDARD, '2d20kh1+3'],
];

/**
 * The value the campaign holds, with the package held as the page holds it
 * once its definition has come. An unlabelled stat block there is a 5E
 * one, made before the package had creatures, and has 5E's roll modes; a
 * package creature's are in packageCreatureRolls.test.tsx.
 */
function campaignSystem(given: string | null): string | null {
  if (given !== ADVANTAGE_PACKAGE && given !== PLAIN_PACKAGE) return given;
  const definition = examplePackage();
  definition.dice = { ...definition.dice, advantage: given === ADVANTAGE_PACKAGE };
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
  return EXAMPLE_ID;
}

const MODE_NAMES = new Set(['Normal', 'Advantage', 'Disadvantage', 'Fortune', 'Misfortune']);

/** The modes the open picker's Roll mode list names, in order; null where it offers none. */
function offeredModes(): string[] | null {
  if (screen.queryByText('Roll mode') === null) return null;
  fireEvent.click(screen.getByRole('button', { name: 'Roll mode: Normal' }));
  // The first is the list's button, which names the mode chosen.
  return screen.getAllByRole('button').map((button) => button.textContent ?? '').filter((name) => MODE_NAMES.has(name)).slice(1);
}

/** Chooses the second mode where there are modes, then rolls the attack; null where there is no attack roll. */
async function rollAttack(modes: string[] | null, sent: () => unknown[]): Promise<string | null> {
  if (modes !== null) fireEvent.click(screen.getByRole('button', { name: modes[1] }));
  const attack = screen.queryByRole('button', { name: 'Reed Dart (Attack +3)' });
  if (attack === null) return null;
  await act(async () => { fireEvent.click(attack); });
  return (sent()[0] as { expression: string }).expression;
}

const PATHS: ReadonlyArray<[string, (system: string | null, creature?: Token) => Promise<() => unknown[]>]> = [
  ['the picker handed the campaign\'s system', async (system, creature = sprite) => {
    const onRoll = vi.fn();
    render(<NpcRollPicker token={creature} gameSystem={system} onRoll={onRoll} onClose={() => undefined} anchorX={0} anchorY={0} />);
    return () => onRoll.mock.calls.map(([expression]) => ({ expression }));
  }],
  ['the map\'s Roll...', async (_system, creature = sprite) => {
    render(<MapCanvas />);
    act(() => { useGameStore.getState().setTokens([creature], 'map-1'); });
    const surface = document.querySelector<HTMLCanvasElement>('canvas[class*="cursor-"]')!;
    fireEvent.contextMenu(surface, { clientX: 25, clientY: 25 });
    fireEvent.click(screen.getByText('Roll...'));
    return () => h.rolled;
  }],
  ['the initiative tracker\'s Roll...', async (_system, creature = sprite) => {
    act(() => {
      useGameStore.getState().setTokens([creature], 'map-1');
      const entry: CombatantEntry = {
        tokenId: sprite.id, mapId: 'map-1', name: sprite.name, imageUrl: '', initiative: 10, hp: null, type: 'npc', disposition: null, characterId: null,
      };
      useGameStore.getState().setCombatState({ active: false, round: 0, currentTokenId: null, combatants: [entry] });
    });
    render(<InitiativeTracker />);
    fireEvent.contextMenu(screen.getByText('Marsh Sprite'), { clientX: 40, clientY: 60 });
    fireEvent.click(screen.getByRole('button', { name: 'Roll...' }));
    return () => h.rolled;
  }],
];

beforeAll(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => null, configurable: true });
  class RO { observe() {} unobserve() {} disconnect() {} }
  Object.defineProperty(window, 'ResizeObserver', { value: RO, configurable: true });
});

beforeEach(() => {
  clearInstalledSystems();
  h.rolled.length = 0;
  act(() => { useGameStore.getState().clearGameState(); });
  h.set({ map: MAP, gameSystem: 'FIFTH_EDITION' });
});

afterEach(() => clearInstalledSystems());

describe.each(PATHS)('a creature\'s roll modes from %s', (_path, open) => {
  it.each(CAMPAIGNS)('in a campaign of %s', async (_case, given, modes, attack) => {
    const system = campaignSystem(given);
    h.set({ gameSystem: system });
    const sent = await open(system);
    const offered = offeredModes();
    expect(offered).toEqual(modes);
    expect(await rollAttack(offered, sent)).toBe(attack);
  });
});

/**
 * A stat block labelled with a game system, in a campaign of another: the
 * label it carries, the campaign's system, the modes offered and the
 * attack as rolled in the second of them (null where there is none).
 */
const LABELLED: ReadonlyArray<[string, string, string | null, string[] | null, string | null]> = [
  ['a 5E creature in a Horror d100 campaign', 'FIFTH_EDITION', 'HORROR_D100', STANDARD, '2d20kh1+3'],
  ['a 5E creature in a Fantasy d20 campaign', 'FIFTH_EDITION', 'FANTASY_D20', STANDARD, '2d20kh1+3'],
  ['a 5E creature in a campaign of a package that does not allow advantage', 'FIFTH_EDITION', PLAIN_PACKAGE, STANDARD, '2d20kh1+3'],
  ['a Fantasy d20 creature in a campaign with no system', 'FANTASY_D20', null, ['Normal', 'Fortune', 'Misfortune'], '2d20kh1+3'],
  ['a Horror d100 creature in a 5E campaign', 'HORROR_D100', 'FIFTH_EDITION', null, null],
  ['a creature labelled with a system CozyVTT does not know, in a Fantasy d20 campaign', 'SOMETHING_ELSE', 'FANTASY_D20', ['Normal', 'Fortune', 'Misfortune'], '2d20kh1+3'],
];

describe.each(PATHS)('a labelled creature\'s roll modes from %s', (_path, open) => {
  it.each(LABELLED)('for %s', async (_case, label, given, modes, attack) => {
    const system = campaignSystem(given);
    h.set({ gameSystem: system });
    const labelled: Token = { ...sprite, statBlock: { ...marshSprite, gameSystem: label } };
    const sent = await open(system, labelled);
    const offered = offeredModes();
    expect(offered).toEqual(modes);
    expect(await rollAttack(offered, sent)).toBe(attack);
  });
});

describe('a package creature\'s Roll... in its campaign', () => {
  it('offers the roll modes once the page holds the definition, where the package allows advantage', () => {
    holdListedSystems([exampleRow()]);
    const creature: Token = { ...sprite, statBlock: { ...marshSprite, gameSystem: EXAMPLE_ID, values: { grit: 60 } } };
    render(<NpcRollPicker token={creature} gameSystem={EXAMPLE_ID} onRoll={vi.fn()} onClose={() => undefined} anchorX={0} anchorY={0} />);
    expect(offeredModes()).toBeNull();

    const definition = examplePackage();
    definition.dice = { ...definition.dice, advantage: true };
    act(() => { holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition); });
    expect(offeredModes()).toEqual(STANDARD);
  });
});

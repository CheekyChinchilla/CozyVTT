/**
 * A game system an administrator installed as a package, once the page holds
 * it: the guards answer for it, the places that name a system name it, and
 * the places that play by a system's rules at the table play it as no system
 * until they learn a package's rules.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CampaignRole, type RosterMember } from '@/types';
import {
  FLEXIBLE_SYSTEM_LABEL, UNSUPPORTED_SYSTEM_LABEL, gameSystemName, isBuiltInOrNoSystem, isGameSystem, isSupportedOrNoSystem,
  playedBuiltInSystem, playedGameSystem,
} from '@/constants/game-systems';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { BUILT_IN_ROWS, EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { useGameStore } from '@/stores/gameStore';

const getCampaignCharacters = vi.fn();
const socket = { on: vi.fn(), off: vi.fn() };

vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign: { id: 'c1', memberships: [] }, currentMap: null, viewedMap: null, userRole: 'GM' }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'dm' } }) }));
vi.mock('@/services/api', () => {
  const client = { getCampaignCharacters: (...a: unknown[]) => getCampaignCharacters(...a) };
  return { api: client, default: client };
});

import CampaignRoster from '@/components/campaign/CampaignRoster';

beforeEach(() => {
  clearInstalledSystems();
  getCampaignCharacters.mockReset();
  useGameStore.getState().clearGameState();
});

describe('the four guards, for an installed package', () => {
  it('name a listed package by its name, and one the page does not hold as Unsupported system', () => {
    expect(gameSystemName(EXAMPLE_ID)).toBe(UNSUPPORTED_SYSTEM_LABEL);
    holdListedSystems([...BUILT_IN_ROWS, exampleRow()]);
    expect(gameSystemName(EXAMPLE_ID)).toBe('Brine & Bellows');
    expect(gameSystemName('another-game')).toBe(UNSUPPORTED_SYSTEM_LABEL);
    expect(gameSystemName(null)).toBe(FLEXIBLE_SYSTEM_LABEL);
  });

  it('count a held package as supported, by the list or by its definition alone', () => {
    expect(isSupportedOrNoSystem(EXAMPLE_ID)).toBe(false);
    holdListedSystems([exampleRow()]);
    expect(isSupportedOrNoSystem(EXAMPLE_ID)).toBe(true);
    clearInstalledSystems();
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
    expect(isSupportedOrNoSystem(EXAMPLE_ID)).toBe(true);
    expect(isSupportedOrNoSystem('another-game')).toBe(false);
  });

  it('play a campaign on a held package by its package, and on one the page does not hold as none', () => {
    expect(playedGameSystem(EXAMPLE_ID)).toBeNull();
    holdListedSystems([exampleRow()]);
    expect(playedGameSystem(EXAMPLE_ID)).toBe(EXAMPLE_ID);
    expect(playedGameSystem('FIFTH_EDITION')).toBe('FIFTH_EDITION');
    expect(playedGameSystem('')).toBeNull();
  });

  it('leave a package out of what CozyVTT ships, so the table plays it as none and a file of it stays refused', () => {
    holdListedSystems([exampleRow()]);
    expect(isGameSystem(EXAMPLE_ID)).toBe(false);
    expect(playedBuiltInSystem(EXAMPLE_ID)).toBeNull();
    expect(playedBuiltInSystem('HORROR_D100')).toBe('HORROR_D100');
    expect(isBuiltInOrNoSystem(EXAMPLE_ID)).toBe(false);
    expect(isBuiltInOrNoSystem(null)).toBe(true);
    expect(isBuiltInOrNoSystem('FANTASY_D20')).toBe(true);
  });
});

describe('a character on an installed package', () => {
  it('is shown on its roster row by the package\'s short label and tint', async () => {
    holdListedSystems([exampleRow({ tint: 'purple' })]);
    getCampaignCharacters.mockResolvedValue({
      roster: [{
        userId: 'p1', userName: 'Ash', userAvatar: null, role: CampaignRole.PLAYER, joinedAt: '2026-10-01T00:00:00.000Z',
        characters: [{ id: 'c0', name: 'Wren Tallow', tokenImageUrl: null, gameSystem: EXAMPLE_ID, userId: 'p1', hp: null }],
      } satisfies RosterMember],
    });
    render(<CampaignRoster />);

    await screen.findByText('Wren Tallow');
    expect(screen.queryByText(UNSUPPORTED_SYSTEM_LABEL)).toBeNull();
    expect(screen.getByText('B&B').className).toContain('text-accent-ink');
  });
});

// Nothing at the table plays a package as no system any more. The token
// editor's conditions and the map's badges follow the package
// (NpcQuickEditorPackageConditions.test.tsx, MapCanvasPackageConditions.test.tsx),
// and so does a creature's Temporary HP... (temporaryHp.test.ts). The
// Creature Library's list is limited to the campaign's system as the table
// plays it, a built-in one or a package the page holds
// (CreatureLibraryPackageFilter.test.tsx); this check keeps it on that answer.
describe('the Creature Library\'s list', () => {
  const SOURCES = import.meta.glob<string>(
    ['/src/components/campaign/CreatureLibrary.tsx'],
    { query: '?raw', import: 'default', eager: true },
  );

  it.each(Object.keys(SOURCES))('%s asks for the system as the table plays it, a package included', (file) => {
    const source = SOURCES[file];
    expect(source).toMatch(/const campaignSystem = playedGameSystem\(campaign\?\.gameSystem\)/);
    expect(source).not.toMatch(/playedBuiltInSystem\(/);
  });

  it('are all read', () => {
    expect(Object.keys(SOURCES)).toHaveLength(1);
  });
});

// The stat block screens (the token editor's editor and viewer, the token
// template editor's, the Creature Library's form and rows) are handed the
// campaign's own system, an installed package's id among them. The editors
// play a package as none and never write its id into a stat block
// (creatureEditorSystems.test.tsx, TokenTemplateLibraryPackageSystem.test.tsx);
// the viewer shows a package's creature as its `creatures` block describes it
// (PackageStatBlockView.test.tsx).
describe('the places that hand the stat block screens the campaign\'s own system', () => {
  const SOURCES = import.meta.glob<string>(
    [
      '/src/components/campaign/NpcQuickEditor.tsx', '/src/components/campaign/TokenTemplateLibrary.tsx',
      '/src/components/campaign/CreatureLibrary.tsx',
    ],
    { query: '?raw', import: 'default', eager: true },
  );

  it.each(Object.keys(SOURCES))('%s hands them the campaign\'s system as stored', (file) => {
    expect(SOURCES[file]).toMatch(/campaign\?\.gameSystem \?\? null/);
    expect(SOURCES[file]).not.toMatch(/gameSystem=\{playedGameSystem\(/);
  });

  it('the Creature Library hands them the stored system, never the one its list is limited by', () => {
    const source = SOURCES['/src/components/campaign/CreatureLibrary.tsx'];
    expect(source).toMatch(/const creatureSystem = campaign\?\.gameSystem \?\? null;/);
    expect(source).not.toMatch(/gameSystem=\{campaignSystem\}/);
  });

  it('are all read', () => {
    expect(Object.keys(SOURCES)).toHaveLength(3);
  });
});

// A creature's Roll... asks game-systems/creatureRolls.ts with the
// campaign's own value, which answers a package by its entry
// (creatureRollModes.test.tsx).
describe('the places that open a creature\'s Roll...', () => {
  const SOURCES = import.meta.glob<string>(
    ['/src/components/campaign/InitiativeTracker.tsx', '/src/components/campaign/MapCanvas.tsx'],
    { query: '?raw', import: 'default', eager: true },
  );

  it.each(Object.keys(SOURCES))('%s hands the picker the campaign\'s own system', (file) => {
    const source = SOURCES[file];
    expect(source).toMatch(/<NpcRollPicker[^>]*gameSystem=\{campaign\?\.gameSystem \?\? null\}/);
    expect(source).not.toMatch(/playedBuiltInSystem\(|playedGameSystem\(/);
  });

  it('are all read', () => {
    expect(Object.keys(SOURCES)).toHaveLength(2);
  });
});

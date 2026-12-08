/**
 * The colours and the label of a game system wherever one is shown small:
 * the badge on cards and the chip beside a character in the roster. The two
 * draw a system this build does not know differently, and a character with
 * no system has no chip in the roster.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CampaignRole, type GameSystem, type RosterMember } from '@/types';
import { useGameStore } from '@/stores/gameStore';
import GameSystemBadge from '@/components/common/GameSystemBadge';

const getCampaignCharacters = vi.fn();
const socket = { on: vi.fn(), off: vi.fn() };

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

import CampaignRoster from '../CampaignRoster';

const system = (value: string | null) => value as GameSystem | null;

beforeEach(() => {
  getCampaignCharacters.mockReset();
  useGameStore.getState().clearGameState();
});

describe('the badge', () => {
  it.each([
    ['FIFTH_EDITION', '5E', '5E (SRD 5.1)', 'bg-danger/10 text-danger-ink border-danger/30'],
    ['FANTASY_D20', 'ORC d20', 'Fantasy d20 (ORC)', 'bg-info/10 text-info-ink border-info/30'],
    ['HORROR_D100', 'd100', 'Horror d100', 'bg-success/10 text-success-ink border-success/30'],
  ])('draws %s as %s in its tint, with the full name to hover for', (value, short, full, tint) => {
    const { unmount } = render(<GameSystemBadge gameSystem={system(value)} />);
    const badge = screen.getByText(short);
    expect(badge.className.split(/\s+/)).toEqual(expect.arrayContaining(tint.split(' ')));
    expect(badge).toHaveAttribute('title', full);
    unmount();

    render(<GameSystemBadge gameSystem={system(value)} showFull />);
    const whole = screen.getByText(full);
    expect(whole.className.split(/\s+/)).toEqual(expect.arrayContaining(tint.split(' ')));
    expect(whole).not.toHaveAttribute('title');
  });

  it.each([
    [null, 'Flexible'],
    ['', 'Flexible'],
    ['SOMETHING_ELSE', 'Unsupported system'],
    ['constructor', 'Unsupported system'],
  ])('draws %s plainly, as %s, with nothing to hover for', (value, label) => {
    for (const showFull of [false, true]) {
      const { unmount } = render(<GameSystemBadge gameSystem={system(value)} showFull={showFull} />);
      const badge = screen.getByText(label);
      expect(badge.className.split(/\s+/)).toEqual(expect.arrayContaining(['bg-surface', 'text-ink-muted', 'border-ink/20']));
      expect(badge).not.toHaveAttribute('title');
      unmount();
    }
  });
});

describe('the roster\'s chip', () => {
  const show = async (values: (string | null)[]) => {
    getCampaignCharacters.mockResolvedValue({
      roster: [{
        userId: 'p1', userName: 'Ash', userAvatar: null, role: CampaignRole.PLAYER, joinedAt: '2026-10-01T00:00:00.000Z',
        characters: values.map((gameSystem, i) => ({ id: `c${i}`, name: `Hero ${i}`, tokenImageUrl: null, gameSystem: system(gameSystem), userId: 'p1', hp: null })),
      } satisfies RosterMember],
    });
    render(<CampaignRoster />);
    await screen.findByText('Hero 0');
  };
  const chipOf = (name: string) => screen.getByText(name).nextElementSibling;

  it('draws each system by its short name in its tint, without the border', async () => {
    await show(['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100']);
    expect([0, 1, 2].map((i) => [chipOf(`Hero ${i}`)?.textContent, chipOf(`Hero ${i}`)?.className])).toEqual([
      ['5E', 'text-xs px-1.5 py-0.5 rounded font-medium min-w-0 max-w-[45%] pointer-coarse:max-w-full truncate bg-danger/10 text-danger-ink'],
      ['ORC d20', 'text-xs px-1.5 py-0.5 rounded font-medium min-w-0 max-w-[45%] pointer-coarse:max-w-full truncate bg-info/10 text-info-ink'],
      ['d100', 'text-xs px-1.5 py-0.5 rounded font-medium min-w-0 max-w-[45%] pointer-coarse:max-w-full truncate bg-success/10 text-success-ink'],
    ]);
  });

  it('draws a system this build does not know as Unsupported system, in its own plain colours', async () => {
    await show(['SOMETHING_ELSE', 'constructor']);
    for (const name of ['Hero 0', 'Hero 1']) {
      expect(chipOf(name)?.textContent).toBe('Unsupported system');
      expect(chipOf(name)?.className).toBe('text-xs px-1.5 py-0.5 rounded font-medium min-w-0 max-w-[45%] pointer-coarse:max-w-full truncate bg-ink/10 text-ink');
    }
  });

  it('draws none for a character with no system', async () => {
    await show([null, '']);
    expect(chipOf('Hero 0')).toBeNull();
    expect(chipOf('Hero 1')).toBeNull();
  });
});

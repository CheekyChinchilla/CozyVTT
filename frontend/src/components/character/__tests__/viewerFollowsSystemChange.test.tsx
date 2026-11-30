/**
 * A sheet open at the table while an administrator changes the game system
 * package its campaign is on, as removing it does (the server converts the
 * character to a Flexible sheet): the campaign is sent `gameSystem.changed`,
 * and the window loads the character again, so it shows the sheet stored
 * now, and an edit opened from it starts from that sheet.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import type { Character, CampaignMembership } from '@/types';
import CharacterSheetViewerModal from '../CharacterSheetViewerModal';

type Handler = (data: unknown) => void;
const handlers = vi.hoisted(() => new Map<string, Handler[]>());
const getCharacter = vi.hoisted(() => vi.fn());

vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner', platformRole: 'USER' } }) }));
vi.mock('@/contexts/WebSocketContext', () => ({
  useOptionalWebSocket: () => ({
    socket: {
      rollDice: vi.fn(),
      emitHitDiceSpend: vi.fn(),
      on: (event: string, handler: Handler) => { handlers.set(event, [...(handlers.get(event) ?? []), handler]); },
      off: (event: string, handler: Handler) => { handlers.set(event, (handlers.get(event) ?? []).filter((each) => each !== handler)); },
    },
  }),
}));
vi.mock('@/services/api', () => ({ api: { getCharacter } }));
vi.mock('../../character-sheets/fifth-edition/FifthEditionCharacterView', () => ({
  FifthEditionCharacterView: () => <p>The 5E sheet</p>,
}));

const character = {
  id: 'char-1', userId: 'owner', name: 'Maren Tolk', gameSystem: 'FIFTH_EDITION', data: {}, campaignId: 'camp-1',
} as unknown as Character;
const membership = { userId: 'owner', campaignId: 'camp-1', role: 'PLAYER', characterIds: ['char-1'] } as unknown as CampaignMembership;

const changed = (campaignId: string) => ({ campaignId, gameSystem: 'brine-and-bellows', change: 'removed' });

function send(event: string, data: unknown) {
  act(() => { for (const handler of handlers.get(event) ?? []) handler(data); });
}

beforeEach(() => {
  handlers.clear();
  getCharacter.mockReset();
  getCharacter.mockResolvedValue({
    character: {
      ...character, gameSystem: null,
      data: { sections: [{ id: 'story', title: 'Story so far', type: 'text', value: 'Born on the tide flats' }] },
    },
  });
});

describe('a sheet open when its campaign\'s game system package changes', () => {
  it('loads the character again and shows the sheet stored now', async () => {
    render(<CharacterSheetViewerModal character={character} campaignId="camp-1" membership={membership} onClose={() => {}} />);
    expect(screen.getByText('The 5E sheet')).toBeInTheDocument();
    send('gameSystem.changed', changed('camp-1'));
    await waitFor(() => expect(getCharacter).toHaveBeenCalledWith('char-1'));
    expect(await screen.findByText('Born on the tide flats')).toBeInTheDocument();
  });

  it('leaves it as it is for another campaign', async () => {
    render(<CharacterSheetViewerModal character={character} campaignId="camp-1" membership={membership} onClose={() => {}} />);
    send('gameSystem.changed', changed('camp-2'));
    await act(async () => { await Promise.resolve(); });
    expect(getCharacter).not.toHaveBeenCalled();
  });
});

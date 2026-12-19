/**
 * The sheet's window keeps the newest copy of its character by `updatedAt`.
 * A live update that arrives after a newer copy the window holds, such as its
 * own save's answer, used to put the sheet back. It now takes an update only
 * when it is at least as new, as the Roll... menu does, keeps the owner it
 * loaded, and every other copy it is handed is held to the same rule: the
 * fetch after hit points changed at the table, the fetch after its game
 * system changed, the fetch after its editor saved, the answer of a value
 * discarded, and the answer of a number changed or set back after a roll.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CampaignRole, type Character, type CampaignMembership, type CharacterData } from '@/types';
import type { SheetViewProps } from '@/game-systems/sheetWindows';
import CharacterSheetViewerModal from '../CharacterSheetViewerModal';

type Handler = (payload: unknown) => void;
type Answer = { character: Character };
const h = vi.hoisted(() => ({
  handlers: new Map<string, (payload: unknown) => void>(),
  getCharacter: vi.fn(),
  discardCharacterRetired: vi.fn(),
  // The copy a number set back after a roll is answered with.
  setBack: { current: null as Character | null },
}));

vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gm', platformRole: 'USER' } }) }));
vi.mock('@/contexts/WebSocketContext', () => ({
  useOptionalWebSocket: () => ({
    socket: {
      rollDice: vi.fn().mockResolvedValue({ ok: true, id: 'r' }),
      emitHitDiceSpend: vi.fn(),
      on: (event: string, handler: Handler) => h.handlers.set(event, handler),
      off: (event: string) => h.handlers.delete(event),
    },
  }),
}));
vi.mock('@/services/api', () => ({
  api: {
    getCharacter: (id: string) => h.getCharacter(id),
    discardCharacterRetired: (id: string, partId: string) => h.discardCharacterRetired(id, partId),
  },
}));
// The sheet, with a control for each copy the window can be handed back.
vi.mock('@/game-systems/sheetWindows', () => ({
  renderSheetView: (_entry: unknown, { character, onEdit, onDiscardRetired, afterRoll }: SheetViewProps) => (
    <div>
      <p>HP {(character.data as { hp: { current: number } }).hp.current}</p>
      <button type="button" onClick={onEdit}>Edit</button>
      <button type="button" onClick={() => void onDiscardRetired?.('gone')}>Discard</button>
      <button type="button" onClick={() => { if (h.setBack.current) afterRoll?.({ kind: 'saved', character: h.setBack.current, said: '' }); }}>Set back</button>
    </div>
  ),
}));
vi.mock('../CharacterSheetEditorModal', () => ({
  default: ({ onSaved }: { onSaved: () => void }) => <button type="button" onClick={onSaved}>Saved in the editor</button>,
}));

const at = (minute: number) => `2026-01-01T00:${String(minute).padStart(2, '0')}:00.000Z`;

/** Aldra with `current` hit points, as stored at `minute`; the owner only where the server names it. */
function aldra(current: number, minute: number, id = 'char-1', withOwner = false): Character {
  const data = { hp: { current, maximum: 20, temporary: 0 } } as CharacterData;
  return {
    id, userId: 'owner', name: 'Aldra', gameSystem: 'FIFTH_EDITION', campaignId: 'camp-1', updatedAt: at(minute), createdAt: at(0), tokenImageUrl: null, data,
    ...(withOwner ? { user: { id: 'owner', displayName: 'Owner Name', avatarUrl: null } } : {}),
  };
}

const membership: CampaignMembership = { id: 'm-1', userId: 'gm', campaignId: 'camp-1', role: CampaignRole.GM, characterIds: [], joinedAt: at(0) };
const hear = (event: string, payload: unknown) => act(() => { h.handlers.get(event)?.(payload); });

function open(held: Character) {
  render(<CharacterSheetViewerModal character={held} campaignId="camp-1" membership={membership} onClose={() => undefined} />);
}

/** A promise answered when the test says, for an answer that arrives late. */
function late() {
  let answer: (value: Answer) => void = () => undefined;
  const promise = new Promise<Answer>((resolve) => { answer = resolve; });
  return { promise, answer: (value: Answer) => act(async () => { answer(value); }) };
}

beforeEach(() => {
  h.handlers.clear();
  h.getCharacter.mockReset();
  h.discardCharacterRetired.mockReset();
  h.setBack.current = null;
});

describe("the sheet's window and live updates of its character", () => {
  it('keeps a newer copy over an older update heard after it', () => {
    open(aldra(12, 20, 'char-1', true));
    hear('character.updated', { characterId: 'char-1', character: aldra(20, 10) });
    expect(screen.getByText('HP 12')).toBeInTheDocument();
  });

  it('takes a newer update, keeping the owner it loaded', () => {
    open(aldra(12, 20, 'char-1', true));
    hear('character.updated', { characterId: 'char-1', character: aldra(7, 30) });
    expect(screen.getByText('HP 7')).toBeInTheDocument();
    expect(screen.getByText('Player: Owner Name')).toBeInTheDocument();
  });

  it('ignores an update of another character and one that carries no sheet', () => {
    open(aldra(12, 20));
    hear('character.updated', { characterId: 'char-2', character: aldra(3, 30, 'char-2') });
    hear('character.updated', { characterId: 'char-1', tokensChanged: true });
    expect(screen.getByText('HP 12')).toBeInTheDocument();
  });

  it('keeps a newer copy heard while the fetch after a change of hit points was on its way', async () => {
    let answer: (value: { character: Character }) => void = () => undefined;
    h.getCharacter.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    open(aldra(12, 20));
    hear('character.hp.updated', { characterId: 'char-1', hp: { current: 9, max: 20, temp: 0 } });
    hear('character.updated', { characterId: 'char-1', character: aldra(5, 40) });
    expect(screen.getByText('HP 5')).toBeInTheDocument();
    await act(async () => { answer({ character: aldra(9, 30) }); });
    expect(screen.getByText('HP 5')).toBeInTheDocument();
  });

  it('takes the fetch after a change of hit points where it is the newest', async () => {
    h.getCharacter.mockResolvedValue({ character: aldra(9, 30) });
    open(aldra(12, 20));
    hear('character.hp.updated', { characterId: 'char-1', hp: { current: 9, max: 20, temp: 0 } });
    await waitFor(() => expect(screen.getByText('HP 9')).toBeInTheDocument());
  });
});

describe("every other copy the sheet's window is handed", () => {
  it('keeps a newer copy over an older one fetched after its game system changed', async () => {
    const fetch = late();
    h.getCharacter.mockReturnValueOnce(fetch.promise);
    open(aldra(12, 20));
    hear('gameSystem.changed', { campaignId: 'camp-1' });
    hear('character.updated', { characterId: 'char-1', character: aldra(5, 40) });
    await fetch.answer({ character: aldra(9, 30, 'char-1', true) });
    expect(screen.getByText('HP 5')).toBeInTheDocument();
  });

  it('keeps a newer copy over an older one fetched after its editor saved', async () => {
    const fetch = late();
    h.getCharacter.mockReturnValueOnce(fetch.promise);
    open(aldra(12, 20));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Saved in the editor' }));
    hear('character.updated', { characterId: 'char-1', character: aldra(5, 40) });
    await fetch.answer({ character: aldra(9, 30, 'char-1', true) });
    expect(screen.getByText('HP 5')).toBeInTheDocument();
  });

  it('keeps a newer copy over the older answer of a value discarded', async () => {
    const discard = late();
    h.discardCharacterRetired.mockReturnValueOnce(discard.promise);
    open(aldra(12, 20));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    hear('character.updated', { characterId: 'char-1', character: aldra(5, 40) });
    await discard.answer({ character: aldra(9, 30, 'char-1', true) });
    expect(screen.getByText('HP 5')).toBeInTheDocument();
  });

  it('keeps a newer copy over the older answer of a number set back after a roll', () => {
    open(aldra(12, 20));
    hear('character.updated', { characterId: 'char-1', character: aldra(5, 40) });
    h.setBack.current = aldra(9, 30, 'char-1', true);
    fireEvent.click(screen.getByRole('button', { name: 'Set back' }));
    expect(screen.getByText('HP 5')).toBeInTheDocument();
  });

  it('takes each of those answers where it is the newest, keeping the owner it loaded', async () => {
    h.getCharacter.mockResolvedValueOnce({ character: aldra(9, 30) });
    open(aldra(12, 20, 'char-1', true));
    hear('gameSystem.changed', { campaignId: 'camp-1' });
    await waitFor(() => expect(screen.getByText('HP 9')).toBeInTheDocument());

    h.getCharacter.mockResolvedValueOnce({ character: aldra(8, 31) });
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Saved in the editor' }));
    await waitFor(() => expect(screen.getByText('HP 8')).toBeInTheDocument());

    h.discardCharacterRetired.mockResolvedValueOnce({ character: aldra(7, 32) });
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(screen.getByText('HP 7')).toBeInTheDocument());

    h.setBack.current = aldra(6, 33);
    fireEvent.click(screen.getByRole('button', { name: 'Set back' }));
    expect(screen.getByText('HP 6')).toBeInTheDocument();
    expect(screen.getByText('Player: Owner Name')).toBeInTheDocument();
  });
});

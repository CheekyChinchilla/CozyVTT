/**
 * An open Roll... menu follows its character. Its hosts open it with the
 * character's id, and it fetched the character once: a number that goes back
 * after a roll changed on the sheet meanwhile, in another window or by
 * another reader, was not shown, its rolls kept the old dice, and its plus
 * saved from the old number. It now takes the character a live
 * `character.updated` carries, and loads it again on `character.hp.updated`,
 * as the sheet's window does; the newest by `updatedAt` wins.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Character, CharacterData, SystemId } from '@/types';
import type { PackageField, SystemPackage } from '@/utils/rules/packageDefinition';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import CharacterRollPicker from '../CharacterRollPicker';

type SaveBody = { data: Record<string, unknown>; updatedAt: string; gameSystem: string | null; systemChecksum: string };
type Handler = (payload: unknown) => void;

const h = vi.hoisted(() => ({
  getCharacter: vi.fn(),
  updateCharacter: vi.fn<(id: string, body: SaveBody) => Promise<unknown>>(),
  handlers: new Map<string, (payload: unknown) => void>(),
}));

vi.mock('@/services/api', () => {
  const client = {
    getCharacter: (id: string) => h.getCharacter(id),
    updateCharacter: (id: string, body: SaveBody) => h.updateCharacter(id, body),
    getGameSystemDefinition: () => new Promise(() => undefined),
    listGameSystems: async () => [],
  };
  return { api: client, default: client };
});
vi.mock('@/contexts/WebSocketContext', () => ({
  useOptionalWebSocket: () => ({
    socket: {
      on: (event: string, handler: Handler) => h.handlers.set(event, handler),
      off: (event: string, handler?: Handler) => {
        if (handler === undefined || h.handlers.get(event) === handler) h.handlers.delete(event);
      },
    },
  }),
}));

/** The example package with Knead, a pool of its rating and Extra dice (0 to 3) that keeps the highest. */
function definition(): SystemPackage {
  const made = examplePackage();
  const makings = made.sheet.sections.find((section) => section.id === 'makings');
  if (makings?.type !== 'group') throw new Error('The example has changed');
  const fields: PackageField[] = [
    { id: 'knead', label: 'Knead rating', type: 'number', min: 0, max: 5 },
    { id: 'knead_pool', label: 'Knead pool', type: 'computed', formula: 'knead + extra_dice', roll: { dice: '{knead_pool}d6kh1', label: 'Knead' } },
  ];
  makings.fields.push(...fields);
  return made;
}

const SHEET = { name: 'Wren Tallow', grit: 41, motto: 'Steady', extra_dice: 0, knead: 1 };

const at = (minute: number) => `2026-01-01T00:${String(minute).padStart(2, '0')}:00.000Z`;

const character = (data: Record<string, unknown>, minute: number): Character => ({
  id: 'char-1', userId: 'owner', campaignId: 'camp-1', gameSystem: EXAMPLE_ID as SystemId, name: 'Wren Tallow', tokenImageUrl: null,
  data: data as CharacterData, createdAt: at(0), updatedAt: at(minute),
  user: { id: 'owner', displayName: 'Owner', avatarUrl: null },
});

/** What the server holds: every read answers it, and each save stores what was sent, at `savedAt`. */
function server(start: Character, savedAt = 30) {
  let current = start;
  h.getCharacter.mockImplementation(async () => ({ character: current }));
  h.updateCharacter.mockImplementation(async (_id, body) => {
    current = { ...current, data: body.data as CharacterData, updatedAt: at(savedAt) };
    return { message: 'Character updated successfully', character: current };
  });
  return { set: (next: Character) => { current = next; } };
}

const saved = (key: string) => h.updateCharacter.mock.calls.map(([, body]) => body.data[key]);

/** Hears a live event as the socket would deliver it. */
const hear = (event: string, payload: unknown) => act(() => { h.handlers.get(event)?.(payload); });

async function open(readerMaySave: (owner: Pick<Character, 'userId'>) => boolean = () => true) {
  render(<CharacterRollPicker characterId="char-1" onRoll={vi.fn().mockResolvedValue(true)} onClose={() => undefined} anchorX={0} anchorY={0} readerMaySave={readerMaySave} />);
  await screen.findByRole('group', { name: 'Extra dice' });
}

const box = () => screen.getByRole('spinbutton', { name: 'Extra dice' });
const roll = (name: string) => screen.queryByRole('button', { name });

beforeEach(() => {
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition())).toBe(true);
  h.getCharacter.mockReset();
  h.updateCharacter.mockReset();
  h.handlers.clear();
});

describe('an open Roll... menu and a change of its character made elsewhere', () => {
  it('takes the character a live update carries: the number, the dice listed, and the next press counting from it', async () => {
    const { set } = server(character(SHEET, 1));
    await open();
    expect(box()).toHaveValue(0);
    expect(roll('Knead (1d6kh1)')).not.toBeNull();

    const changed = character({ ...SHEET, extra_dice: 2 }, 5);
    set(changed);
    hear('character.updated', { characterId: 'char-1', character: changed });
    expect(box()).toHaveValue(2);
    expect(roll('Knead (3d6kh1)')).not.toBeNull();
    expect(roll('Knead (1d6kh1)')).toBeNull();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'One more: Extra dice' })); });
    expect(box()).toHaveValue(3);
    await waitFor(() => expect(h.updateCharacter).toHaveBeenCalledTimes(1));
    expect(saved('extra_dice')).toEqual([3]);
  });

  it('keeps the owner it loaded, which a live update does not carry, for whether the reader may save', async () => {
    server(character(SHEET, 1));
    const maySave = vi.fn((owner: Pick<Character, 'userId'>) => owner.userId === 'owner');
    await open(maySave);
    const { user: _user, ...withoutOwner } = character({ ...SHEET, extra_dice: 1 }, 5);
    hear('character.updated', { characterId: 'char-1', character: withoutOwner });
    expect(box()).toHaveValue(1);
    expect(maySave).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 'owner', user: { id: 'owner', displayName: 'Owner', avatarUrl: null } }));
  });

  it('ignores an update of another character, and one that carries no sheet', async () => {
    server(character(SHEET, 1));
    await open();
    hear('character.updated', { characterId: 'char-2', character: { ...character({ ...SHEET, extra_dice: 3 }, 5), id: 'char-2' } });
    hear('character.updated', { characterId: 'char-1', tokensChanged: true });
    expect(box()).toHaveValue(0);
    expect(roll('Knead (1d6kh1)')).not.toBeNull();
  });

  it('keeps a change saved here over an older version heard after it', async () => {
    server(character(SHEET, 1), 30);
    await open();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'One more: Extra dice' })); });
    await waitFor(() => expect(h.updateCharacter).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    hear('character.updated', { characterId: 'char-1', character: character({ ...SHEET, extra_dice: 0 }, 10) });
    expect(box()).toHaveValue(1);
    expect(roll('Knead (2d6kh1)')).not.toBeNull();
  });

  it('shows the number wanted while its save is on its way, over a newer version heard meanwhile', async () => {
    server(character(SHEET, 1));
    let answer: (value: { character: Character }) => void = () => undefined;
    await open();
    h.getCharacter.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'One more: Extra dice' })); });
    hear('character.updated', { characterId: 'char-1', character: character({ ...SHEET, motto: 'Changed', extra_dice: 0 }, 10) });
    expect(box()).toHaveValue(1);
    await act(async () => { answer({ character: character({ ...SHEET, motto: 'Changed' }, 10) }); });
    await waitFor(() => expect(h.updateCharacter).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(box()).toHaveValue(1));
  });

  it('loads the character again when its hit points change at the table, and not for another character', async () => {
    const { set } = server(character(SHEET, 1));
    await open();
    expect(h.getCharacter).toHaveBeenCalledTimes(1);
    hear('character.hp.updated', { characterId: 'char-2', hp: { current: 1, max: 10, temp: 0 } });
    expect(h.getCharacter).toHaveBeenCalledTimes(1);
    set(character({ ...SHEET, extra_dice: 2 }, 5));
    hear('character.hp.updated', { characterId: 'char-1', hp: { current: 4, max: 10, temp: 0 } });
    await waitFor(() => expect(box()).toHaveValue(2));
    expect(h.getCharacter).toHaveBeenCalledTimes(2);
    expect(roll('Knead (3d6kh1)')).not.toBeNull();
  });

  it('shows nothing heard of the character it showed before, once its host opens it for another', async () => {
    const other = { ...character({ ...SHEET, extra_dice: 0 }, 1), id: 'char-2', name: 'Moss Pell' };
    h.getCharacter.mockImplementation(async (id: string) => ({ character: id === 'char-2' ? other : character(SHEET, 1) }));
    const props = { onRoll: vi.fn(), onClose: () => undefined, anchorX: 0, anchorY: 0, readerMaySave: () => true };
    const { rerender } = render(<CharacterRollPicker characterId="char-1" {...props} />);
    await screen.findByRole('group', { name: 'Extra dice' });
    hear('character.updated', { characterId: 'char-1', character: character({ ...SHEET, extra_dice: 3 }, 50) });
    expect(box()).toHaveValue(3);
    rerender(<CharacterRollPicker characterId="char-2" {...props} />);
    await screen.findByText('Roll for Moss Pell');
    expect(box()).toHaveValue(0);
  });

  it('stops listening once it closes', async () => {
    server(character(SHEET, 1));
    const { unmount } = render(<CharacterRollPicker characterId="char-1" onRoll={vi.fn()} onClose={() => undefined} anchorX={0} anchorY={0} readerMaySave={() => true} />);
    await screen.findByRole('group', { name: 'Extra dice' });
    expect(h.handlers.has('character.updated')).toBe(true);
    unmount();
    expect(h.handlers.has('character.updated')).toBe(false);
    expect(h.handlers.has('character.hp.updated')).toBe(false);
  });
});

/** A read of the character answered when the test says. */
function lateRead() {
  let answer: (value: { character: Character }) => void = () => undefined;
  h.getCharacter.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
  return (value: Character) => act(async () => { answer({ character: value }); });
}

describe('the copies an open Roll... menu hears of its character', () => {
  it('ends on the newer of two reads after hit points changed that answer out of order', async () => {
    server(character(SHEET, 1));
    await open();
    const first = lateRead();
    hear('character.hp.updated', { characterId: 'char-1', hp: { current: 4, max: 10, temp: 0 } });
    const second = lateRead();
    hear('character.hp.updated', { characterId: 'char-1', hp: { current: 3, max: 10, temp: 0 } });
    await second(character({ ...SHEET, extra_dice: 2 }, 7));
    expect(box()).toHaveValue(2);
    await first(character({ ...SHEET, extra_dice: 1 }, 5));
    expect(box()).toHaveValue(2);
    expect(roll('Knead (3d6kh1)')).not.toBeNull();
  });

  it('keeps a newer update heard while a read after hit points changed is on its way', async () => {
    server(character(SHEET, 1));
    await open();
    const read = lateRead();
    hear('character.hp.updated', { characterId: 'char-1', hp: { current: 4, max: 10, temp: 0 } });
    hear('character.updated', { characterId: 'char-1', character: character({ ...SHEET, extra_dice: 3 }, 9) });
    await read(character({ ...SHEET, extra_dice: 1 }, 5));
    expect(box()).toHaveValue(3);
  });

  it('does not take an older update heard after a newer read', async () => {
    server(character(SHEET, 1));
    await open();
    const read = lateRead();
    hear('character.hp.updated', { characterId: 'char-1', hp: { current: 4, max: 10, temp: 0 } });
    await read(character({ ...SHEET, extra_dice: 3 }, 9));
    expect(box()).toHaveValue(3);
    hear('character.updated', { characterId: 'char-1', character: character({ ...SHEET, extra_dice: 1 }, 5) });
    expect(box()).toHaveValue(3);
  });

  it('takes a copy whose time cannot be read', async () => {
    server(character(SHEET, 1));
    await open();
    hear('character.updated', { characterId: 'char-1', character: { ...character({ ...SHEET, extra_dice: 2 }, 5), updatedAt: 'not a time' } });
    expect(box()).toHaveValue(2);
  });

  it('uses an update heard before its first read lands, once it is newer than what the read brings', async () => {
    const read = lateRead();
    render(<CharacterRollPicker characterId="char-1" onRoll={vi.fn()} onClose={() => undefined} anchorX={0} anchorY={0} readerMaySave={() => true} />);
    hear('character.updated', { characterId: 'char-1', character: character({ ...SHEET, extra_dice: 3 }, 9) });
    await read(character(SHEET, 1));
    await screen.findByRole('group', { name: 'Extra dice' });
    expect(box()).toHaveValue(3);
  });

  it('keeps a live copy of the character it shows over a late read of the one it showed before', async () => {
    const other = (extra: number, minute: number): Character => ({ ...character({ ...SHEET, extra_dice: extra }, minute), id: 'char-2', name: 'Moss Pell' });
    h.getCharacter.mockImplementation(async (id: string) => ({ character: id === 'char-2' ? other(0, 1) : character(SHEET, 1) }));
    const props = { onRoll: vi.fn(), onClose: () => undefined, anchorX: 0, anchorY: 0, readerMaySave: () => true };
    const { rerender } = render(<CharacterRollPicker characterId="char-1" {...props} />);
    await screen.findByRole('group', { name: 'Extra dice' });
    const stale = lateRead();
    hear('character.hp.updated', { characterId: 'char-1', hp: { current: 4, max: 10, temp: 0 } });
    rerender(<CharacterRollPicker characterId="char-2" {...props} />);
    await screen.findByText('Roll for Moss Pell');
    hear('character.updated', { characterId: 'char-2', character: other(3, 9) });
    expect(box()).toHaveValue(3);
    await stale(character({ ...SHEET, extra_dice: 1 }, 50));
    expect(screen.getByText('Roll for Moss Pell')).toBeInTheDocument();
    expect(box()).toHaveValue(3);
  });
});

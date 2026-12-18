/**
 * A number of an installed game system's sheet that goes back after a roll
 * (`"afterRoll": "reset"`): set back once the table has made a roll that
 * read it, from the sheet's buttons, a row's buttons and the roll picker,
 * with one save of the character through its save route, guarded by the
 * version it read, that changes only those fields; never for a roll
 * refused or not sent; once for each roll in any mode; never over a change
 * made meanwhile; and said to a screen reader, or as a short message when
 * the save fails.
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Character, CharacterData, SystemId } from '@/types';
import type { PackageField, SystemPackage } from '@/utils/rules/packageDefinition';
import { PACKAGE_RETIRED_KEY } from '@/utils/rules/packageRetired';
import type { RollMode } from '@/utils/rollModes';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { PackageSheetView } from '../PackageSheetView';
import type { SheetRollHandler } from '../../useSheetRolls';
import { RollResetNotices } from '../RollResetNotices';
import { RESET_TRIES, resetAfterRoll, resetFailed, type ResetOutcome, type RollResets } from '../resetAfterRoll';
import CharacterRollPicker from '@/components/campaign/CharacterRollPicker';

/** What a save of the character sends. */
type SaveBody = { data: Record<string, unknown>; updatedAt: string; gameSystem: string | null; systemChecksum: string };
/** How the roll picker hands a roll to its host. */
type PickerRoll = (expression: string, purpose: string, characterName?: string, secret?: boolean) => void | Promise<boolean>;

const h = vi.hoisted(() => ({
  getCharacter: vi.fn(),
  updateCharacter: vi.fn<(id: string, body: SaveBody) => Promise<unknown>>(),
  showToast: vi.fn(),
  listGameSystems: vi.fn(),
}));

vi.mock('@/services/api', () => {
  const client = {
    getCharacter: (id: string) => h.getCharacter(id),
    updateCharacter: (id: string, body: SaveBody) => h.updateCharacter(id, body),
    getGameSystemDefinition: () => new Promise(() => undefined),
    listGameSystems: () => h.listGameSystems(),
  };
  return { api: client, default: client };
});
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: h.showToast }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner', platformRole: 'USER' }, authenticated: true }) }));

const number = (id: string, label: string, more: Partial<Extract<PackageField, { type: 'number' }>> = {}): PackageField => ({ id, label, type: 'number', min: 0, max: 9, ...more });

/**
 * The example package, rolling with advantage, with an Extra dice and a Help
 * that go back after a roll, and rolls that read them: Sneak's pool through
 * a worked-out field, with a zeroPool that reads Help; Dig, a count of
 * successes; Aim, through its target; Hunch, for the GM alone; and a second
 * roll on each Tools row that reads Extra dice.
 */
function definition(): SystemPackage {
  const made = examplePackage();
  made.dice = { ...made.dice, advantage: true };
  const makings = made.sheet.sections.find((section) => section.id === 'makings');
  const tools = made.sheet.sections.find((section) => section.id === 'tools');
  if (makings?.type !== 'group' || tools?.type !== 'table') throw new Error('The example has changed');
  makings.fields.push(
    number('extra_dice', 'Extra dice', { max: 5, default: 0, afterRoll: 'reset' }),
    number('help', 'Help', { max: 3, default: 1, afterRoll: 'reset' }),
    number('sneak', 'Sneak', { max: 5 }),
    { id: 'pool', label: 'Pool', type: 'computed', formula: 'sneak + extra_dice', roll: { dice: '{pool}d6kh1', zeroPool: '2d6kl1 + {help}', label: 'Sneak' } },
    { id: 'dig', label: 'Dig', type: 'computed', formula: 'sneak + extra_dice', roll: { dice: '{dig}d6>=5' } },
    number('aim', 'Aim', { roll: { dice: '1d20 + {aim}', target: 'aim + extra_dice' } }),
    number('hunch', 'Hunch', { gmOnly: true, roll: { dice: '1d20 + {hunch} + {extra_dice}' } }),
  );
  delete tools.rowRoll;
  tools.rowRolls = [{ dice: '1d6 + {edge}', label: 'Strike' }, { dice: '{edge}d6 + {extra_dice}', label: 'Surge' }];
  return made;
}

const SHEET = { name: 'Wren Tallow', grit: 41, motto: 'Steady', sneak: 2, extra_dice: 1, help: 2, aim: 3, hunch: 4, tools: [{ id: 'a', tool: 'Adze', edge: 3 }] };

const character = (data: Record<string, unknown> = SHEET, id = 'char-1'): Character => ({
  id, userId: 'owner', campaignId: 'camp-1', gameSystem: EXAMPLE_ID as SystemId, name: 'Wren Tallow', tokenImageUrl: null,
  data: data as CharacterData, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
});

/** The character as stored, a version on, with `data`. */
const stored = (data: Record<string, unknown>, at = '2026-01-01T00:05:00.000Z', id = 'char-1'): Character => ({ ...character(data, id), updatedAt: at });

const STALE = { response: { status: 409, data: { error: 'Conflict', message: 'This character was changed since you opened it.' } } };
const BROKEN = { response: { status: 500, data: { message: 'Failed to update character' } } };
const SYSTEM_CHANGED = { response: { status: 409, data: { error: 'Conflict', code: 'GAME_SYSTEM_CHANGED', message: 'The game system of this sheet was updated or removed after it was opened.' } } };

function hold(made: SystemPackage = definition()) {
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, made)).toBe(true);
  const entry = installedEntry(EXAMPLE_ID);
  if (entry === undefined || entry.definition === null) throw new Error('The definition was not held');
  return { entry, definition: entry.definition };
}

/** The request for a reset of `fields` read from `data`, as a sheet or the picker makes it. */
function request(resets: RollResets['resets'], data: Record<string, unknown> = SHEET, readerIsGm = false, id = 'char-1'): RollResets {
  const { definition: held } = hold();
  return { character: character(data, id), entry: { id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: held }, resets, readerIsGm };
}

/** Each save the reset made: the character's id and what was sent. */
const saves = (): [string, SaveBody][] => h.updateCharacter.mock.calls;

/** The latest version answers every read, and each save stores what was sent, a version on. */
function server(latest: Character) {
  let current = latest;
  h.getCharacter.mockImplementation(async () => ({ character: current }));
  h.updateCharacter.mockImplementation(async (_id, body) => {
    current = { ...current, data: body.data as CharacterData, updatedAt: `2026-01-01T00:0${saves().length + 5}:00.000Z` };
    return { message: 'Character updated successfully', character: current };
  });
}

beforeEach(() => {
  clearInstalledSystems();
  h.getCharacter.mockReset();
  h.updateCharacter.mockReset();
  h.showToast.mockReset();
  h.listGameSystems.mockReset().mockImplementation(async () => [exampleRow()]);
});

describe('setting numbers back after a roll', () => {
  it('reads the character again and saves it once, guarded by that version, with only those fields set back', async () => {
    // Saved elsewhere since the roll: a motto, the grit, and the record the server keeps.
    const latest = stored({ ...SHEET, motto: 'Changed meanwhile', grit: 50, [PACKAGE_RETIRED_KEY]: { old: { value: 1 } } });
    server(latest);
    const outcome = await resetAfterRoll(request([{ field: 'extra_dice', value: 0 }, { field: 'help', value: 1 }]));
    expect(h.getCharacter).toHaveBeenCalledTimes(1);
    expect(saves()).toEqual([['char-1', {
      data: { name: 'Wren Tallow', grit: 50, motto: 'Changed meanwhile', sneak: 2, extra_dice: 0, help: 1, aim: 3, hunch: 4, tools: SHEET.tools },
      updatedAt: latest.updatedAt, gameSystem: EXAMPLE_ID, systemChecksum: EXAMPLE_CHECKSUM,
    }]]);
    // Every other key, in its place, as the server answered it.
    expect(Object.keys(saves()[0][1].data)).toEqual(['name', 'grit', 'motto', 'sneak', 'extra_dice', 'help', 'aim', 'hunch', 'tools']);
    expect(outcome).toMatchObject({ kind: 'saved', said: 'Extra dice set back to 0; Help set back to 1' });
  });

  it('leaves a field someone changed since the roll as they set it, and saves nothing for it', async () => {
    server(stored({ ...SHEET, extra_dice: 3 }));
    expect(await resetAfterRoll(request([{ field: 'extra_dice', value: 0 }]))).toEqual({ kind: 'none' });
    expect(h.getCharacter).toHaveBeenCalledTimes(1);
    expect(h.updateCharacter).not.toHaveBeenCalled();
  });

  it('asks nothing of the server for an empty box or a field already at its starting value', async () => {
    server(stored(SHEET));
    const { extra_dice: _left, ...empty } = SHEET;
    expect(_left).toBe(1);
    expect(await resetAfterRoll(request([{ field: 'extra_dice', value: 0 }], empty))).toEqual({ kind: 'none' });
    expect(await resetAfterRoll(request([{ field: 'extra_dice', value: 0 }], { ...SHEET, extra_dice: 0 }))).toEqual({ kind: 'none' });
    expect(await resetAfterRoll(request([]))).toEqual({ kind: 'none' });
    expect(h.getCharacter).not.toHaveBeenCalled();
    expect(h.updateCharacter).not.toHaveBeenCalled();
  });

  it('sets back a field for the GM alone only for the GM, whose save the server takes', async () => {
    const made = definition();
    const makings = made.sheet.sections.find((section) => section.id === 'makings');
    if (makings?.type !== 'group') throw new Error('The example has changed');
    makings.fields.push(number('omen', 'Omen', { gmOnly: true, afterRoll: 'reset' }));
    const { definition: held } = hold(made);
    const data = { ...SHEET, omen: 2 };
    server(stored(data));
    const asked = (readerIsGm: boolean): RollResets => ({ character: character(data), entry: { id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: held }, resets: [{ field: 'omen', value: 0 }], readerIsGm });
    expect(await resetAfterRoll(asked(false))).toEqual({ kind: 'none' });
    expect(h.getCharacter).not.toHaveBeenCalled();
    expect(await resetAfterRoll(asked(true))).toMatchObject({ kind: 'saved', said: 'Omen set back to 0' });
    expect(saves()[0][1].data).toMatchObject({ omen: 0 });
  });

  it('tries again from the newer version when the character changed between its read and its save, and keeps that change', async () => {
    const first = stored(SHEET, '2026-01-01T00:05:00.000Z');
    const second = stored({ ...SHEET, motto: 'Saved in between' }, '2026-01-01T00:06:00.000Z');
    h.getCharacter.mockResolvedValueOnce({ character: first }).mockResolvedValueOnce({ character: second });
    h.updateCharacter.mockRejectedValueOnce(STALE).mockResolvedValueOnce({ character: { ...second, data: { ...second.data, extra_dice: 0 } } });
    expect(await resetAfterRoll(request([{ field: 'extra_dice', value: 0 }]))).toMatchObject({ kind: 'saved' });
    expect(saves().map(([, body]) => [body.updatedAt, body.data.motto, body.data.extra_dice])).toEqual([
      [first.updatedAt, 'Steady', 0], [second.updatedAt, 'Saved in between', 0],
    ]);
  });

  it(`stops after ${RESET_TRIES} saves refused for a change in between, and after any other refusal, saying the field keeps its number`, async () => {
    h.getCharacter.mockResolvedValue({ character: stored(SHEET) });
    h.updateCharacter.mockRejectedValue(STALE);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await resetAfterRoll(request([{ field: 'extra_dice', value: 0 }]))).toEqual({ kind: 'failed', message: 'Extra dice could not be set back. Change it by hand before the next roll.' });
    expect(h.updateCharacter).toHaveBeenCalledTimes(RESET_TRIES);
    h.updateCharacter.mockReset().mockRejectedValue(BROKEN);
    expect(await resetAfterRoll(request([{ field: 'extra_dice', value: 0 }, { field: 'help', value: 1 }]))).toEqual({ kind: 'failed', message: resetFailed(['Extra dice', 'Help']) });
    expect(resetFailed(['Extra dice', 'Help'])).toBe('Extra dice, Help could not be set back. Change them by hand before the next roll.');
    expect(h.updateCharacter).toHaveBeenCalledTimes(1);
    h.getCharacter.mockReset().mockRejectedValue(BROKEN);
    expect(await resetAfterRoll(request([{ field: 'extra_dice', value: 0 }]))).toMatchObject({ kind: 'failed' });
    error.mockRestore();
  });

  it('fetches the game systems again when the save meets a package changed since, and tries the save no more', async () => {
    h.getCharacter.mockResolvedValue({ character: stored(SHEET) });
    h.updateCharacter.mockRejectedValue(SYSTEM_CHANGED);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await resetAfterRoll(request([{ field: 'extra_dice', value: 0 }]))).toEqual({ kind: 'failed', message: resetFailed(['Extra dice']) });
    expect(h.updateCharacter).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(h.listGameSystems).toHaveBeenCalledTimes(1));
    error.mockRestore();
  });

  it('saves nothing for a character moved to another game system since', async () => {
    server({ ...stored(SHEET), gameSystem: null });
    expect(await resetAfterRoll(request([{ field: 'extra_dice', value: 0 }]))).toEqual({ kind: 'none' });
    expect(h.updateCharacter).not.toHaveBeenCalled();
  });

  it('makes one save for two rolls made one straight after the other, the second waiting for the first, and never puts the number back', async () => {
    let current = stored(SHEET);
    h.getCharacter.mockImplementation(async () => ({ character: current }));
    let land: () => void = () => undefined;
    h.updateCharacter.mockImplementation((_id, body) => new Promise((resolve) => {
      land = () => {
        current = { ...current, data: body.data as CharacterData, updatedAt: '2026-01-01T00:09:00.000Z' };
        resolve({ character: current });
      };
    }));
    // Both rolls read Extra dice at 1, from the sheet as it was.
    const first = resetAfterRoll(request([{ field: 'extra_dice', value: 0 }]));
    const second = resetAfterRoll(request([{ field: 'extra_dice', value: 0 }]));
    await waitFor(() => expect(h.updateCharacter).toHaveBeenCalledTimes(1));
    expect(h.getCharacter).toHaveBeenCalledTimes(1);
    land();
    expect(await first).toMatchObject({ kind: 'saved' });
    expect(await second).toEqual({ kind: 'none' });
    expect(h.getCharacter).toHaveBeenCalledTimes(2);
    expect(h.updateCharacter).toHaveBeenCalledTimes(1);
    expect(current.data).toMatchObject({ extra_dice: 0 });
  });

  it('makes one save for a roll that sets back 300 fields, from the shared rules\' list for it', async () => {
    const made = examplePackage();
    const makings = made.sheet.sections.find((section) => section.id === 'makings');
    if (makings?.type !== 'group') throw new Error('The example has changed');
    const ids = Array.from({ length: 300 }, (_, at) => `bonus_${at}`);
    makings.fields.push(...ids.map((id) => number(id, id, { afterRoll: 'reset' })));
    makings.fields.push(number('total', 'Total', { roll: { dice: `1d20 + ${ids.map((id) => `{${id}}`).join(' + ')}` } }));
    const { entry, definition: held } = hold(made);
    const data = { ...SHEET, ...Object.fromEntries(ids.map((id) => [id, 1])) };
    server(stored(data));
    const resets = entry.sheet?.resets('total') ?? [];
    expect(resets).toHaveLength(300);
    const outcome = await resetAfterRoll({ character: character(data), entry: { id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: held }, resets, readerIsGm: false });
    expect(outcome.kind).toBe('saved');
    expect(h.updateCharacter).toHaveBeenCalledTimes(1);
    expect(ids.every((id) => saves()[0][1].data[id] === 0)).toBe(true);
  });
});

describe('a sheet whose roll reads a number that goes back after a roll', () => {
  /** The sheet, rolling through `onRoll`, telling `afterRoll` how each reset went. */
  function sheet(options: { data?: Record<string, unknown>; onRoll?: Mock<SheetRollHandler>; rollMode?: RollMode; readerIsGm?: boolean; resets?: boolean } = {}) {
    const { entry } = hold();
    const onRoll = options.onRoll ?? vi.fn<SheetRollHandler>().mockResolvedValue(true);
    const afterRoll = vi.fn<(outcome: ResetOutcome) => void>();
    render(
      <PackageSheetView
        character={character(options.data ?? SHEET)} entry={entry} onRoll={onRoll} rollMode={options.rollMode ?? 'normal'} readerIsGm={options.readerIsGm ?? false}
        afterRoll={options.resets === false ? undefined : afterRoll}
      />,
    );
    return { onRoll, afterRoll };
  }
  const press = async (name: string) => {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
  };

  it('sets them back once the table made the roll, and says so to a screen reader', async () => {
    server(stored(SHEET));
    const { onRoll, afterRoll } = sheet();
    await press('Roll Sneak');
    expect(onRoll).toHaveBeenCalledWith('3d6kh1', 'Sneak');
    await waitFor(() => expect(afterRoll).toHaveBeenCalledTimes(1));
    expect(afterRoll.mock.calls[0][0]).toMatchObject({ kind: 'saved', said: 'Extra dice set back to 0; Help set back to 1' });
    expect(saves()).toHaveLength(1);
    expect(saves()[0][1].data).toMatchObject({ extra_dice: 0, help: 1, sneak: 2 });
    expect(screen.getByRole('status')).toHaveTextContent('Extra dice set back to 0; Help set back to 1');
  });

  it('sets nothing back for a roll the table refused, or one that was never sent', async () => {
    server(stored(SHEET));
    sheet({ onRoll: vi.fn<SheetRollHandler>().mockResolvedValue(false) });
    await press('Roll Sneak');
    cleanup();
    const unsent = sheet({ onRoll: vi.fn<SheetRollHandler>().mockReturnValue(undefined) });
    await press('Roll Sneak');
    expect(unsent.onRoll).toHaveBeenCalled();
    await act(async () => { await Promise.resolve(); });
    expect(h.getCharacter).not.toHaveBeenCalled();
    expect(h.updateCharacter).not.toHaveBeenCalled();
    expect(unsent.afterRoll).not.toHaveBeenCalled();
  });

  it('sets nothing back for a reader the host gives no way to hear it, who may not save the character', async () => {
    server(stored(SHEET));
    const { onRoll } = sheet({ resets: false });
    await press('Roll Sneak');
    expect(onRoll).toHaveBeenCalled();
    await act(async () => { await Promise.resolve(); });
    expect(h.getCharacter).not.toHaveBeenCalled();
  });

  it('sets back once for each roll: a count of successes, a roll in a roll mode, a secret roll, and a zeroPool', async () => {
    server(stored(SHEET));
    const { onRoll, afterRoll } = sheet({ rollMode: 'advantage', readerIsGm: true });
    await press('Roll Dig');
    await waitFor(() => expect(afterRoll).toHaveBeenCalledTimes(1));
    expect(onRoll).toHaveBeenLastCalledWith('3d6>=5', 'Dig');
    expect(saves()).toHaveLength(1);
    cleanup();

    for (const [name, sent] of [['Roll Aim', ['2d20kh1 + 3', 'Aim - target: 4 (Advantage)']], ['Roll Hunch', ['2d20kh1 + 4 + 1', 'Hunch (Advantage)', true]]] as const) {
      h.updateCharacter.mockClear();
      server(stored(SHEET));
      const rolled = sheet({ rollMode: 'advantage', readerIsGm: true });
      await press(name);
      await waitFor(() => expect(rolled.afterRoll).toHaveBeenCalledTimes(1));
      expect(rolled.onRoll.mock.calls).toEqual([sent]);
      expect(saves()).toHaveLength(1);
      expect(saves()[0][1].data).toMatchObject({ extra_dice: 0 });
      cleanup();
    }

    // No dice in Sneak's pool: its zeroPool is rolled, reading Help.
    h.updateCharacter.mockClear();
    const empty = { ...SHEET, sneak: 0, extra_dice: 0 };
    server(stored(empty));
    const zero = sheet({ data: empty });
    await press('Roll Sneak');
    await waitFor(() => expect(zero.afterRoll).toHaveBeenCalledTimes(1));
    expect(zero.onRoll.mock.calls).toEqual([['2d6kl1 + 2', 'Sneak']]);
    expect(saves().map(([, body]) => [body.data.extra_dice, body.data.help])).toEqual([[0, 1]]);
  });

  it('sets nothing back for a roll that reads none, and on a row only for the roll that reads it', async () => {
    server(stored(SHEET));
    const { onRoll, afterRoll } = sheet();
    await press('Roll Grit');
    await press('Roll Strike: Adze');
    expect(onRoll).toHaveBeenCalledTimes(2);
    await act(async () => { await Promise.resolve(); });
    expect(h.getCharacter).not.toHaveBeenCalled();
    await press('Roll Surge: Adze');
    expect(onRoll).toHaveBeenLastCalledWith('3d6 + 1', 'Surge: Adze');
    await waitFor(() => expect(afterRoll).toHaveBeenCalledTimes(1));
    expect(saves()[0][1].data).toMatchObject({ extra_dice: 0, help: 2 });
  });

  it('tells the host a save that failed, and says nothing was set back', async () => {
    h.getCharacter.mockResolvedValue({ character: stored(SHEET) });
    h.updateCharacter.mockRejectedValue(BROKEN);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { afterRoll } = sheet();
    await press('Roll Surge: Adze');
    await waitFor(() => expect(afterRoll).toHaveBeenCalledWith({ kind: 'failed', message: 'Extra dice could not be set back. Change it by hand before the next roll.' }));
    expect(screen.getByRole('status')).toHaveTextContent('');
    error.mockRestore();
  });
});

describe('the roll picker\'s roll that reads a number that goes back after a roll', () => {
  /** The picker, for a reader who may save the character unless `maySave` says otherwise; left out, the host says nothing of it. */
  function picker(onRoll: Mock<PickerRoll>, data: Record<string, unknown> = SHEET, maySave: ((owner: Pick<Character, 'userId'>) => boolean) | null = () => true) {
    hold();
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queries}>
        <RollResetNotices />
        <CharacterRollPicker
          character={character(data)} onRoll={onRoll} onClose={() => undefined} anchorX={0} anchorY={0} {...(maySave === null ? {} : { readerMaySave: maySave })}
        />
      </QueryClientProvider>,
    );
  }

  it('makes no save and shows no message for a reader the host does not say may save the character', async () => {
    h.getCharacter.mockResolvedValue({ character: stored(SHEET) });
    h.updateCharacter.mockRejectedValue(BROKEN);
    const asked = vi.fn((owner: Pick<Character, 'userId'>) => owner.userId !== 'owner');
    for (const maySave of [asked, null]) {
      const onRoll = vi.fn<PickerRoll>().mockResolvedValue(true);
      picker(onRoll, SHEET, maySave);
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Surge: Adze (3d6 + 1)' })); });
      await act(async () => { await Promise.resolve(); });
      expect(onRoll).toHaveBeenCalledWith('3d6 + 1', 'Surge: Adze', 'Wren Tallow');
      cleanup();
    }
    expect(asked).toHaveBeenCalledWith(expect.objectContaining({ userId: 'owner' }));
    expect(h.getCharacter).not.toHaveBeenCalled();
    expect(h.updateCharacter).not.toHaveBeenCalled();
    expect(h.showToast).not.toHaveBeenCalled();
  });

  it('sets it back once the host says the roll was made, and the page says so after the picker has closed', async () => {
    server(stored(SHEET));
    const onRoll = vi.fn<PickerRoll>().mockResolvedValue(true);
    picker(onRoll);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Surge: Adze (3d6 + 1)' })); });
    expect(onRoll).toHaveBeenCalledWith('3d6 + 1', 'Surge: Adze', 'Wren Tallow');
    // The page's region, outside the picker, which has one of its own for the numbers changed in it.
    await waitFor(() => expect(screen.getAllByRole('status')[0]).toHaveTextContent('Extra dice set back to 0'));
    expect(saves()).toHaveLength(1);
    expect(saves()[0][1].data).toMatchObject({ extra_dice: 0 });
  });

  it('sets nothing back where the host says the roll was refused or cannot tell, nor for a roll that reads none', async () => {
    server(stored(SHEET));
    for (const answer of [false, undefined]) {
      picker(answer === undefined ? vi.fn<PickerRoll>() : vi.fn<PickerRoll>().mockResolvedValue(answer));
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Surge: Adze (3d6 + 1)' })); });
      cleanup();
    }
    picker(vi.fn<PickerRoll>().mockResolvedValue(true));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Strike: Adze (1d6 + 3)' })); });
    await act(async () => { await Promise.resolve(); });
    expect(h.getCharacter).not.toHaveBeenCalled();
    expect(h.updateCharacter).not.toHaveBeenCalled();
  });

  it('shows a short message where the save fails', async () => {
    h.getCharacter.mockResolvedValue({ character: stored(SHEET) });
    h.updateCharacter.mockRejectedValue(BROKEN);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    picker(vi.fn<PickerRoll>().mockResolvedValue(true));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Surge: Adze (3d6 + 1)' })); });
    await waitFor(() => expect(h.showToast).toHaveBeenCalledWith('Extra dice could not be set back. Change it by hand before the next roll.', 'error'));
    error.mockRestore();
  });
});

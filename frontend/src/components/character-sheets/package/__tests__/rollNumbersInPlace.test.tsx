/**
 * A number that goes back after a roll (`"afterRoll": "reset"`), changed
 * where the roll is made: on the read-only sheet and in the Roll... menu,
 * by a reader the host says may save the character. It stays one number,
 * the sheet's stored value: shown at once, saved through the queue the
 * resets use with at most one save for quick presses, the roll made
 * straight after a change built from the number shown and its reset finding
 * it there; a failed save is said and the number put back.
 */
import { useState } from 'react';
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Character, CharacterData, SystemId } from '@/types';
import type { PackageSystemEntry } from '@/game-systems/entry';
import type { PackageField, PackageNumberField, SystemPackage } from '@/utils/rules/packageDefinition';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { LayoutProvider } from '@/contexts/LayoutContext';
import { PackageSheetView } from '../PackageSheetView';
import type { SheetRollHandler } from '../../useSheetRolls';
import { RollResetNotices } from '../RollResetNotices';
import { RollNumberControl } from '../RollNumberControl';
import { RESET_TRIES, changeRollNumber, numberChangeFailed, resetAfterRoll, type NumberChange, type ResetOutcome } from '../resetAfterRoll';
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

const number = (id: string, label: string, more: Partial<PackageNumberField> = {}): PackageNumberField => ({ id, label, type: 'number', min: 0, max: 9, ...more });

/**
 * The example package, whose Extra dice (0 to 3) goes back after a roll,
 * with Knead, a pool of its rating and Extra dice that keeps the highest;
 * Spark, a pool of 98 or more dice that the dice roller refuses past 100;
 * Help and Crumbs (which takes fractions), going back after a roll, Help
 * read by Bake; and Omen, for the GM alone, read by Hunch.
 */
function definition(): SystemPackage {
  const made = examplePackage();
  const makings = made.sheet.sections.find((section) => section.id === 'makings');
  if (makings?.type !== 'group') throw new Error('The example has changed');
  const fields: PackageField[] = [
    number('knead', 'Knead rating', { max: 5 }),
    { id: 'knead_pool', label: 'Knead pool', type: 'computed', formula: 'knead + extra_dice', roll: { dice: '{knead_pool}d6kh1', label: 'Knead' } },
    number('spark', 'Spark rating', { max: 100 }),
    { id: 'spark_pool', label: 'Spark pool', type: 'computed', formula: 'spark + extra_dice', roll: { dice: '{spark_pool}d6', label: 'Spark' } },
    number('help', 'Help', { max: 3, default: 1, afterRoll: 'reset' }),
    number('bake', 'Bake', { max: 5, roll: { dice: '{bake}d6 + {help}' } }),
    number('crumbs', 'Crumbs', { integer: false, max: 2.5, afterRoll: 'reset' }),
    number('omen', 'Omen', { gmOnly: true, max: 4, afterRoll: 'reset' }),
    number('hunch', 'Hunch', { gmOnly: true, roll: { dice: '1d20 + {hunch} + {omen}' } }),
  ];
  makings.fields.push(...fields);
  return made;
}

const SHEET = { name: 'Wren Tallow', grit: 41, motto: 'Steady', extra_dice: 0, knead: 4, spark: 98, help: 1, bake: 2, tools: [{ id: 'a', tool: 'Adze', edge: 3 }] };

const character = (data: Record<string, unknown> = SHEET, at = '2026-01-01T00:00:00.000Z'): Character => ({
  id: 'char-1', userId: 'owner', campaignId: 'camp-1', gameSystem: EXAMPLE_ID as SystemId, name: 'Wren Tallow', tokenImageUrl: null,
  data: data as CharacterData, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: at,
});

/** The character as stored, a version on. */
const stored = (data: Record<string, unknown>) => character(data, '2026-01-01T00:05:00.000Z');

const STALE = { response: { status: 409, data: { error: 'Conflict', message: 'This character was changed since you opened it.' } } };
const BROKEN = { response: { status: 500, data: { message: 'Failed to update character' } } };
const SYSTEM_CHANGED = { response: { status: 409, data: { error: 'Conflict', code: 'GAME_SYSTEM_CHANGED', message: 'The game system of this sheet was updated or removed after it was opened.' } } };

function hold(): PackageSystemEntry & { definition: SystemPackage } {
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition())).toBe(true);
  const entry = installedEntry(EXAMPLE_ID);
  if (entry === undefined || entry.definition === null) throw new Error('The definition was not held');
  return { ...entry, definition: entry.definition };
}

/** A change of `field` to `value`, as the sheet or the picker asks it. */
function change(field: string, value: number | null, readerIsGm = false): NumberChange {
  const { definition: held } = hold();
  return { character: { id: 'char-1' }, entry: { id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: held }, field, value, readerIsGm };
}

/** Each save made: the character's id and what was sent. */
const saves = (): [string, SaveBody][] => h.updateCharacter.mock.calls;
/** The value of `key` in each save, in order. */
const savedValues = (key: string) => saves().map(([, body]) => (Object.prototype.hasOwnProperty.call(body.data, key) ? body.data[key] : 'none'));

/** The latest version answers every read, and each save stores what was sent, a version on. */
function server(latest: Character) {
  let current = latest;
  h.getCharacter.mockImplementation(async () => ({ character: current }));
  h.updateCharacter.mockImplementation(async (_id, body) => {
    current = { ...current, data: body.data as CharacterData, updatedAt: `2026-01-01T00:${String(saves().length + 10)}:00.000Z` };
    return { message: 'Character updated successfully', character: current };
  });
  return { now: () => current };
}

const quietErrors = () => vi.spyOn(console, 'error').mockImplementation(() => undefined);

beforeEach(() => {
  clearInstalledSystems();
  h.getCharacter.mockReset();
  h.updateCharacter.mockReset();
  h.showToast.mockReset();
  h.listGameSystems.mockReset().mockImplementation(async () => [exampleRow()]);
});

describe('saving a changed number that goes back after a roll', () => {
  it('reads the character again and saves the whole sheet with only that field changed, guarded by the version it read', async () => {
    const latest = stored({ ...SHEET, motto: 'Changed meanwhile' });
    server(latest);
    const outcome = await changeRollNumber(change('extra_dice', 2));
    expect(h.getCharacter).toHaveBeenCalledTimes(1);
    expect(saves()).toEqual([['char-1', {
      data: { ...SHEET, motto: 'Changed meanwhile', extra_dice: 2 }, updatedAt: latest.updatedAt, gameSystem: EXAMPLE_ID, systemChecksum: EXAMPLE_CHECKSUM,
    }]]);
    expect(outcome).toMatchObject({ kind: 'saved', said: 'Extra dice set to 2' });
  });

  it('holds the number to the field: its bounds, whole where it must be, and an empty box stores no number', async () => {
    const { now } = server(stored(SHEET));
    await changeRollNumber(change('extra_dice', 9));
    await changeRollNumber(change('extra_dice', -2));
    await changeRollNumber(change('extra_dice', 1.6));
    await changeRollNumber(change('crumbs', 1.5));
    await changeRollNumber(change('crumbs', 7));
    expect(savedValues('extra_dice')).toEqual([3, 0, 2, 2, 2]);
    expect(savedValues('crumbs')).toEqual(['none', 'none', 'none', 1.5, 2.5]);
    await changeRollNumber(change('extra_dice', null));
    expect(Object.prototype.hasOwnProperty.call(now().data, 'extra_dice')).toBe(false);
    expect(saves()).toHaveLength(6);
  });

  it('saves nothing where the character already holds the number', async () => {
    server(stored(SHEET));
    expect(await changeRollNumber(change('extra_dice', 0))).toEqual({ kind: 'none' });
    expect(h.updateCharacter).not.toHaveBeenCalled();
  });

  it('never writes a field that is no number going back after a roll, nor one for the GM alone for anyone but the GM', async () => {
    server(stored({ ...SHEET, omen: 1 }));
    expect(await changeRollNumber(change('knead', 5))).toEqual({ kind: 'failed', message: numberChangeFailed('Knead rating') });
    expect(await changeRollNumber(change('knead_pool', 5))).toMatchObject({ kind: 'failed' });
    expect(await changeRollNumber(change('nowhere', 5))).toMatchObject({ kind: 'failed' });
    expect(await changeRollNumber(change('omen', 3))).toEqual({ kind: 'failed', message: 'Omen could not be changed. Please try again.' });
    expect(h.getCharacter).not.toHaveBeenCalled();
    expect(await changeRollNumber(change('omen', 3, true))).toMatchObject({ kind: 'saved', said: 'Omen set to 3' });
    expect(savedValues('omen')).toEqual([3]);
  });

  it('makes one save, of the latest number, for several changes made one straight after another', async () => {
    server(stored(SHEET));
    const made = [changeRollNumber(change('extra_dice', 1)), changeRollNumber(change('extra_dice', 2)), changeRollNumber(change('extra_dice', 3))];
    const outcomes = await Promise.all(made);
    expect(outcomes.map((outcome) => outcome.kind)).toEqual(['saved', 'none', 'none']);
    expect(h.getCharacter).toHaveBeenCalledTimes(1);
    expect(savedValues('extra_dice')).toEqual([3]);
  });

  it('takes a change made while the character is being read into the same save', async () => {
    let answer: (value: { character: Character }) => void = () => undefined;
    h.getCharacter.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    h.updateCharacter.mockImplementation(async (_id, body) => ({ character: { ...stored(SHEET), data: body.data as CharacterData } }));
    const first = changeRollNumber(change('extra_dice', 1));
    await waitFor(() => expect(h.getCharacter).toHaveBeenCalledTimes(1));
    const second = changeRollNumber(change('extra_dice', 2));
    answer({ character: stored(SHEET) });
    expect((await first).kind).toBe('saved');
    expect(await second).toEqual({ kind: 'none' });
    expect(savedValues('extra_dice')).toEqual([2]);
  });

  it('runs in the resets\' queue: a change then a roll saves the change first, and the roll\'s reset finds the number it read and sets it back', async () => {
    const { now } = server(stored(SHEET));
    const { definition: held } = hold();
    const changed = changeRollNumber(change('extra_dice', 2));
    // The roll read the number shown: 2, before its save landed.
    const reset = resetAfterRoll({ character: character({ ...SHEET, extra_dice: 2 }), entry: { id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: held }, resets: [{ field: 'extra_dice', value: 0 }], readerIsGm: false });
    expect((await changed).kind).toBe('saved');
    expect(await reset).toMatchObject({ kind: 'saved', said: 'Extra dice set back to 0' });
    expect(savedValues('extra_dice')).toEqual([2, 0]);
    expect(now().data).toMatchObject({ extra_dice: 0 });
  });

  it('only ever writes the field it was asked to, on the character as it is now, so two views never undo each other', async () => {
    const { now } = server(stored(SHEET));
    // One view changes Extra dice; another, still holding the sheet from before, changes Help.
    await changeRollNumber(change('extra_dice', 3));
    await changeRollNumber(change('help', 3));
    expect(now().data).toMatchObject({ extra_dice: 3, help: 3 });
    expect(saves()[1][1].data).toMatchObject({ extra_dice: 3, help: 3 });
  });

  it(`tries again from the newer version on a save refused for a change in between, ${RESET_TRIES} times at most, and fails on any other refusal`, async () => {
    const first = stored(SHEET);
    const second = { ...stored({ ...SHEET, motto: 'Saved in between' }), updatedAt: '2026-01-01T00:06:00.000Z' };
    h.getCharacter.mockResolvedValueOnce({ character: first }).mockResolvedValueOnce({ character: second });
    h.updateCharacter.mockRejectedValueOnce(STALE).mockResolvedValueOnce({ character: { ...second, data: { ...second.data, extra_dice: 2 } } });
    expect((await changeRollNumber(change('extra_dice', 2))).kind).toBe('saved');
    expect(saves().map(([, body]) => [body.updatedAt, body.data.motto, body.data.extra_dice])).toEqual([
      [first.updatedAt, 'Steady', 2], [second.updatedAt, 'Saved in between', 2],
    ]);

    const error = quietErrors();
    h.getCharacter.mockReset().mockResolvedValue({ character: first });
    h.updateCharacter.mockReset().mockRejectedValue(STALE);
    expect(await changeRollNumber(change('extra_dice', 2))).toEqual({ kind: 'failed', message: 'Extra dice could not be changed. Please try again.' });
    expect(h.updateCharacter).toHaveBeenCalledTimes(RESET_TRIES);
    h.updateCharacter.mockReset().mockRejectedValue(BROKEN);
    expect(await changeRollNumber(change('extra_dice', 2))).toMatchObject({ kind: 'failed' });
    expect(h.updateCharacter).toHaveBeenCalledTimes(1);
    h.getCharacter.mockReset().mockRejectedValue(BROKEN);
    expect(await changeRollNumber(change('extra_dice', 2))).toMatchObject({ kind: 'failed' });
    error.mockRestore();
  });

  it('fetches the game systems again when the save meets a package changed since', async () => {
    const error = quietErrors();
    h.getCharacter.mockResolvedValue({ character: stored(SHEET) });
    h.updateCharacter.mockRejectedValue(SYSTEM_CHANGED);
    expect(await changeRollNumber(change('extra_dice', 2))).toMatchObject({ kind: 'failed' });
    expect(h.updateCharacter).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(h.listGameSystems).toHaveBeenCalledTimes(1));
    error.mockRestore();
  });
});

describe('the control of a number that goes back after a roll', () => {
  const EXTRA = number('extra_dice', 'Extra dice', { max: 3, default: 0, afterRoll: 'reset' });

  function control(value: unknown, field: PackageNumberField = EXTRA, compact = false) {
    const onChange = vi.fn<(value: number | null, by: 'step' | 'type') => void>();
    render(<LayoutProvider compact={compact}><RollNumberControl field={field} value={value} onChange={onChange} /></LayoutProvider>);
    return onChange;
  }
  const fewer = () => screen.getByRole('button', { name: 'One fewer: Extra dice' });
  const more = () => screen.getByRole('button', { name: 'One more: Extra dice' });
  const box = () => screen.getByRole('spinbutton', { name: 'Extra dice' });

  it('is a group named for the field, with buttons named for it and a box that takes the number', () => {
    const onChange = control(1);
    const group = screen.getByRole('group', { name: 'Extra dice' });
    expect(within(group).getAllByRole('button')).toHaveLength(2);
    expect(box()).toHaveValue(1);
    fireEvent.click(more());
    fireEvent.click(fewer());
    expect(onChange.mock.calls).toEqual([[2, 'step'], [0, 'step']]);
  });

  it('goes no further than its bounds, and says so on the button', () => {
    const atTop = control(3);
    expect(more()).toHaveAttribute('aria-disabled', 'true');
    expect(fewer()).not.toHaveAttribute('aria-disabled');
    fireEvent.click(more());
    expect(atTop).not.toHaveBeenCalled();
    cleanup();
    const atFoot = control(0);
    expect(fewer()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(fewer());
    expect(atFoot).not.toHaveBeenCalled();
  });

  it('takes a typed number the field holds, an emptied box as no number, and moves one outside to the nearest as it is left', () => {
    const onChange = control(1);
    fireEvent.change(box(), { target: { value: '2' } });
    fireEvent.change(box(), { target: { value: '' } });
    fireEvent.change(box(), { target: { value: '7' } });
    expect(onChange.mock.calls).toEqual([[2, 'type'], [null, 'type']]);
    fireEvent.blur(box());
    expect(onChange).toHaveBeenLastCalledWith(3, 'type');
  });

  it('shows an empty box\'s starting value as a hint, and counts from it', () => {
    const onChange = control(undefined);
    expect(box()).toHaveValue(null);
    expect(box()).toHaveAttribute('placeholder', '0');
    expect(fewer()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(more());
    expect(onChange).toHaveBeenCalledWith(1, 'step');
  });

  it('steps a number that takes fractions by one, within its bounds', () => {
    const onChange = control(2, number('extra_dice', 'Extra dice', { integer: false, max: 2.5, afterRoll: 'reset' }));
    fireEvent.click(more());
    expect(onChange).toHaveBeenCalledWith(2.5, 'step');
  });

  it('is reached by Tab, and Enter in its box sends nothing', () => {
    const onChange = control(1);
    for (const each of [fewer(), box(), more()]) expect(each.tabIndex).toBe(0);
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('is big enough for a finger on the phone layout', () => {
    control(1, EXTRA, true);
    for (const each of [fewer(), box(), more()]) expect(each.className).toMatch(/\bmin-h-11\b/);
    for (const each of [fewer(), more()]) expect(each.className).toMatch(/\bmin-w-11\b/);
  });
});

describe('the sheet\'s control of a number that goes back after a roll', () => {
  /** A host that shows the character as each save answers it, as the sheet window does. */
  function Host({ start, entry, onRoll, readerIsGm, heard, maySave }: {
    start: Character; entry: PackageSystemEntry; onRoll: SheetRollHandler; readerIsGm: boolean; heard: (outcome: ResetOutcome) => void; maySave: boolean;
  }) {
    const [held, setHeld] = useState(start);
    const afterRoll = (outcome: ResetOutcome) => {
      heard(outcome);
      if (outcome.kind === 'saved') setHeld(outcome.character);
    };
    return <PackageSheetView character={held} entry={entry} onRoll={onRoll} rollMode="normal" readerIsGm={readerIsGm} afterRoll={maySave ? afterRoll : undefined} />;
  }

  function sheet(options: { data?: Record<string, unknown>; readerIsGm?: boolean; maySave?: boolean; onRoll?: Mock<SheetRollHandler> } = {}) {
    const entry = hold();
    const onRoll = options.onRoll ?? vi.fn<SheetRollHandler>().mockResolvedValue(true);
    const heard = vi.fn<(outcome: ResetOutcome) => void>();
    render(<Host start={character(options.data ?? SHEET)} entry={entry} onRoll={onRoll} readerIsGm={options.readerIsGm ?? false} heard={heard} maySave={options.maySave ?? true} />);
    return { onRoll, heard };
  }
  const press = async (name: string) => {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
  };
  const box = (label = 'Extra dice') => screen.getByRole('spinbutton', { name: label });

  it('is drawn for a reader who may save the character, and the plain number for anyone else', () => {
    sheet();
    expect(screen.getByRole('group', { name: 'Extra dice' })).toBeInTheDocument();
    expect(box('Help')).toHaveValue(1);
    cleanup();
    sheet({ maySave: false });
    expect(screen.queryByRole('group', { name: 'Extra dice' })).toBeNull();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    expect(screen.queryByRole('button', { name: 'One more: Extra dice' })).toBeNull();
  });

  it('gives the GM the control of a number for the GM alone, and a player never sees it', () => {
    sheet({ readerIsGm: true });
    expect(screen.getByRole('group', { name: 'Omen' })).toBeInTheDocument();
    cleanup();
    sheet();
    expect(screen.queryByRole('group', { name: 'Omen' })).toBeNull();
    expect(screen.queryByText('Omen')).toBeNull();
  });

  it('rolls the number shown at once after a change, saves the change first, and the roll sets it back', async () => {
    const { now } = server(stored(SHEET));
    const { onRoll, heard } = sheet();
    await press('One more: Extra dice');
    expect(box()).toHaveValue(1);
    expect(screen.getByRole('status')).toHaveTextContent('Extra dice set to 1');
    await press('Roll Knead');
    expect(onRoll).toHaveBeenCalledWith('5d6kh1', 'Knead');
    await waitFor(() => expect(heard).toHaveBeenCalledTimes(2));
    expect(savedValues('extra_dice')).toEqual([1, 0]);
    expect(now().data).toMatchObject({ extra_dice: 0 });
    expect(box()).toHaveValue(0);
    expect(screen.getByRole('status')).toHaveTextContent('Extra dice set back to 0');
  });

  it('makes one save for two quick presses', async () => {
    server(stored(SHEET));
    const { heard } = sheet();
    fireEvent.click(screen.getByRole('button', { name: 'One more: Extra dice' }));
    fireEvent.click(screen.getByRole('button', { name: 'One more: Extra dice' }));
    expect(box()).toHaveValue(2);
    await waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
    expect(savedValues('extra_dice')).toEqual([2]);
    expect(box()).toHaveValue(2);
  });

  it('saves nothing of quick presses whose first read fails, ends on the stored number, and saves the next change as any', async () => {
    const error = quietErrors();
    const { now } = server(stored(SHEET));
    h.getCharacter.mockRejectedValueOnce(BROKEN);
    const { heard } = sheet();
    fireEvent.click(screen.getByRole('button', { name: 'One more: Extra dice' }));
    fireEvent.click(screen.getByRole('button', { name: 'One more: Extra dice' }));
    await waitFor(() => expect(heard).toHaveBeenCalledWith({ kind: 'failed', message: numberChangeFailed('Extra dice') }));
    // The second press's job has had its turn.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(h.updateCharacter).not.toHaveBeenCalled();
    expect(heard.mock.calls.map(([outcome]) => outcome.kind)).toEqual(['failed']);
    expect(box()).toHaveValue(0);
    await press('One more: Extra dice');
    await waitFor(() => expect(heard).toHaveBeenCalledTimes(2));
    expect(heard).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'saved', said: 'Extra dice set to 1' }));
    expect(savedValues('extra_dice')).toEqual([1]);
    expect(now().data).toMatchObject({ extra_dice: 1 });
    error.mockRestore();
  });

  it('stops saying the number a button asked for once its change fails', async () => {
    const error = quietErrors();
    let answer: (value: { character: Character }) => void = () => undefined;
    h.getCharacter.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    h.updateCharacter.mockRejectedValue(BROKEN);
    const { heard } = sheet();
    await press('One more: Extra dice');
    expect(screen.getByRole('status')).toHaveTextContent('Extra dice set to 1');
    await act(async () => { answer({ character: stored(SHEET) }); });
    await waitFor(() => expect(heard).toHaveBeenCalledWith({ kind: 'failed', message: numberChangeFailed('Extra dice') }));
    expect(box()).toHaveValue(0);
    expect(screen.getByRole('status').textContent).toBe('');
    error.mockRestore();
  });

  it('shows the stored number in the box again where a typed change fails, and sends nothing more as the box is left', async () => {
    const error = quietErrors();
    h.getCharacter.mockResolvedValue({ character: stored(SHEET) });
    h.updateCharacter.mockRejectedValue(BROKEN);
    const { heard } = sheet();
    box().focus();
    await act(async () => { fireEvent.change(box(), { target: { value: '2' } }); });
    await waitFor(() => expect(heard).toHaveBeenCalledWith({ kind: 'failed', message: numberChangeFailed('Extra dice') }));
    expect(box()).toHaveFocus();
    expect(box()).toHaveValue(0);
    fireEvent.blur(box());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(h.updateCharacter).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('puts the number back and says so where the save fails; the roll made meanwhile used the number shown and sets nothing back', async () => {
    const error = quietErrors();
    // The change's save is still on its way when the roll is made.
    let answer: (value: { character: Character }) => void = () => undefined;
    h.getCharacter.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; })).mockResolvedValue({ character: stored(SHEET) });
    h.updateCharacter.mockRejectedValue(BROKEN);
    const { onRoll, heard } = sheet();
    await press('One more: Extra dice');
    await press('Roll Knead');
    expect(onRoll).toHaveBeenCalledWith('5d6kh1', 'Knead');
    await act(async () => { answer({ character: stored(SHEET) }); });
    await waitFor(() => expect(heard).toHaveBeenCalledWith({ kind: 'failed', message: 'Extra dice could not be changed. Please try again.' }));
    await act(async () => { await Promise.resolve(); });
    expect(box()).toHaveValue(0);
    // The roll's reset found the stored number, which the roll did not read, and saved nothing.
    await waitFor(() => expect(heard.mock.calls.map(([outcome]) => outcome.kind)).toEqual(['failed', 'none']));
    expect(h.updateCharacter).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('saves an emptied box as no number, and a roll then reads its starting value and saves nothing after it', async () => {
    const { now } = server(stored({ ...SHEET, extra_dice: 2 }));
    const { onRoll, heard } = sheet({ data: { ...SHEET, extra_dice: 2 } });
    await act(async () => { fireEvent.change(box(), { target: { value: '' } }); });
    await waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
    expect(Object.prototype.hasOwnProperty.call(now().data, 'extra_dice')).toBe(false);
    await press('Roll Knead');
    expect(onRoll).toHaveBeenCalledWith('4d6kh1', 'Knead');
    await act(async () => { await Promise.resolve(); });
    expect(saves()).toHaveLength(1);
  });
});

describe('the Roll... menu\'s control of a number that goes back after a roll', () => {
  function picker(options: { onRoll?: Mock<PickerRoll>; data?: Record<string, unknown>; maySave?: boolean | null; who?: Character; readerIsGm?: boolean } = {}) {
    if (options.who === undefined) hold();
    const onRoll = options.onRoll ?? vi.fn<PickerRoll>().mockResolvedValue(true);
    const onClose = vi.fn();
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const maySave = options.maySave === undefined ? true : options.maySave;
    render(
      <QueryClientProvider client={queries}>
        <RollResetNotices />
        <CharacterRollPicker
          character={options.who ?? character(options.data ?? SHEET)} onRoll={onRoll} onClose={onClose} anchorX={0} anchorY={0} readerIsGm={options.readerIsGm ?? false}
          {...(maySave === null ? {} : { readerMaySave: () => maySave })}
        />
      </QueryClientProvider>,
    );
    return { onRoll, onClose };
  }
  const roll = (name: string) => screen.queryByRole('button', { name });
  const press = async (name: string) => {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
  };

  it('offers each number a listed roll reads, for a reader who may save the character, and nothing for anyone else', () => {
    picker();
    expect(screen.getByRole('group', { name: 'Extra dice' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Help' })).toBeInTheDocument();
    // Crumbs goes back after a roll, but no roll reads it; Omen is the GM's.
    expect(screen.queryByRole('group', { name: 'Crumbs' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Omen' })).toBeNull();
    cleanup();
    for (const maySave of [false, null]) {
      picker({ maySave });
      expect(screen.queryByRole('group')).toBeNull();
      expect(roll('Knead (4d6kh1)')).not.toBeNull();
      cleanup();
    }
    picker({ readerIsGm: true, data: { ...SHEET, hunch: 2 } });
    expect(screen.getByRole('group', { name: 'Omen' })).toBeInTheDocument();
  });

  it('is not offered for a built-in game system', () => {
    picker({ who: { ...character({ abilities: { strength: 14 } }), gameSystem: 'FIFTH_EDITION' } });
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  it('lists each roll\'s dice as the number changes, and a roll the number puts out of reach comes and goes', async () => {
    server(stored(SHEET));
    picker();
    expect(roll('Knead (4d6kh1)')).not.toBeNull();
    expect(roll('Spark (98d6)')).not.toBeNull();
    await press('One more: Extra dice');
    expect(roll('Knead (5d6kh1)')).not.toBeNull();
    expect(roll('Knead (4d6kh1)')).toBeNull();
    expect(screen.getByRole('spinbutton', { name: 'Extra dice' })).toHaveValue(1);
    await act(async () => { fireEvent.change(screen.getByRole('spinbutton', { name: 'Extra dice' }), { target: { value: '3' } }); });
    expect(screen.queryByRole('button', { name: /^Spark/ })).toBeNull();
    // Still offered, though the roll that read it is gone.
    await press('One fewer: Extra dice');
    expect(roll('Spark (100d6)')).not.toBeNull();
  });

  it('rolls the dice shown, saves the change first, and the roll sets the number back', async () => {
    server(stored(SHEET));
    const { onRoll, onClose } = picker();
    await press('One more: Extra dice');
    expect(screen.getAllByRole('status').some((each) => each.textContent === 'Extra dice set to 1')).toBe(true);
    await press('Knead (5d6kh1)');
    expect(onRoll).toHaveBeenCalledWith('5d6kh1', 'Knead', 'Wren Tallow');
    expect(onClose).toHaveBeenCalled();
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(savedValues('extra_dice')).toEqual([1, 0]);
  });

  it('works as before where the control is not used', async () => {
    server(stored({ ...SHEET, extra_dice: 1 }));
    const { onRoll } = picker({ data: { ...SHEET, extra_dice: 1 } });
    await press('Knead (5d6kh1)');
    expect(onRoll).toHaveBeenCalledWith('5d6kh1', 'Knead', 'Wren Tallow');
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(savedValues('extra_dice')).toEqual([0]);
  });

  it('says a failed change, and puts the number and the dice listed back', async () => {
    const error = quietErrors();
    h.getCharacter.mockResolvedValue({ character: stored(SHEET) });
    h.updateCharacter.mockRejectedValue(BROKEN);
    picker();
    await press('One more: Extra dice');
    await waitFor(() => expect(h.showToast).toHaveBeenCalledWith('Extra dice could not be changed. Please try again.', 'error'));
    expect(screen.getByRole('spinbutton', { name: 'Extra dice' })).toHaveValue(0);
    expect(roll('Knead (4d6kh1)')).not.toBeNull();
    error.mockRestore();
  });

  it('stops saying the number a button asked for once its change fails', async () => {
    const error = quietErrors();
    let answer: (value: { character: Character }) => void = () => undefined;
    h.getCharacter.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    h.updateCharacter.mockRejectedValue(BROKEN);
    picker();
    const said = () => screen.getAllByRole('status').map((each) => each.textContent);
    await press('One more: Extra dice');
    expect(said()).toContain('Extra dice set to 1');
    await act(async () => { answer({ character: stored(SHEET) }); });
    await waitFor(() => expect(h.showToast).toHaveBeenCalledWith('Extra dice could not be changed. Please try again.', 'error'));
    expect(screen.getByRole('spinbutton', { name: 'Extra dice' })).toHaveValue(0);
    expect(said()).not.toContain('Extra dice set to 1');
    error.mockRestore();
  });

  it('shows the stored number in the box again where a typed change fails, and sends nothing more as the box is left', async () => {
    const error = quietErrors();
    h.getCharacter.mockResolvedValue({ character: stored(SHEET) });
    h.updateCharacter.mockRejectedValue(BROKEN);
    picker();
    const box = screen.getByRole('spinbutton', { name: 'Extra dice' });
    box.focus();
    await act(async () => { fireEvent.change(box, { target: { value: '2' } }); });
    await waitFor(() => expect(h.showToast).toHaveBeenCalledWith('Extra dice could not be changed. Please try again.', 'error'));
    expect(box).toHaveFocus();
    expect(box).toHaveValue(0);
    expect(roll('Knead (4d6kh1)')).not.toBeNull();
    fireEvent.blur(box);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(h.updateCharacter).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('leaves Enter in the box and Escape to what they did: Enter rolls nothing, Escape closes the menu', () => {
    const { onRoll, onClose } = picker();
    const box = screen.getByRole('spinbutton', { name: 'Extra dice' });
    box.focus();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onRoll).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('with the sheet open beside it, each writes only the number changed in it, on the character as it is now', async () => {
    const { now } = server(stored(SHEET));
    const entry = hold();
    render(<PackageSheetView character={character(SHEET)} entry={entry} onRoll={vi.fn<SheetRollHandler>()} rollMode="normal" afterRoll={() => undefined} />);
    picker();
    const [onSheet, inMenu] = screen.getAllByRole('button', { name: 'One more: Extra dice' });
    await act(async () => { fireEvent.click(onSheet); });
    await waitFor(() => expect(saves()).toHaveLength(1));
    // The menu still shows Extra dice at 0: changing Help there leaves the sheet's change alone.
    const [, helpInMenu] = screen.getAllByRole('button', { name: 'One more: Help' });
    await act(async () => { fireEvent.click(helpInMenu); });
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(now().data).toMatchObject({ extra_dice: 1, help: 2 });
    // And the other way: the menu, showing the character as its save answered, raises Extra dice; the sheet, still
    // showing the character from before, lowers Help, and leaves the menu's change alone.
    await act(async () => { fireEvent.click(inMenu); });
    await waitFor(() => expect(saves()).toHaveLength(3));
    const [helpOnSheet] = screen.getAllByRole('button', { name: 'One fewer: Help' });
    await act(async () => { fireEvent.click(helpOnSheet); });
    await waitFor(() => expect(saves()).toHaveLength(4));
    expect(now().data).toMatchObject({ extra_dice: 2, help: 0 });
    expect(savedValues('extra_dice')).toEqual([1, 1, 2, 2]);
  });
});

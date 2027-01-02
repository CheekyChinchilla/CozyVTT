/**
 * The editor of a character's sheet on an installed game system: a box of
 * its kind for each field the package lays out, held to what the server's
 * schema for the package takes; the values a formula works out read out and
 * never sent; every key it does not draw sent back as it was; and what is
 * for the GM alone neither shown to a player nor sent by one.
 *
 * What it saves for a sheet with every kind of field filled in is held to a
 * committed copy, which the server's test of editor shapes reads
 * (backend/src/validators/game-systems/__tests__/editorShapes.test.ts), so
 * a box that writes a shape the schema drops fails there.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, fireEvent, waitFor, act } from '@testing-library/react';
import type { Character, CharacterData } from '@/types';
import type { PackageSystemEntry } from '@/game-systems/entry';
import type { PackageField, PackageGroupSection, SystemPackage } from '@/utils/rules/packageDefinition';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { PackageSheetEditor } from '../PackageSheetEditor';

vi.mock('@/hooks/queries', () => ({
  useServerConfigQuery: () => ({ data: undefined }),
}));

// Rows and list entries the editor adds take ids from here, so what it saves is the same every run.
const ids = vi.hoisted(() => ({ next: 0 }));
vi.mock('@/utils/uuid', () => ({ randomId: () => `id-${++ids.next}` }));

beforeEach(() => {
  clearInstalledSystems();
  ids.next = 0;
});

type OnSave = (data: CharacterData, showToast?: boolean, tokenImageUrl?: string) => Promise<void>;
type Sheet = Record<string, unknown>;
type EditorProps = Parameters<typeof PackageSheetEditor>[0];

/** The entry of `definition`, held as the page holds a fetched one. */
function entryOf(definition: SystemPackage = examplePackage()): PackageSystemEntry {
  if (definition.id === EXAMPLE_ID) holdListedSystems([exampleRow()]);
  expect(holdDefinition(definition.id, EXAMPLE_CHECKSUM, definition)).toBe(true);
  const entry = installedEntry(definition.id);
  if (entry === undefined) throw new Error('The definition was not held');
  return entry;
}

function characterWith(data: unknown): Character {
  return {
    id: 'char-1', userId: 'owner', campaignId: 'camp-1', gameSystem: EXAMPLE_ID, name: 'Wren Tallow', tokenImageUrl: null,
    data: data as CharacterData, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

/** The example package with `change` made to a copy of it. */
function changed(change: (definition: SystemPackage) => void): SystemPackage {
  const definition = examplePackage();
  change(definition);
  return definition;
}

/**
 * The example with a resource section that stores its maximum and temporary
 * points (the package gives no maximum), and with a list without ticks:
 * the server's test of editor shapes builds the same package.
 */
const withReserve = (pkg: SystemPackage) => {
  pkg.sheet.sections.push({ id: 'reserve', type: 'resource', title: 'Reserve', temporary: true });
};
const withoutTicks = (pkg: SystemPackage) => {
  const cargo = pkg.sheet.sections.find((each) => each.id === 'cargo');
  if (cargo?.type === 'list') cargo.checkable = false;
};

function group(definition: SystemPackage, id: string): PackageGroupSection {
  const found = definition.sheet.sections.find((each) => each.id === id);
  if (found?.type !== 'group') throw new Error(`No group ${id}`);
  return found;
}

function field(definition: SystemPackage, id: string): PackageField {
  for (const section of definition.sheet.sections) {
    if (section.type !== 'group') continue;
    const found = section.fields.find((each) => each.id === id);
    if (found) return found;
  }
  throw new Error(`No field ${id}`);
}

/** A sheet of the example package with something in every part but the GM's notes. */
const FILLED: Sheet = {
  name: 'Wren Tallow', calling: 'pilot', motto: 'Read the water first.', veteran: true,
  grit: 41, knack: 65, nerve: 55,
  strain: { current: 5 }, luck: 7, debts: 'Owes the chandler\nfor rope',
  stamina: { current: 4 },
  trades: { caulk: { value: 30, practised: true }, rig: { value: 45 } },
  tools: [{ id: 'a', tool: 'Adze', condition: 'sound', edge: 3 }, { id: 'b', tool: 'Mallet' }],
  cargo: [{ id: 'c1', text: 'Tar', checked: true }, { id: 'c2', text: 'Oakum', checked: false }],
  story: 'Came down the coast in the autumn.',
};

function edit(data: unknown = FILLED, props: Partial<EditorProps> = {}, definition?: SystemPackage) {
  const onSave = vi.fn<OnSave>().mockResolvedValue(undefined);
  const onCancel = vi.fn();
  const entry = entryOf(definition);
  const view = render(<PackageSheetEditor character={characterWith(data)} entry={entry} onSave={onSave} onCancel={onCancel} {...props} />);
  return { onSave, onCancel, ...view };
}

/** Presses Save and answers what the editor saved, the `nth` time it saves. */
async function saved(onSave: ReturnType<typeof vi.fn<OnSave>>, nth = 1): Promise<Sheet> {
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(nth));
  return onSave.mock.calls[nth - 1][0] as Sheet;
}

const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
const textbox = (name: string) => screen.getByRole('textbox', { name });
const number = (name: string) => screen.getByRole('spinbutton', { name });
const checkbox = (name: string) => screen.getByRole('checkbox', { name });
const select = (name: string) => screen.getByRole('combobox', { name });
const region = (title: string) => screen.getByRole('region', { name: title });

/** Chooses the option of a select that reads `label`. */
function choose(box: HTMLElement, label: string) {
  const option = [...box.querySelectorAll('option')].find((each) => each.textContent === label);
  if (!option) throw new Error(`No option ${label}`);
  fireEvent.change(box, { target: { value: option.value } });
}

/** A save that finishes only when the test says so. */
function heldSave() {
  let finish: () => void = () => {};
  const onSave = vi.fn<OnSave>(() => new Promise<void>((resolve) => { finish = resolve; }));
  return { onSave, finish: () => finish() };
}

describe('the editor of an installed game system\'s sheet', () => {
  it('edits each kind of field and saves the shape the server\'s schema takes', async () => {
    const { onSave } = edit({ name: 'Wren Tallow', playerName: 'Ines' }, { readerIsGm: true });

    type(textbox('Motto'), 'Read the water first.');
    choose(select('Calling'), 'Pilot');
    fireEvent.click(checkbox('Sailed through a great storm'));
    type(number('Grit'), '40');
    type(number('Knack'), '65');
    type(number('Nerve'), '55.5');
    type(number('Luck'), '7');
    type(textbox('Debts'), 'Owes the chandler\nfor rope');
    type(number('Strain, current'), '3');
    type(number('Stamina, current'), '6');

    type(number('Caulk, Value'), '30');
    fireEvent.click(checkbox('Caulk, Practised'));
    type(number('Rig, Value'), '45');

    const tools = within(region('Tools'));
    fireEvent.click(tools.getByRole('button', { name: /Add Row/ }));
    fireEvent.click(tools.getByRole('button', { name: /Add Row/ }));
    type(textbox('Tools 1, Tool'), 'Adze');
    choose(select('Tools 1, Condition'), 'Sound');
    type(number('Tools 1, Edge'), '3');
    // A text box cleared is empty text; a number box cleared holds no number.
    type(textbox('Tools 2, Tool'), 'Mallet');
    type(textbox('Tools 2, Tool'), '');
    type(number('Tools 2, Edge'), '2');
    type(number('Tools 2, Edge'), '');

    const cargo = within(region('Cargo'));
    fireEvent.click(cargo.getByRole('button', { name: /Add Item/ }));
    type(textbox('Cargo, entry 1'), 'Tar');
    fireEvent.click(cargo.getByRole('button', { name: 'Tar done in Cargo' }));
    fireEvent.click(cargo.getByRole('button', { name: /Add Item/ }));
    type(textbox('Cargo, entry 2'), 'Oakum');

    type(textbox('Story so far'), 'Came down the coast in the autumn.');
    type(textbox("GM's notes"), 'Does not know the harbour master is her uncle.');

    const sheet = await saved(onSave);
    expect(sheet).toMatchObject({
      name: 'Wren Tallow', playerName: 'Ines', motto: 'Read the water first.', calling: 'pilot', veteran: true,
      grit: 40, knack: 65, nerve: 55.5, luck: 7, strain: { current: 3 }, stamina: { current: 6 },
      trades: { caulk: { value: 30, practised: true }, rig: { value: 45 } },
      tools: [{ id: 'id-1', tool: 'Adze', condition: 'sound', edge: 3 }, { id: 'id-2', tool: '' }],
      cargo: [{ id: 'id-3', text: 'Tar', checked: true }, { id: 'id-4', text: 'Oakum', checked: false }],
    });
    expect(onSave.mock.calls[0][1]).toBe(true);
    await expect(`${JSON.stringify(sheet, null, 2)}\n`).toMatchFileSnapshot('../../__tests__/storedSheets/saved/brine-and-bellows-edited.json');
  });

  it('reads out a value a formula works out, following what is typed, and saves none', async () => {
    const { onSave } = edit({ ...FILLED, grit: 40, grit_half: 999, knack_tens: 'stored by hand' });
    const half = screen.getByRole('group', { name: 'Grit, hard going' });
    expect(within(half).getByText('20')).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton', { name: 'Grit, hard going' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Quickness' })).toBeNull();

    type(number('Grit'), '50');
    expect(within(half).getByText('25')).toBeInTheDocument();
    const shows = screen.getByRole('group', { name: 'How it shows' });
    expect(within(shows).getByText('Tired')).toBeInTheDocument();
    type(number('Strain, current'), '2');
    expect(within(shows).getByText('Fresh')).toBeInTheDocument();

    const sheet = await saved(onSave);
    expect(sheet.grit).toBe(50);
    expect(sheet).not.toHaveProperty('grit_half');
    expect(sheet).not.toHaveProperty('knack_tens');
    expect(sheet).not.toHaveProperty('haul');
    expect(sheet).not.toHaveProperty('strain_level');
  });

  it('sends no number outside its field\'s bounds, and settles one typed there as the box is left', async () => {
    const { onSave } = edit();
    type(number('Grit'), '150');
    type(number('Nerve'), '150.5');
    type(number('Luck'), '7.6');
    type(number('Tools 1, Edge'), '25');
    type(number('Strain, current'), '-1');
    expect(number('Grit')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('A whole number from 1 to 99')).toBeInTheDocument();
    // Nerve says integer is false, so it takes fractions.
    expect(screen.getByText('A number from 1 to 99')).toBeInTheDocument();
    expect(screen.getByText('A whole number from 0 to 99')).toBeInTheDocument();

    const first = await saved(onSave);
    expect(first).toMatchObject({ grit: 41, luck: 7, strain: { current: 5 } });
    expect((first.tools as Sheet[])[0].edge).toBe(3);
    // What is typed stays in the box, through a save, until the box is left.
    expect(number('Grit')).toHaveValue(150);

    fireEvent.blur(number('Grit'));
    fireEvent.blur(number('Nerve'));
    fireEvent.blur(number('Luck'));
    fireEvent.blur(number('Tools 1, Edge'));
    fireEvent.blur(number('Strain, current'));
    expect(number('Grit')).toHaveValue(99);
    expect(number('Grit')).not.toHaveAttribute('aria-invalid');

    const second = await saved(onSave, 2);
    // A whole number box moves to the nearest whole number.
    expect(second).toMatchObject({ grit: 99, nerve: 99, luck: 8, strain: { current: 0 } });
    expect((second.tools as Sheet[])[0].edge).toBe(20);
  });

  it('takes hit points below zero where the resource says belowZero, and nowhere else', async () => {
    const below = examplePackage();
    below.sheet.sections[3] = { ...below.sheet.sections[3], belowZero: true } as SystemPackage['sheet']['sections'][number];
    const { onSave } = edit(FILLED, {}, below);
    type(number('Stamina, current'), '-3');
    type(number('Strain, current'), '-1');
    expect(number('Stamina, current')).not.toHaveAttribute('aria-invalid');
    expect(number('Strain, current')).toHaveAttribute('aria-invalid', 'true');
    expect(await saved(onSave)).toMatchObject({ stamina: { current: -3 }, strain: { current: 5 } });
  });

  it('takes a number away when its box is emptied', async () => {
    const { onSave } = edit();
    type(number('Grit'), '');
    fireEvent.blur(number('Grit'));
    expect(number('Grit')).toHaveValue(null);
    expect(await saved(onSave)).not.toHaveProperty('grit');
  });

  it('keeps a stored number outside its bounds until it is typed over', async () => {
    const { onSave } = edit({ ...FILLED, grit: 140 });
    expect(number('Grit')).toHaveValue(140);
    expect(number('Grit')).toHaveAttribute('aria-invalid', 'true');
    fireEvent.focus(number('Grit'));
    fireEvent.blur(number('Grit'));
    expect((await saved(onSave)).grit).toBe(140);
  });

  it('sends back every key the package does not draw, as it was', async () => {
    const stored = {
      themeColor: 'Emerald', ...FILLED, playerName: 'Ines', retired_part: { current: 2, note: 'from 0.9' }, old_notes: 'Kept from before',
    };
    const { onSave } = edit(stored);
    type(textbox('Motto'), 'Mind the tide.');
    const sheet = await saved(onSave);
    expect(sheet).toEqual({ ...stored, motto: 'Mind the tide.' });
    expect(Object.keys(sheet)).toEqual(Object.keys(stored));
  });

  it('sends no values no longer on the sheet, which the server keeps as stored whatever a save sends', async () => {
    const { onSave } = edit({ ...FILLED, retired: { motto: { label: 'Motto', value: 'Read the water first.', version: '1.0.0', retiredAt: '2026-11-29T12:00:00.000Z', type: 'text' } } });
    type(textbox('Motto'), 'Mind the tide.');
    const sheet = await saved(onSave);
    expect(sheet).not.toHaveProperty('retired');
    expect(sheet).toEqual({ ...FILLED, motto: 'Mind the tide.' });
  });

  it('saves a sheet opened and saved with nothing changed as it was', async () => {
    const { onSave } = edit({ ...FILLED, themeColor: '#336699' });
    expect(await saved(onSave)).toEqual({ ...FILLED, themeColor: '#336699' });
  });

  it('discards what was typed on Cancel, and leaves the character as it was', () => {
    const character = characterWith(JSON.parse(JSON.stringify(FILLED)));
    const onSave = vi.fn<OnSave>().mockResolvedValue(undefined);
    const onCancel = vi.fn();
    const onDirtyChange = vi.fn();
    const entry = entryOf();
    const { unmount } = render(
      <PackageSheetEditor character={character} entry={entry} onSave={onSave} onCancel={onCancel} onDirtyChange={onDirtyChange} />,
    );
    type(textbox('Motto'), 'Never mind.');
    type(number('Caulk, Value'), '60');
    fireEvent.click(within(region('Tools')).getByRole('button', { name: 'Remove Adze' }));
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
    unmount();
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    expect(character.data).toEqual(FILLED);

    render(<PackageSheetEditor character={character} entry={entry} onSave={onSave} onCancel={onCancel} />);
    expect(textbox('Motto')).toHaveValue('Read the water first.');
  });

  it('keeps what was typed during a save, and stays open with it unsaved', async () => {
    const { onSave, finish } = heldSave();
    const onDirtyChange = vi.fn();
    const onDone = vi.fn();
    edit(FILLED, { onSave, onDirtyChange, onDone });

    type(textbox('Motto'), 'Typed before saving');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    type(textbox('Motto'), 'Typed while saving');
    await act(async () => finish());

    expect(textbox('Motto')).toHaveValue('Typed while saving');
    expect((onSave.mock.calls[0][0] as Sheet).motto).toBe('Typed before saving');
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('is done once a save goes through with nothing typed meanwhile', async () => {
    const { onSave, finish } = heldSave();
    const onDirtyChange = vi.fn();
    const onDone = vi.fn();
    edit(FILLED, { onSave, onDirtyChange, onDone });

    expect(onDirtyChange).not.toHaveBeenCalled();
    type(textbox('Motto'), 'Typed before saving');
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    await act(async () => finish());

    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it('stays open with what was typed when the save fails', async () => {
    const onSave = vi.fn<OnSave>(() => Promise.reject(new Error('refused')));
    const onDone = vi.fn();
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    edit(FILLED, { onSave, onDone });
    type(textbox('Motto'), 'Not saved');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
    expect(textbox('Motto')).toHaveValue('Not saved');
    expect(onDone).not.toHaveBeenCalled();
    quiet.mockRestore();
  });
});

describe('the parts for the GM alone', () => {
  const withSecretLuck = () => changed((definition) => {
    field(definition, 'luck').gmOnly = true;
  });

  // The server sends a GM-only key to the campaign's GM alone, so a
  // player's sheet holds none.
  it('are neither shown to a player nor sent by one, whose sheet holds none of them', async () => {
    const { luck: _luck, ...playerSheet } = FILLED;
    const { onSave } = edit(playerSheet, {}, withSecretLuck());
    expect(screen.queryByRole('textbox', { name: "GM's notes" })).toBeNull();
    expect(screen.queryByRole('spinbutton', { name: 'Luck' })).toBeNull();
    expect(screen.queryByText('GM only')).toBeNull();

    type(textbox('Motto'), 'Mind the tide.');
    const sheet = await saved(onSave);
    expect(sheet).not.toHaveProperty('gm_notes');
    expect(sheet).not.toHaveProperty('luck');
    expect(sheet).toEqual({ ...playerSheet, motto: 'Mind the tide.' });
  });

  // The GM's save replaces the whole sheet, so a part the editor left out
  // would be deleted. A sheet that holds a GM-only key was sent to the GM.
  it('are drawn and sent where the sheet handed in holds them, though the host does not say the reader is the GM', async () => {
    const { onSave } = edit({ ...FILLED, gm_notes: 'Owes the harbourmaster' }, {}, withSecretLuck());
    expect(within(region("GM's notes")).getByText('GM only')).toBeInTheDocument();
    expect(textbox("GM's notes")).toHaveValue('Owes the harbourmaster');
    expect(number('Luck')).toHaveValue(7);

    type(textbox('Motto'), 'Mind the tide.');
    expect(await saved(onSave)).toEqual({ ...FILLED, gm_notes: 'Owes the harbourmaster', motto: 'Mind the tide.' });
  });

  it('stay drawn while the GM empties one', async () => {
    const { onSave } = edit({ ...FILLED, gm_notes: 'Owes the harbourmaster' }, {}, withSecretLuck());
    type(number('Luck'), '');
    expect(number('Luck')).toHaveValue(null);
    expect(await saved(onSave)).not.toHaveProperty('luck');
  });

  it('are shown to the campaign\'s GM, marked, and saved with what the GM typed', async () => {
    const { onSave } = edit({ ...FILLED, gm_notes: 'Owes the harbourmaster' }, { readerIsGm: true }, withSecretLuck());
    const notes = region("GM's notes");
    expect(within(notes).getByText('GM only')).toBeInTheDocument();
    expect(textbox("GM's notes")).toHaveValue('Owes the harbourmaster');
    expect(number('Luck')).toHaveValue(7);
    expect(within(region('Wear')).getByText('GM only')).toBeInTheDocument();

    type(textbox("GM's notes"), 'Owes nobody now');
    type(number('Luck'), '9');
    expect(await saved(onSave)).toMatchObject({ gm_notes: 'Owes nobody now', luck: 9 });
  });

  it('are offered to the GM where nothing is written in them yet', async () => {
    const { onSave } = edit(FILLED, { readerIsGm: true });
    expect(textbox("GM's notes")).toHaveValue('');
    expect(await saved(onSave)).not.toHaveProperty('gm_notes');
  });
});

describe('each kind of box', () => {
  it('offers a select\'s choices by their labels, and stores the chosen id or none', async () => {
    const { onSave } = edit();
    const calling = select('Calling');
    expect([...calling.querySelectorAll('option')].map((option) => option.textContent)).toEqual(['Not chosen', 'Shipwright', 'Chandler', 'Pilot']);
    // Told apart by their places: no id of the package is written into the page.
    expect([...calling.querySelectorAll('option')].map((option) => option.value)).toEqual(['', '0', '1', '2']);
    expect((calling as HTMLSelectElement).selectedOptions[0]).toHaveTextContent('Pilot');

    choose(calling, 'Chandler');
    expect((await saved(onSave)).calling).toBe('chandler');
    choose(calling, 'Not chosen');
    expect(await saved(onSave, 2)).not.toHaveProperty('calling');
  });

  // The server refuses a save holding an id the package does not offer, so
  // the player must be able to choose another, or none.
  it('shows a stored choice the package no longer offers as such, kept until another is chosen', async () => {
    const { onSave } = edit({ ...FILLED, calling: 'rusty' });
    const calling = select('Calling') as HTMLSelectElement;
    const kept = calling.selectedOptions[0];
    expect(kept).toHaveTextContent('(no longer offered)');
    expect(kept).toBeDisabled();
    expect((await saved(onSave)).calling).toBe('rusty');

    choose(calling, 'Not chosen');
    expect(await saved(onSave, 2)).not.toHaveProperty('calling');
    expect(screen.queryByRole('option', { name: '(no longer offered)' })).toBeNull();
  });

  it('edits only the parts of a resource the sheet stores, and reads out a maximum the package gives', async () => {
    const { onSave } = edit({ ...FILLED, grit: 40, nerve: 60 }, {}, changed(withReserve));
    expect(screen.queryByRole('spinbutton', { name: 'Strain, maximum' })).toBeNull();
    expect(screen.queryByRole('spinbutton', { name: 'Stamina, maximum' })).toBeNull();
    expect(screen.queryByRole('spinbutton', { name: 'Stamina, temporary' })).toBeNull();
    expect(within(screen.getByRole('group', { name: 'Strain' })).getByText('of 10')).toBeInTheDocument();
    expect(within(region('Stamina')).getByText('of 10')).toBeInTheDocument();

    type(number('Reserve, current'), '2');
    type(number('Reserve, maximum'), '8');
    type(number('Reserve, temporary'), '1');
    type(number('Stamina, current'), '7');
    expect(await saved(onSave)).toMatchObject({ reserve: { current: 2, maximum: 8, temporary: 1 }, stamina: { current: 7 } });
  });

  it('shows a current value nothing is written in yet as the maximum, or 0 where it starts empty, and writes nothing until it is changed', async () => {
    const { onSave } = edit({ grit: 40, nerve: 55 });
    expect(number('Stamina, current')).toHaveValue(9);
    // Strain starts empty.
    expect(number('Strain, current')).toHaveValue(0);
    expect(region('Stamina').querySelector<HTMLElement>('.rounded-full > div')?.style.width).toBe('100%');
    expect(await saved(onSave)).toEqual({ grit: 40, nerve: 55 });
    type(number('Stamina, current'), '6');
    expect(await saved(onSave, 2)).toEqual({ grit: 40, nerve: 55, stamina: { current: 6 } });
  });

  it('edits the cells of a table\'s fixed rows by their labels, and keeps the rest of the table', async () => {
    const { onSave } = edit();
    const trades = region('Trades');
    expect(within(trades).getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual(['Caulk', 'Rig', 'Haggle', 'Forecast', 'Swim']);
    expect(within(trades).queryByRole('textbox')).toBeNull();

    type(number('Rig, Value'), '50');
    fireEvent.click(checkbox('Haggle, Practised'));
    expect((await saved(onSave)).trades).toEqual({ caulk: { value: 30, practised: true }, rig: { value: 50 }, haggle: { practised: true } });
  });

  it('adds, moves and removes the rows of a table the player fills', async () => {
    const { onSave } = edit();
    const tools = within(region('Tools'));
    expect(tools.getByRole('button', { name: 'Move Adze up' })).toBeDisabled();
    expect(tools.getByRole('button', { name: 'Move Mallet down' })).toBeDisabled();

    fireEvent.click(tools.getByRole('button', { name: 'Move Adze down' }));
    expect(textbox('Tools 1, Tool')).toHaveValue('Mallet');
    fireEvent.click(tools.getByRole('button', { name: 'Remove Mallet' }));
    fireEvent.click(tools.getByRole('button', { name: /Add Row/ }));
    expect(textbox('Tools 2, Tool')).toHaveValue('');

    expect((await saved(onSave)).tools).toEqual([{ id: 'a', tool: 'Adze', condition: 'sound', edge: 3 }, { id: 'id-1' }]);
  });

  it('edits a list\'s entries, and adds one without a tick to a list that has none', async () => {
    const { onSave } = edit({ ...FILLED, cargo: [{ id: 'c1', text: 'Tar' }] }, {}, changed(withoutTicks));
    const cargo = within(region('Cargo'));
    expect(cargo.queryByRole('button', { name: /^Tar done/ })).toBeNull();
    type(textbox('Cargo, entry 1'), 'Tar, two barrels');
    fireEvent.click(cargo.getByRole('button', { name: /Add Item/ }));
    expect((await saved(onSave)).cargo).toEqual([{ id: 'c1', text: 'Tar, two barrels' }, { id: 'id-1', text: '' }]);
  });

  // Held to the server's schema by its test of editor shapes, as the save of the example is.
  it('saves a resource that stores its maximum and temporary points, and a list without ticks, in the shape the schema takes', async () => {
    const { onSave } = edit({ name: 'Wren Tallow', playerName: 'Ines' }, {}, changed((pkg) => {
      withReserve(pkg);
      withoutTicks(pkg);
    }));
    type(number('Reserve, current'), '2');
    type(number('Reserve, maximum'), '8');
    type(number('Reserve, temporary'), '1');
    const cargo = within(region('Cargo'));
    fireEvent.click(cargo.getByRole('button', { name: /Add Item/ }));
    type(textbox('Cargo, entry 1'), 'Tar');
    fireEvent.click(cargo.getByRole('button', { name: /Add Item/ }));

    const sheet = await saved(onSave);
    expect(sheet).toEqual({
      name: 'Wren Tallow', playerName: 'Ines', reserve: { current: 2, maximum: 8, temporary: 1 },
      cargo: [{ id: 'id-1', text: 'Tar' }, { id: 'id-2', text: '' }],
    });
    await expect(`${JSON.stringify(sheet, null, 2)}\n`).toMatchFileSnapshot('../../__tests__/storedSheets/saved/brine-and-bellows-reserve-edited.json');
  });

  it('writes long text as plain text, in a box of several lines', () => {
    edit();
    expect(textbox('Story so far').tagName).toBe('TEXTAREA');
    expect(textbox('Debts').tagName).toBe('TEXTAREA');
    expect(textbox('Debts')).toHaveValue('Owes the chandler\nfor rope');
  });

  it('asks for a name before saving', async () => {
    const { onSave } = edit();
    type(textbox('Name'), '  ');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Name is required.');
    expect(onSave).not.toHaveBeenCalled();

    type(textbox('Name'), 'Maren Tolk');
    expect(screen.queryByRole('alert')).toBeNull();
    expect((await saved(onSave)).name).toBe('Maren Tolk');
  });
});

describe('what the package names', () => {
  it('is drawn and read out as text, never as markup', () => {
    const definition = changed((pkg) => {
      field(pkg, 'grit').label = '<b>Grit</b>';
      group(pkg, 'identity').title = '<i>Identity</i>';
      const calling = field(pkg, 'calling');
      if (calling.type === 'select') calling.options[0].label = '<img src=x onerror=alert(1)>';
    });
    const { container } = edit(FILLED, {}, definition);
    expect(number('<b>Grit</b>')).toBeInTheDocument();
    expect(region('<i>Identity</i>')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '<img src=x onerror=alert(1)>' })).toBeInTheDocument();
    expect(container.querySelector('b, i, img[src="x"]')).toBeNull();
  });

  it('names every box and every button', () => {
    const { container } = edit(FILLED, { readerIsGm: true });
    const boxes = [...container.querySelectorAll<HTMLElement>('input:not([type="file"]), select, textarea')];
    expect(boxes.length).toBeGreaterThan(25);
    for (const box of boxes) expect(box).toHaveAccessibleName();
    for (const button of screen.getAllByRole('button')) expect(button).toHaveAccessibleName();
  });
});

describe('the editor\'s own parts', () => {
  it('offers a token picture unless told not to', () => {
    const { container, unmount } = edit();
    expect(container.querySelector('input[type="file"]')).not.toBeNull();
    unmount();
    const without = edit(FILLED, { allowTokenPicture: false });
    expect(without.container.querySelector('input[type="file"]')).toBeNull();
  });

  it('heads the sheet with the name being edited and the game system\'s', () => {
    edit();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Editing: Wren Tallow');
    expect(screen.getByText('Brine & Bellows')).toBeInTheDocument();
  });

  it('says so, and offers no Save, while the game system\'s sheet has not loaded', () => {
    holdListedSystems([exampleRow()]);
    const entry = installedEntry(EXAMPLE_ID);
    if (entry === undefined) throw new Error('The package is not listed');
    expect(entry.definition).toBeNull();
    const onCancel = vi.fn();
    render(<PackageSheetEditor character={characterWith(FILLED)} entry={entry} onSave={vi.fn<OnSave>()} onCancel={onCancel} />);
    expect(screen.getByText("This game system's sheet has not loaded yet.")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  // The list is fetched again when the window gains focus, and a package
  // updated meanwhile drops the definition the page held. The editor goes on
  // with the one it opened with; the new one reaches the player through the
  // server's answer to the save, or the next time the sheet opens.
  it('keeps what was typed, and the sheet it opened with, while the package is updated under it', async () => {
    const onSave = vi.fn<OnSave>().mockResolvedValue(undefined);
    const onDirtyChange = vi.fn();
    const character = characterWith(FILLED);
    const editor = (entry: PackageSystemEntry) => (
      <PackageSheetEditor character={character} entry={entry} onSave={onSave} onCancel={vi.fn()} onDirtyChange={onDirtyChange} />
    );
    const { rerender } = render(editor(entryOf()));
    type(textbox('Motto'), 'Typed before the update');
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    const updatedChecksum = 'b'.repeat(64);
    holdListedSystems([exampleRow({ checksum: updatedChecksum })]);
    const dropped = installedEntry(EXAMPLE_ID);
    if (dropped === undefined) throw new Error('The package is not listed');
    expect(dropped.definition).toBeNull();
    rerender(editor(dropped));
    expect(screen.queryByText("This game system's sheet has not loaded yet.")).toBeNull();
    expect(textbox('Motto')).toHaveValue('Typed before the update');

    expect(holdDefinition(EXAMPLE_ID, updatedChecksum, changed((pkg) => { field(pkg, 'motto').label = 'Saying'; }))).toBe(true);
    const updated = installedEntry(EXAMPLE_ID);
    if (updated?.definition === null || updated === undefined) throw new Error('The new definition is not held');
    rerender(editor(updated));
    expect(textbox('Motto')).toHaveValue('Typed before the update');
    expect(screen.queryByRole('textbox', { name: 'Saying' })).toBeNull();

    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    expect(onDirtyChange).not.toHaveBeenCalledWith(false);
    expect((await saved(onSave)).motto).toBe('Typed before the update');
  });
});

// The render is held to the bound the view's test holds 1,000 fields to. The
// keystroke after it draws the sheet again, and the editor works the
// formulas out once for each change; it is held to 1 s, so a slowdown of
// several times fails. Here they take about 0.2 s and 0.15 s, and CI runs
// these tests with coverage at about 2.7 times that.
describe('a sheet of 1,000 fields', () => {
  const BOUND_MS = 3_000;
  const KEYSTROKE_BOUND_MS = 1_000;
  it('is drawn, and takes a keystroke, within the time bound', { timeout: 20_000 }, () => {
    const definition = examplePackage();
    definition.id = 'many-fields';
    const kinds = (index: number): PackageField => {
      const id = `f${index}`;
      switch (index % 5) {
        case 0: return { id, label: `Number ${index}`, type: 'number', min: 0, max: 99 };
        case 1: return { id, label: `Worked out ${index}`, type: 'computed', formula: `f${index - 1} * 2` };
        case 2: return { id, label: `Text ${index}`, type: 'text' };
        case 3: return { id, label: `Choice ${index}`, type: 'select', options: [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }] };
        default: return { id, label: `Tick ${index}`, type: 'boolean' };
      }
    };
    definition.sheet = {
      nameField: 'f2',
      sections: Array.from({ length: 10 }, (_, at): PackageGroupSection => ({
        id: `g${at}`, title: `Group ${at}`, type: 'group', columns: 3,
        fields: Array.from({ length: 100 }, (_, index) => kinds(at * 100 + index)),
      })),
    };
    definition.table = {};
    definition.presets = [];
    const data = Object.fromEntries(Array.from({ length: 1000 }, (_, index) => [`f${index}`, index % 5 === 0 ? index % 100 : index % 5 === 3 ? 'two' : 'x']));
    const entry = entryOf(definition);

    const started = performance.now();
    render(<PackageSheetEditor character={characterWith(data)} entry={entry} onSave={vi.fn<OnSave>()} onCancel={vi.fn()} />);
    const drawn = performance.now() - started;
    expect(drawn).toBeLessThan(BOUND_MS);
    expect(screen.getAllByRole('spinbutton')).toHaveLength(200);

    const typed = performance.now();
    type(number('Number 100'), '7');
    const keystroke = performance.now() - typed;
    expect(keystroke).toBeLessThan(KEYSTROKE_BOUND_MS);
    expect(within(screen.getByRole('group', { name: 'Worked out 101' })).getByText('14')).toBeInTheDocument();
  });
});

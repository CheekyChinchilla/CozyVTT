/**
 * An entry of a sheet stored with no name is shown with the rest of what it
 * holds, in the read view as in the editor, and Save agrees with both.
 *
 * The read view left a 5E or Fantasy d20 feature with no name out, text and
 * all, while the editor showed it. Every list on every sheet whose entries
 * have a name, a title or the like is tried here, found by walking the stored
 * sheets, which hold every field their schema takes (a backend test checks
 * that). storedSheets/unnamed.json lists those the server takes without one,
 * which the same backend test holds to the schemas: the editor saves these as
 * they are, and asks for the name of any other as the sheet opens.
 */
import type { ReactElement } from 'react';
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Character, CharacterData } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { FifthEditionCharacterEditor } from '../fifth-edition/FifthEditionCharacterEditor';
import { FifthEditionCharacterView } from '../fifth-edition/FifthEditionCharacterView';
import { FantasyD20CharacterEditor } from '../fantasy-d20/FantasyD20CharacterEditor';
import { FantasyD20CharacterView } from '../fantasy-d20/FantasyD20CharacterView';
import { HorrorD100CharacterEditor } from '../horror-d100/HorrorD100CharacterEditor';
import { HorrorD100CharacterView } from '../horror-d100/HorrorD100CharacterView';
import { FlexibleCharacterSheetEdit } from '../flexible/FlexibleCharacterSheetEdit';
import { FlexibleCharacterSheetView } from '../flexible/FlexibleCharacterSheetView';
import { PackageSheetEditor } from '../package/PackageSheetEditor';
import { PackageSheetView } from '../package/PackageSheetView';
import fifthSheet from './storedSheets/5e.json';
import fantasySheet from './storedSheets/fantasy-d20.json';
import horrorSheet from './storedSheets/horror-d100.json';
import packageSheet from './storedSheets/brine-and-bellows.json';
import unnamed from './storedSheets/unnamed.json';

vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

type Sheet = Record<string, unknown>;
type OnSave = (data: CharacterData) => Promise<void>;
/** What an entry is called by, on one sheet or another. The last two are the example package's own columns. */
const NAMES = ['name', 'title', 'specialty', 'class', 'tool', 'weapon'];

interface Named {
  /** Where the list, or the one entry, is on the sheet: `spellcasting.spells`. */
  path: string;
  key: string;
}

const isSheet = (value: unknown): value is Sheet => typeof value === 'object' && value !== null && !Array.isArray(value);
const at = (sheet: Sheet, path: string): unknown => path.split('.').reduce<unknown>((value, key) => (value as Sheet)[key], sheet);
/** The first entry of a list that is not a bare name, or the one entry itself. */
const entryAt = (sheet: Sheet, path: string): Sheet => {
  const held = at(sheet, path);
  const entry: unknown = Array.isArray(held) ? held.find(isSheet) : held;
  if (!isSheet(entry)) throw new Error(`no entry at ${path}`);
  return entry;
};

/** Every list on a sheet whose entries are called by something, and every part that is. */
function namedParts(sheet: Sheet): Named[] {
  const found: Named[] = [];
  const walk = (value: unknown, path: string) => {
    if (Array.isArray(value)) {
      value.forEach((entry, i) => { if (isSheet(entry)) look(entry, path, `${path}.${i}`); });
    } else if (isSheet(value)) look(value, path, path);
  };
  const look = (entry: Sheet, path: string, own: string) => {
    const key = NAMES.find((one) => typeof entry[one] === 'string');
    if (key && path && !found.some((one) => one.path === path)) found.push({ path, key });
    // The record of a conversion is the server's, and never typed in.
    for (const [part, inside] of Object.entries(entry)) if (part !== 'converted') walk(inside, own ? `${own}.${part}` : part);
  };
  walk(sheet, '');
  return found;
}

const character = (gameSystem: string | null, data: Sheet): Character => ({
  id: 'c', userId: 'u', name: 'Aldra', gameSystem, campaignId: null, tokenImageUrl: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', data,
} as Character);
const onCancel = () => {};
const example = () => installedEntry(EXAMPLE_ID)!;

const flexible: Sheet = {
  sections: [
    { id: 's1', title: 'Stats', type: 'stats', fields: [{ id: 'f1', name: 'Might', value: 4711 }] },
    { id: 's3', title: 'Story', type: 'text', value: 'Long ago 4712' },
    { id: 's4', title: 'Gear', type: 'table', columns: [{ id: 'c1', name: 'Item' }], rows: [{ id: 'r1', cells: { c1: 'Sword 4713' } }] },
  ],
};

const SHEETS: { file: string; sheet: Sheet; takes: string[]; view: (data: Sheet) => ReactElement; editor: (data: Sheet, onSave: OnSave) => ReactElement }[] = [
  {
    file: '5e', sheet: fifthSheet, takes: unnamed['5e'], view: (data) => <FifthEditionCharacterView character={character('FIFTH_EDITION', data)} />,
    editor: (data, onSave) => <FifthEditionCharacterEditor character={character('FIFTH_EDITION', data)} onSave={onSave} onCancel={onCancel} />,
  },
  {
    file: 'fantasy-d20', sheet: fantasySheet, takes: unnamed['fantasy-d20'], view: (data) => <FantasyD20CharacterView character={character('FANTASY_D20', data)} />,
    editor: (data, onSave) => <FantasyD20CharacterEditor character={character('FANTASY_D20', data)} onSave={onSave} onCancel={onCancel} />,
  },
  {
    file: 'horror-d100', sheet: horrorSheet, takes: unnamed['horror-d100'], view: (data) => <HorrorD100CharacterView character={character('HORROR_D100', data)} />,
    editor: (data, onSave) => <HorrorD100CharacterEditor character={character('HORROR_D100', data)} onSave={onSave} onCancel={onCancel} />,
  },
  {
    // An installed system asks for no name but the character's.
    file: 'brine-and-bellows', sheet: packageSheet, takes: ['tools', 'weapons'], view: (data) => <PackageSheetView character={character(EXAMPLE_ID, data)} entry={example()} readerIsGm />,
    editor: (data, onSave) => <PackageSheetEditor character={character(EXAMPLE_ID, data)} entry={example()} readerIsGm onSave={onSave} onCancel={onCancel} />,
  },
  {
    file: 'flexible', sheet: flexible, takes: ['sections', 'sections.0.fields', 'sections.2.columns'], view: (data) => <FlexibleCharacterSheetView character={character(null, data)} />,
    editor: (data, onSave) => <FlexibleCharacterSheetEdit character={character(null, data)} onSave={onSave} onCancel={onCancel} />,
  },
];

beforeAll(() => {
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
});
afterAll(clearInstalledSystems);

/** Everything on every tab, in words and in boxes. */
function everything(): string {
  const tabs = screen.queryAllByRole('tab');
  const read = () => `${document.body.textContent}${[...document.querySelectorAll<HTMLInputElement>('input, textarea, select')].map((box) => box.value).join('|')}`;
  if (tabs.length === 0) return read();
  return tabs.map((tab) => { fireEvent.click(tab); return read(); }).join('\n');
}
const drawn = (element: ReactElement): string => {
  render(element);
  const all = everything();
  cleanup();
  return all;
};
/** The text and numbers an entry holds that no other part of the sheet repeats. */
const ownTexts = (value: unknown): string[] =>
  typeof value === 'string' || typeof value === 'number' ? (/\d{4}/.test(String(value)) ? [String(value)] : []) : typeof value === 'object' && value !== null ? Object.values(value).flatMap(ownTexts) : [];
/** The Horror d100 specialties are lists of one kind, tried together. */
const together = (parts: Named[]): Named[][] => {
  const skills = parts.filter(({ path }) => path.startsWith('skills.'));
  return [...parts.filter((part) => !skills.includes(part)).map((part) => [part]), ...(skills.length > 0 ? [skills] : [])];
};

const CASES = SHEETS.flatMap((sheet) => together(namedParts(sheet.sheet)).map((parts) => ({ ...sheet, parts, what: parts.length > 1 ? 'skills' : parts[0].path })));

it('finds the lists of every sheet', () => {
  const found = (file: string) => CASES.filter((one) => one.file === file).map(({ what }) => what).sort();
  expect(found('5e')).toEqual(['alliesAndOrganizations', 'attacks', 'customSkills', 'featuresAndTraits', 'hitDice', 'inventory', 'spellcasting', 'spellcasting.spells']);
  expect(found('fantasy-d20')).toEqual([
    'alliesAndOrganizations', 'classFeatures', 'feats.ancestryAndHeritage', 'feats.bonus', 'feats.class', 'feats.general', 'feats.skill', 'inventory', 'loreSkills',
    'spellcasting.cantrips', 'spellcasting.focusSpells.spells', 'spellcasting.innateSpells', 'spellcasting.rituals', 'spellcasting.spells', 'strikes',
  ]);
  expect(found('horror-d100')).toEqual(['armor', 'contacts', 'possessions', 'skills', 'story', 'weapons']);
  expect(found('brine-and-bellows')).toEqual(['tools', 'weapons']);
  expect(found('flexible')).toEqual(['sections', 'sections.0.fields', 'sections.2.columns']);
});

describe.each(CASES)('$file: an entry of $what with no name', ({ sheet, takes, view, editor, parts }) => {
  const stored = (name?: string): Sheet => {
    const copy = structuredClone(sheet);
    for (const { path, key } of parts) if (name !== undefined) entryAt(copy, path)[key] = name;
    return copy;
  };

  it('shows the rest of it in the read view and in the editor', () => {
    const rest = parts.flatMap(({ path }) => ownTexts(entryAt(stored(''), path)));
    for (const draw of [view, (data: Sheet) => editor(data, async () => {})]) {
      const named = drawn(draw(stored()));
      const nameless = drawn(draw(stored('')));
      expect(rest.filter((text) => named.includes(text) && !nameless.includes(text))).toEqual([]);
    }
    const without = structuredClone(sheet);
    for (const { path } of parts) {
      const held = at(without, path);
      if (Array.isArray(held)) held.splice(held.findIndex(isSheet), 1);
    }
    if (Array.isArray(at(without, parts[0].path))) expect(drawn(view(stored('')))).not.toBe(drawn(view(without)));
  });

  it('is saved as it is, or asked about as the sheet opens', async () => {
    const onSave = vi.fn<OnSave>().mockResolvedValue(undefined);
    render(editor(stored(''), onSave));
    const save = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Save/ })); });
    const asked = screen.queryByRole('alert');
    if (asked === null) {
      await save();
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
      const saved = onSave.mock.calls[0][0] as Sheet;
      const [{ path }] = parts;
      if (path === 'possessions') {
        // A possession is a line of a box, whose words it is stored as.
        const { name, notes } = entryAt(saved, path);
        expect(`${String(name)} - ${String(notes)}`).toBe(`- ${String(entryAt(sheet, path).notes)}`);
        return;
      }
      cleanup();
      const savedNamed = vi.fn<OnSave>().mockResolvedValue(undefined);
      render(editor(stored(), savedNamed));
      await save();
      await waitFor(() => expect(savedNamed).toHaveBeenCalledTimes(1));
      // The same entry as with its name, but for the name.
      for (const part of parts) expect(entryAt(saved, part.path)).toEqual({ ...entryAt(savedNamed.mock.calls[0][0] as Sheet, part.path), [part.key]: '' });
      expect(parts.map((part) => part.path).filter((one) => !takes.includes(one))).toEqual([]);
      return;
    }
    expect(parts.some((part) => takes.includes(part.path))).toBe(false);
    // Said without a press, and the line about it goes to the box.
    const [line, ...others] = within(asked).getAllByRole('button');
    expect(others).toEqual([]);
    fireEvent.click(line);
    const box = document.activeElement as HTMLInputElement;
    expect(box).toBeInvalid();
    expect(box).toHaveValue('');
    await save();
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: 'Now named' } });
    expect(screen.queryByRole('alert')).toBeNull();
    await save();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const [{ path, key }] = parts;
    expect(at(onSave.mock.calls[0][0] as Sheet, path)).toContainEqual(expect.objectContaining({ [key]: 'Now named' }));
  });
});

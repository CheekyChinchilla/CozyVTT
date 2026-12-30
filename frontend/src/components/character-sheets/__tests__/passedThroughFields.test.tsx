/**
 * Focus passing through a box is no change to the sheet.
 *
 * A number box a sheet has nothing stored for wrote its fallback as it was
 * left, so Tab across the editor made the sheet unsaved, and Cancel, Escape,
 * Back and a reload asked about changes nobody had made. Every box, tick and
 * list of every sheet type is passed through here, on a sheet that holds
 * everything and on ones with values missing.
 */

import type React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { FifthEditionCharacterEditor } from '../fifth-edition/FifthEditionCharacterEditor';
import { FantasyD20CharacterEditor } from '../fantasy-d20/FantasyD20CharacterEditor';
import { HorrorD100CharacterEditor } from '../horror-d100/HorrorD100CharacterEditor';
import { FlexibleCharacterSheetEdit } from '../flexible/FlexibleCharacterSheetEdit';
import { PackageSheetEditor } from '../package/PackageSheetEditor';
import type { Character, CharacterData } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import fifthSheet from './storedSheets/5e.json';
import fantasySheet from './storedSheets/fantasy-d20.json';
import horrorSheet from './storedSheets/horror-d100.json';
import packageSheet from './storedSheets/brine-and-bellows.json';
import fifthMinimal from './storedSheets/minimal/5e.json';
import fantasyMinimal from './storedSheets/minimal/fantasy-d20.json';
import horrorMinimal from './storedSheets/minimal/horror-d100.json';

vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

type Sheet = Record<string, unknown>;
interface EditorProps {
  character: Character;
  onSave: (data: CharacterData) => Promise<void>;
  onCancel: () => void;
  onDirtyChange: (dirty: boolean) => void;
}

/** The parts of a sheet its schema requires, and the lists and groups the editor draws from. */
const REQUIRED = new Set(['characterName', 'name', 'class', 'level', 'race', 'ancestry', 'heritage', 'profession']);
/** The sheet with no number, tick or text of its own beside those. */
const bare = (sheet: Sheet): Sheet =>
  Object.fromEntries(Object.entries(sheet).filter(([key, value]) => REQUIRED.has(key) || (typeof value === 'object' && value !== null)));

const flexible: Sheet = {
  sections: [
    { id: 's1', type: 'stats', title: 'Stats', fields: [{ id: 'f1', name: 'Grit', value: 12 }, { id: 'f2', name: '', value: 0 }] },
    { id: 's2', type: 'list', title: 'Things', items: [{ id: 'i1', text: ' a rope ' }, { id: 'i2', text: '', checked: true }] },
    { id: 's3', type: 'text', title: 'Notes', value: '  spaced  ' },
    { id: 's4', type: 'table', title: 'Table', columns: [{ id: 'c1', name: 'What' }], rows: [{ id: 'r1', cells: {} }] },
  ],
};

const PackageEditor: React.FC<EditorProps> = (props) => <PackageSheetEditor {...props} entry={installedEntry(EXAMPLE_ID)!} readerIsGm />;

const SHEETS: { what: string; Editor: React.FC<EditorProps>; gameSystem: string | null; sheet: Sheet; boxes: number }[] = [
  { what: '5E sheet holding everything', Editor: FifthEditionCharacterEditor, gameSystem: 'FIFTH_EDITION', sheet: fifthSheet, boxes: 100 },
  { what: 'new 5E sheet', Editor: FifthEditionCharacterEditor, gameSystem: 'FIFTH_EDITION', sheet: fifthMinimal, boxes: 60 },
  { what: '5E sheet with values missing', Editor: FifthEditionCharacterEditor, gameSystem: 'FIFTH_EDITION', sheet: bare(fifthMinimal), boxes: 60 },
  { what: 'Fantasy d20 sheet holding everything', Editor: FantasyD20CharacterEditor, gameSystem: 'FANTASY_D20', sheet: fantasySheet, boxes: 100 },
  { what: 'new Fantasy d20 sheet', Editor: FantasyD20CharacterEditor, gameSystem: 'FANTASY_D20', sheet: fantasyMinimal, boxes: 60 },
  { what: 'Fantasy d20 sheet with values missing', Editor: FantasyD20CharacterEditor, gameSystem: 'FANTASY_D20', sheet: bare(fantasyMinimal), boxes: 60 },
  { what: 'Horror d100 sheet holding everything', Editor: HorrorD100CharacterEditor, gameSystem: 'HORROR_D100', sheet: horrorSheet, boxes: 100 },
  { what: 'new Horror d100 sheet', Editor: HorrorD100CharacterEditor, gameSystem: 'HORROR_D100', sheet: horrorMinimal, boxes: 60 },
  { what: 'Flexible sheet', Editor: FlexibleCharacterSheetEdit, gameSystem: null, sheet: flexible, boxes: 10 },
  { what: 'sheet of an installed system', Editor: PackageEditor, gameSystem: EXAMPLE_ID, sheet: packageSheet, boxes: 15 },
  { what: 'sheet of an installed system with a name alone', Editor: PackageEditor, gameSystem: EXAMPLE_ID, sheet: { name: packageSheet.name }, boxes: 5 },
];

/** Passes focus through every field on the page, and answers how many there were. */
function passThroughAll(): number {
  const fields = document.querySelectorAll<HTMLElement>('input:not([type="file"]), textarea, select');
  for (const field of fields) {
    fireEvent.focus(field);
    fireEvent.blur(field);
  }
  return fields.length;
}

beforeEach(() => {
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
});

describe.each(SHEETS)('focus passed through every field of a $what', ({ Editor, gameSystem, sheet, boxes }) => {
  it('leaves the sheet with nothing unsaved', () => {
    const onDirtyChange = vi.fn();
    const character = {
      id: 'char-1', userId: 'user-1', name: 'Maren', gameSystem, campaignId: null, tokenImageUrl: null,
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', data: structuredClone(sheet),
    } as unknown as Character;
    render(<Editor character={character} onSave={vi.fn(async () => {})} onCancel={vi.fn()} onDirtyChange={onDirtyChange} />);

    const tabs = screen.queryAllByRole('tab').map((tab) => tab.textContent);
    let passed = tabs.length === 0 ? passThroughAll() : 0;
    for (const name of tabs) {
      fireEvent.click(screen.getAllByRole('tab').find((tab) => tab.textContent === name)!);
      passed += passThroughAll();
      expect(onDirtyChange, `on ${name}`).not.toHaveBeenCalledWith(true);
    }
    expect(passed).toBeGreaterThan(boxes);
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);

    // A change that was typed still counts.
    const box = document.querySelector<HTMLInputElement>('input[type="text"], textarea')!;
    fireEvent.change(box, { target: { value: 'Typed' } });
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  });
});

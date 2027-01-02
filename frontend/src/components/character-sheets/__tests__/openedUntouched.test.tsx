/**
 * A stored sheet opened and left untouched holds no change to ask about,
 * whatever parts it was stored without.
 *
 * An editor fills in what a sheet lacks and works its numbers out as it opens.
 * One that did part of that a moment later took its own work for a change,
 * and closing the sheet asked whether to drop it. Each editor is opened here
 * with every part of its sheet missing in turn, and empty in turn, both from
 * a sheet that holds everything and from one that holds only what the server
 * requires, and with every part inside a part missing. The full sheets hold
 * every field their schema takes (a backend test checks that they do).
 */
import type { ReactElement } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { Character, CharacterData } from '@/types';
import { FifthEditionCharacterEditor } from '../fifth-edition/FifthEditionCharacterEditor';
import { FantasyD20CharacterEditor } from '../fantasy-d20/FantasyD20CharacterEditor';
import { HorrorD100CharacterEditor } from '../horror-d100/HorrorD100CharacterEditor';
import { FlexibleCharacterSheetEdit } from '../flexible/FlexibleCharacterSheetEdit';
import { PackageSheetEditor } from '../package/PackageSheetEditor';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import fifthSheet from './storedSheets/5e.json';
import fantasySheet from './storedSheets/fantasy-d20.json';
import horrorSheet from './storedSheets/horror-d100.json';
import packageSheet from './storedSheets/brine-and-bellows.json';

vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

type Sheet = Record<string, unknown>;
interface EditorProps {
  character: Character;
  onSave: (data: CharacterData) => Promise<void>;
  onCancel: () => void;
  onDirtyChange: (dirty: boolean) => void;
}

const score = (value: number) => ({ score: value, modifier: 0 });
const scores = { strength: score(8), dexterity: score(16), constitution: score(14), intelligence: score(10), wisdom: score(13), charisma: score(9) };

const EDITORS: { editor: string; full: Sheet; required: Sheet; draw: (props: EditorProps) => ReactElement }[] = [
  {
    editor: '5E',
    full: fifthSheet,
    required: { characterName: 'Aldra', class: 'Fighter', level: 5, race: 'Human', proficiencyBonus: 3, stats: scores },
    draw: (props) => <FifthEditionCharacterEditor {...props} />,
  },
  {
    editor: 'Fantasy d20',
    full: fantasySheet,
    required: { characterName: 'Aldra', class: 'Fighter', level: 5, ancestry: 'Human', heritage: 'Versatile Human', attributes: scores },
    draw: (props) => <FantasyD20CharacterEditor {...props} />,
  },
  {
    editor: 'Horror d100',
    full: horrorSheet,
    required: { characterName: 'Aldra', profession: 'Student', era: 'Modern', characteristics: { STR: 12, CON: 13, SIZ: 11, INT: 15, POW: 14, DEX: 16, CHA: 9 } },
    draw: (props) => <HorrorD100CharacterEditor {...props} />,
  },
  {
    editor: 'installed system',
    full: packageSheet,
    required: { name: packageSheet.name },
    draw: (props) => {
      const entry = installedEntry(EXAMPLE_ID);
      if (entry === undefined) throw new Error('The example package is not held');
      return <PackageSheetEditor {...props} entry={entry} readerIsGm />;
    },
  },
  {
    editor: 'Flexible',
    full: {
      sections: [
        { id: 's1', title: 'Stats', type: 'stats', collapsed: false, fields: [{ id: 'f1', name: 'Might', value: 14, modifier: 2 }] },
        { id: 's2', title: 'Kit', type: 'list', items: [{ id: 'i1', text: 'Rope', checked: true }] },
        { id: 's3', title: 'Story', type: 'text', value: 'Long ago' },
        { id: 's4', title: 'Gear', type: 'table', columns: [{ id: 'c1', name: 'Item', width: '50%' }], rows: [{ id: 'r1', cells: { c1: 'Sword' } }] },
      ],
      kept: 'beside the sections',
    },
    required: {},
    draw: (props) => <FlexibleCharacterSheetEdit {...props} />,
  },
];

/** Whether the editor says a stored sheet has changes once it is open, and once each of its tabs has been. */
function changedOnOpen(draw: (typeof EDITORS)[number]['draw'], data: Sheet, everyTab = false): boolean {
  const onDirtyChange = vi.fn<(dirty: boolean) => void>();
  const character = {
    id: 'char-1', userId: 'user-1', name: 'Aldra', gameSystem: null, campaignId: null, tokenImageUrl: null,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', data: JSON.parse(JSON.stringify(data)),
  } as unknown as Character;
  render(draw({ character, onSave: vi.fn(), onCancel: vi.fn(), onDirtyChange }));
  if (everyTab) for (const tab of document.querySelectorAll('[role="tab"]')) fireEvent.click(tab);
  cleanup();
  return onDirtyChange.mock.calls.some(([dirty]) => dirty);
}

const without = (sheet: Sheet, key: string): Sheet => Object.fromEntries(Object.entries(sheet).filter(([name]) => name !== key));

/** What an emptied box or list leaves: nothing of the same kind. */
const emptied = (value: unknown): unknown =>
  Array.isArray(value) ? [] : typeof value === 'object' && value !== null ? {} : typeof value === 'number' ? 0 : typeof value === 'boolean' ? false : '';

/**
 * `value` once with each part inside it left out, at any depth. Of parts with
 * the same shape side by side, such as the skills or a list's rows, only the
 * first is taken apart, though each is left out whole.
 */
function partsLeftOut(value: unknown, at: string): { at: string; value: unknown }[] {
  if (typeof value !== 'object' || value === null) return [];
  const list = Array.isArray(value);
  const parts = value as Sheet;
  const shapes = new Set<string>();
  return Object.keys(parts).flatMap((key) => {
    const part = parts[key];
    const here = list ? `${at}[${key}]` : `${at}.${key}`;
    const whole = list ? [] : [{ at: here, value: without(parts, key) }];
    const shape = typeof part === 'object' && part !== null ? Object.keys(part).sort().join() : '';
    if (shape === '' || shapes.has(shape)) return whole;
    shapes.add(shape);
    const put = (inner: unknown) => (list ? value.map((entry: unknown, i) => (String(i) === key ? inner : entry)) : { ...parts, [key]: inner });
    return [...whole, ...partsLeftOut(part, here).map((inner) => ({ at: inner.at, value: put(inner.value) }))];
  });
}

describe.each(EDITORS)('the $editor editor, opened and left untouched, has no change to ask about', ({ full, required, draw }) => {
  const hold = () => {
    clearInstalledSystems();
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  };

  it('with every part, or only what the server requires', () => {
    hold();
    expect({ every: changedOnOpen(draw, full, true), required: changedOnOpen(draw, required, true) }).toEqual({ every: false, required: false });
  });

  it.each(Object.keys(full))('with no %s, or an empty one', (key) => {
    hold();
    const optional = !(key in required);
    const asked = {
      'the full sheet without it': optional && changedOnOpen(draw, without(full, key), true),
      'the full sheet with it empty': optional && changedOnOpen(draw, { ...full, [key]: emptied(full[key]) }),
      'only it beside what is required': optional && changedOnOpen(draw, { ...required, [key]: full[key] }),
      'only it, empty, beside what is required': optional && changedOnOpen(draw, { ...required, [key]: emptied(full[key]) }),
      ...Object.fromEntries(partsLeftOut(full[key], key).map((part) => [`without ${part.at}`, changedOnOpen(draw, { ...full, [key]: part.value })])),
    };
    expect(Object.entries(asked).filter(([, changed]) => changed).map(([what]) => what)).toEqual([]);
  });
});

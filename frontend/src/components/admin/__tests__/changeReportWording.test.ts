/**
 * What the update and restore previews say of each change to a part, in
 * words an administrator reads: the part's label and never its id, a type
 * said in ordinary words, what happens to the values characters and
 * creatures hold, and nothing of the package format's own vocabulary.
 */
import { describe, it, expect } from 'vitest';
import { describeChange, describeReport } from '../game-systems/ChangeReport';
import type { PackageChangeReport, StoredShapeChange } from '@/types/adminGameSystems';

const named = (id: string, label: string) => ({ id, label });
const MOVES = 'moves to Values no longer on the sheet';

describe('a change to a part, in words', () => {
  it.each<[string, StoredShapeChange, string[]]>([
    ['a text made a long text', { kind: 'type', from: 'text', to: 'longtext' }, ['Motto becomes a long text; what players wrote stays.']],
    ['a long text made a text', { kind: 'type', from: 'longtext', to: 'text' }, [
      `Motto becomes a one-line text. A value of one line that fits stays; any other keeps its first line, cut to fit, and the whole value ${MOVES}.`,
    ]],
    ['a yes or no box made a number', { kind: 'type', from: 'boolean', to: 'number' }, [`Motto becomes a number; what characters hold there ${MOVES}.`]],
    ['a worked-out value made stored', { kind: 'type', from: 'computed', to: 'number' }, [
      'Motto was worked out and is now a number. Nothing was stored for it, so it starts empty.',
    ]],
    ['a text that becomes the name', { kind: 'nameField' }, [`Motto now holds the character's name; a value that is empty, or too long for a name, ${MOVES}.`]],
    ['a number given a range', { kind: 'bounds', min: 0, max: 20, integer: true }, [
      'Motto now takes whole numbers from 0 to 20; values outside that or with a fraction move to Values no longer on the sheet.',
    ]],
    ['a number with fractions given a lowest value', { kind: 'bounds', min: 1, integer: false }, [
      'Motto now takes numbers of 1 or more; values outside that move to Values no longer on the sheet.',
    ]],
    ['a number that must be whole', { kind: 'bounds', integer: true }, [
      'Motto now takes whole numbers; values with a fraction move to Values no longer on the sheet.',
    ]],
    ['a column with a highest value', { kind: 'bounds', column: named('edge', 'Edge'), max: 5, integer: true }, [
      'The column Edge of Motto now takes whole numbers of 5 or less; values outside that or with a fraction move to Values no longer on the sheet.',
    ]],
    ['one choice taken away', { kind: 'optionsRemoved', options: [named('pilot', 'Pilot')] }, [
      'The choice Pilot is removed from Motto; characters that chose it keep it in Values no longer on the sheet, and the choice starts empty.',
    ]],
    ['two choices taken from a column', { kind: 'optionsRemoved', options: [named('a', 'Worn'), named('b', 'Broken')], column: named('condition', 'Condition') }, [
      'The choices Worn and Broken are removed from the column Condition of Motto; characters that chose one keep it in Values no longer on the sheet, and the choice starts empty.',
    ]],
    ['a resource that gains and loses', { kind: 'resourceParts', gained: ['temporary'], lost: ['maximum'] }, [
      'Motto now also keeps temporary points.',
      'Motto no longer keeps a typed maximum, because the package now gives it; the maximums characters typed move to Values no longer on the sheet.',
    ]],
    ['a resource whose maximum is typed', { kind: 'resourceParts', gained: ['maximum'], lost: ['temporary'] }, [
      'Motto now has a maximum that is typed on the sheet.',
      'Motto no longer has temporary points; the ones characters hold move to Values no longer on the sheet.',
    ]],
    ['a list that loses its ticks', { kind: 'checkableRemoved' }, ['The entries of Motto can no longer be ticked; the ticks characters set move to Values no longer on the sheet.']],
    ['a table whose rows the players now add', { kind: 'tableRows', from: 'fixed', to: 'free' }, [
      `Motto now has rows that the players add, instead of rows the package sets; what characters hold in it ${MOVES}.`,
    ]],
    ['a table whose rows the package now sets', { kind: 'tableRows', from: 'free', to: 'fixed' }, [
      `Motto now has rows the package sets, instead of rows that the players add; what characters hold in it ${MOVES}.`,
    ]],
    ['one column taken away', { kind: 'columnsRemoved', columns: [named('edge', 'Edge')] }, [
      `The column Edge no longer holds values in Motto; what characters hold in it ${MOVES}.`,
    ]],
    ['two columns taken away', { kind: 'columnsRemoved', columns: [named('a', 'Edge'), named('b', 'Weight')] }, [
      `The columns Edge and Weight no longer hold values in Motto; what characters hold in them ${MOVES}.`,
    ]],
    ['a column of another type', { kind: 'columnType', column: named('edge', 'Edge'), from: 'number', to: 'boolean' }, [
      `The column Edge of Motto becomes a yes or no box; what characters hold in it ${MOVES}.`,
    ]],
    ['a row taken away', { kind: 'rowsRemoved', rows: [named('haggle', 'Haggle')] }, [
      `The row Haggle is removed from Motto; what characters hold in it ${MOVES}.`,
    ]],
    ['three rows taken away', { kind: 'rowsRemoved', rows: [named('a', 'Haggle'), named('b', 'Swim'), named('c', 'Rig')] }, [
      `The rows Haggle, Swim and Rig are removed from Motto; what characters hold in them ${MOVES}.`,
    ]],
  ])('%s', (_name, change, lines) => {
    expect(describeChange(change, 'Motto')).toEqual(lines);
  });
});

const report = (patch: Partial<PackageChangeReport>): PackageChangeReport => ({
  added: [], removed: [], changed: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] }, ...patch,
});

describe('a whole report, in words', () => {
  it('names each part by its label, what moves first and what is added last', () => {
    const lines = describeReport(report({
      added: [{ id: 'long_id', type: 'text', label: 'Long id', section: 'Identity' }],
      removed: [
        { id: 'veteran', type: 'boolean', label: 'Sailed through a great storm', section: 'Identity', stored: true },
        { id: 'level', type: 'computed', label: 'How it shows', section: 'Wear', stored: false },
      ],
      changed: [{ id: 'motto', type: 'text', label: 'Motto', section: 'Identity', changes: [{ kind: 'type', from: 'text', to: 'longtext' }] }],
      gmOnlyChanged: [
        { id: 'gm_notes', label: "GM's notes", section: null, gmOnly: false },
        { id: 'debts', label: 'Debts', section: 'Wear', gmOnly: true },
      ],
    })).sheets;
    expect(lines).toEqual([
      `Sailed through a great storm is removed; what characters hold there ${MOVES}.`,
      'How it shows is removed. It was worked out, so nothing is stored for it.',
      'Motto becomes a long text; what players wrote stays.',
      "GM's notes is now shown to players. What the GM wrote there moves to the GM's Values no longer on the sheet; the field starts empty.",
      'Debts is now for the GM alone; players no longer see it.',
      'Long id is added, as a one-line text.',
    ]);
  });

  it('says in which group a part is where two parts named share a label', () => {
    const lines = describeReport(report({
      removed: [
        { id: 'a', type: 'text', label: 'Notes', section: 'Identity', stored: true },
        { id: 'b', type: 'text', label: 'Notes', section: 'Wear', stored: true },
        { id: 'c', type: 'text', label: 'Notes', section: null, stored: true },
      ],
    })).sheets;
    expect(lines.map((line) => line.split(' is removed')[0])).toEqual(['Notes (in Identity)', 'Notes (in Wear)', 'Notes']);
  });

  it('says the same of creatures, with their notes where the values go', () => {
    const { sheets, creatures } = describeReport(report({
      creatures: {
        added: [],
        removed: [{ id: 'knacks', type: 'table', label: 'Knacks', section: null, stored: true }],
        changed: [{ id: 'grit', type: 'number', label: 'Grit', section: 'Makings', changes: [{ kind: 'bounds', min: 1, max: 50, integer: true }] }],
      },
    }));
    expect(sheets).toEqual([]);
    expect(creatures).toEqual([
      'Knacks is removed; what creatures hold there is written into their notes.',
      'Grit now takes whole numbers from 1 to 50; values outside that or with a fraction are written into their notes.',
    ]);
  });

  it('puts no id or type name of the package format into any line', () => {
    const everything = describeReport(report({
      added: [{ id: 'xq_added', type: 'longtext', label: 'Added part', section: null }],
      removed: [{ id: 'xq_removed', type: 'select', label: 'Removed part', section: null, stored: true }],
      changed: [{
        id: 'xq_changed', type: 'table', label: 'Changed table', section: null,
        changes: [
          { kind: 'type', from: 'longtext', to: 'select' },
          { kind: 'optionsRemoved', options: [named('xq_option', 'Option label')], column: named('xq_column', 'Column label') },
          { kind: 'columnType', column: named('xq_column', 'Column label'), from: 'boolean', to: 'select' },
          { kind: 'rowsRemoved', rows: [named('xq_row', 'Row label')] },
        ],
      }],
    })).sheets.join('\n');
    expect(everything).not.toMatch(/xq_|\blongtext\b|\bboolean\b|\bselect\b|\bresource\b|\bcomputed\b/);
  });
});

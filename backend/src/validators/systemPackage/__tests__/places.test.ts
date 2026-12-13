/**
 * A refused file's issues carry, beside the path a script reads, the place
 * a person reads: each section and part named by its title and id.
 */

import { bytesOf, exampleCopy, push, put } from '../__fixtures__/refused/cases';
import { readSystemPackage } from '../read';
import { placedIssues } from '../places';

const placed = (bytes: Buffer) => {
  const read = readSystemPackage(bytes);
  if (read.ok) throw new Error('the file was accepted');
  return placedIssues(read.issues, bytes);
};

describe('the place of an issue', () => {
  it('names each section and part by its title and id, and keeps the path', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.1.fields.0.default', 45.5);
    put(pkg, 'sheet.sections.4.columns.1.max', 98.5);
    put(pkg, 'sheet.sections.0.fields.1.options.2.label', '');
    put(pkg, 'creatures.sections.1.columns.1.min', 0.5);
    expect(placed(bytesOf(pkg))).toEqual([
      { path: 'sheet.sections.0.fields.1.options.2.label', place: 'Identity (identity) \u203a Calling (calling) \u203a pilot \u203a label', reason: 'This cannot be empty.' },
    ]);
    put(pkg, 'sheet.sections.0.fields.1.options.2.label', 'Pilot');
    expect(placed(bytesOf(pkg))).toEqual([
      { path: 'sheet.sections.1.fields.0.default', place: 'Makings (makings) \u203a Grit (grit) \u203a default', reason: 'This must be a whole number, since integer is not false.' },
      { path: 'sheet.sections.4.columns.1.max', place: 'Trades (trades) \u203a Value (value) \u203a max', reason: 'This must be a whole number, since integer is not false.' },
      { path: 'creatures.sections.1.columns.1.min', place: 'creatures \u203a Knacks (knacks) \u203a Value (value) \u203a min', reason: 'This must be a whole number, since integer is not false.' },
    ]);
  });

  it('names a worked-out column by its label and id, on the sheet and on a creature', () => {
    const pkg = exampleCopy();
    push(pkg, 'sheet.sections.5.columns', { id: 'reach', label: 'Reach', type: 'computed', formula: 'reach + 1' });
    expect(placed(bytesOf(pkg)).map(({ path, place }) => [path, place])).toEqual([
      ['sheet.sections.5.columns.3.formula', 'Tools (tools) \u203a Reach (reach) \u203a formula'],
    ]);
    const creature = exampleCopy();
    push(creature, 'creatures.sections.1.columns', { id: 'best', label: 'Best', type: 'computed', formula: 'best + 1' });
    expect(placed(bytesOf(creature)).map(({ path, place }) => [path, place])).toEqual([
      ['creatures.sections.1.columns.2.formula', 'creatures \u203a Knacks (knacks) \u203a Best (best) \u203a formula'],
    ]);
  });

  it('names a preset, a condition, a fixed row and a creature list, and counts any other list from 1', () => {
    const pkg = exampleCopy();
    put(pkg, 'presets.1.data.luck', 2.5);
    put(pkg, 'table.conditions.1.abbreviation', '');
    put(pkg, 'sheet.sections.4.fixedRows.1.labels.trade', '');
    put(pkg, 'lookups.strain_table.1.1', 'seven');
    put(pkg, 'creatures.texts.1.title', '');
    expect(placed(bytesOf(pkg)).map(({ path, place }) => [path, place])).toEqual([
      ['sheet.sections.4.fixedRows.1.labels.trade', 'Trades (trades) \u203a rig \u203a labels \u203a trade'],
      ['table.conditions.1.abbreviation', 'table \u203a conditions \u203a Winded \u203a abbreviation'],
      ['lookups.strain_table.1.1', 'lookups \u203a strain_table \u203a entry 2 \u203a entry 2'],
      ['creatures.texts.1.title', 'creatures \u203a texts \u203a actions \u203a title'],
    ]);
    const preset = exampleCopy();
    put(preset, 'presets.1.data.luck', 2.5);
    put(preset, 'sheet.sections.2.fields.2.integer', true);
    expect(placed(bytesOf(preset)).map(({ place }) => place)).toEqual(['presets \u203a Harbour pilot (pilot) \u203a data \u203a luck']);
  });

  it('names a part by its position where its title or id cannot be shown, and goes no further into a key of the file\'s own', () => {
    const pkg = exampleCopy();
    put(pkg, 'sheet.sections.1.title', 'Mak\u202eings');
    put(pkg, 'sheet.sections.1.id', 'Makings!');
    put(pkg, 'lookups', { 'a.b': [[0, 1, 2]], strain_table: [[0, 10, 'x']] });
    const issues = placed(bytesOf(pkg));
    expect(issues.map(({ path, place }) => [path, place])).toEqual([
      ['sheet.sections.1.title', 'sections 2 \u203a title'],
    ]);
    const odd = exampleCopy();
    put(odd, 'lookups', { 'a.b': [[0, 1, 2]], strain_table: [[0, 10, 'x']] });
    expect(placed(bytesOf(odd)).map(({ path, place }) => [path, place])).toEqual([['lookups."a.b"', 'lookups \u203a "a.b"']]);
  });

  it('is empty for the file as a whole, and for a file that is not JSON', () => {
    expect(placed(Buffer.from('{"a": 1,}'))).toEqual([{ path: '', place: '', reason: expect.stringContaining('line 1 at column 9') }]);
    expect(placedIssues([{ path: 'sheet', reason: 'r' }], Buffer.from('not json'))).toEqual([{ path: 'sheet', place: 'sheet', reason: 'r' }]);
  });
});

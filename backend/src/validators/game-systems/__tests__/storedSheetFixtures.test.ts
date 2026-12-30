/**
 * The stored sheets the frontend's editor test saves (storedSheetUntouched in
 * frontend/src/components/character-sheets/__tests__) hold every field their
 * system's schema takes, each piece of typed text different from every other,
 * and the schema takes them as they are.
 *
 * That test compares what each editor saves for these sheets with a committed
 * copy. A field missing here is one it cannot see change, so a field added to
 * a schema fails here until the sheet has it too. The sheet of the example
 * game system package is held to the schema built from the package.
 */

import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { walkSheetSchema } from '../../../__tests__/helpers/sheetSchemaWalk';
import { fifthEditionCharacterDataSchema } from '../fifthEdition.schema';
import { fantasyD20CharacterDataSchema } from '../fantasyD20.schema';
import { HorrorD100SheetSchema } from '../horrorD100Sheet.schema';
import { sheetSchemaOf } from '../../../game-systems/packageSchema';
import { readSystemPackage } from '../../systemPackage';
import { bytesOf, exampleCopy } from '../../systemPackage/__fixtures__/refused/cases';

/** The schema of the example package's sheets, built as an installed package's is. */
function exampleSheetSchema(): z.ZodType {
  const read = readSystemPackage(bytesOf(exampleCopy()));
  if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
  return sheetSchemaOf(read.definition).schema;
}

const dir = path.resolve(__dirname, '../../../../../frontend/src/components/character-sheets/__tests__/storedSheets');

/** Every field an object in `schema` declares, as `a.b[].c`, a union's options taken together. */
function fieldsOf(schema: z.ZodType): string[] {
  const found = new Set<string>();
  walkSheetSchema(schema, '', (node, at) => {
    if (!(node instanceof z.ZodObject)) return;
    const parent = at.replace(/\|\d+/g, '');
    for (const key of Object.keys(node.shape as Record<string, z.ZodType>)) found.add(parent ? `${parent}.${key}` : key);
  });
  return [...found].sort();
}

/** The values a field limited to a list of choices may hold, which repeat by design. */
function choicesOf(schema: z.ZodType): Set<string> {
  const found = new Set<string>();
  walkSheetSchema(schema, '', (node) => {
    if (node instanceof z.ZodEnum) for (const option of node.options as readonly string[]) found.add(option);
  });
  return found;
}

/** Every field `value` holds, written as fieldsOf writes them, and every piece of text in it. */
function contentsOf(value: unknown, at = '', fields = new Set<string>(), texts: string[] = []): { fields: Set<string>; texts: string[] } {
  if (Array.isArray(value)) {
    value.forEach((entry) => contentsOf(entry, `${at}[]`, fields, texts));
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, entry] of Object.entries(value)) {
      const field = at ? `${at}.${key}` : key;
      fields.add(field);
      contentsOf(entry, field, fields, texts);
    }
  } else if (typeof value === 'string') {
    texts.push(value);
  }
  return { fields, texts };
}

describe.each([
  ['5e', fifthEditionCharacterDataSchema],
  ['fantasy-d20', fantasyD20CharacterDataSchema],
  ['horror-d100', HorrorD100SheetSchema],
  ['brine-and-bellows', exampleSheetSchema()],
] as const)('the stored %s sheet', (file, schema) => {
  const sheet: unknown = JSON.parse(fs.readFileSync(path.join(dir, `${file}.json`), 'utf8'));
  const { fields, texts } = contentsOf(sheet);

  it('holds every field the schema takes', () => {
    expect(fieldsOf(schema).filter((field) => !fields.has(field))).toEqual([]);
  });

  it('gives every piece of typed text a value of its own', () => {
    const typed = texts.filter((text) => !choicesOf(schema).has(text));
    expect(typed.filter((text, i) => typed.indexOf(text) !== i)).toEqual([]);
  });

  it('is a sheet the schema takes', () => {
    const result = schema.safeParse(sheet);
    expect(result.success ? [] : result.error.issues).toEqual([]);
  });
});

type Sheet = Record<string, unknown>;
const isSheet = (value: unknown): value is Sheet => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every list whose entries are called by something, and every part that is, with the entry to take the name from. */
function namedParts(value: unknown, at = '', found: Record<string, [entry: Sheet, key: string]> = {}): Record<string, [entry: Sheet, key: string]> {
  for (const entry of Array.isArray(value) ? value : [value]) {
    if (!isSheet(entry)) continue;
    const key = ['name', 'title', 'specialty', 'class'].find((one) => typeof entry[one] === 'string');
    if (key && at && !(at in found)) found[at] = [entry, key];
    for (const [part, inside] of Object.entries(entry)) if (part !== 'converted') namedParts(inside, at ? `${at}.${part}` : part, found);
  }
  return found;
}

// The editor saves an entry of these with no name as it is, and asks for the
// name of any other as the sheet opens (namelessEntries in the same folder).
describe.each([
  ['5e', fifthEditionCharacterDataSchema],
  ['fantasy-d20', fantasyD20CharacterDataSchema],
  ['horror-d100', HorrorD100SheetSchema],
] as const)('the lists of the %s sheet that unnamed.json says may hold an entry with no name', (file, schema) => {
  it('are the ones the schema takes one in', () => {
    const read = (name: string): unknown => JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'));
    const taken = Object.keys(namedParts(read(file))).filter((at) => {
      const sheet = read(file);
      const [entry, key] = namedParts(sheet)[at];
      entry[key] = '';
      return schema.safeParse(sheet).success;
    });
    expect(taken.sort()).toEqual([...(read('unnamed') as Record<string, string[]>)[file]].sort());
  });
});

// The sheets in storedSheets/minimal/ hold only what a 1.6.0 blank starter
// sheet held (the Horror d100 one, whose sheet 1.7.0 rebuilt, only what its
// schema requires), so the editor test sees the defaults it adds to a sheet
// that lacks the rest. Each is still one its schema takes as it is.
describe.each([
  ['5e', fifthEditionCharacterDataSchema],
  ['fantasy-d20', fantasyD20CharacterDataSchema],
  ['horror-d100', HorrorD100SheetSchema],
] as const)('the minimal stored %s sheet', (file, schema) => {
  it('is a sheet the schema takes', () => {
    const sheet: unknown = JSON.parse(fs.readFileSync(path.join(dir, 'minimal', `${file}.json`), 'utf8'));
    const result = schema.safeParse(sheet);
    expect(result.success ? [] : result.error.issues).toEqual([]);
  });
});

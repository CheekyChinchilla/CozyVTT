import fs from 'fs';
import path from 'path';
import { PACKAGE_LONGEST_LIST, PACKAGE_WIDEST_OBJECT, readSystemPackage } from '../read';
import {
  PACKAGE_DICE_CHECKS, PACKAGE_PIECES, PACKAGE_RESERVED_IDS, PACKAGE_RESOURCE_PARTS, PACKAGE_SHAPES, PACKAGE_TINTS, SystemPackageSchema,
} from '../schema';
import { parseDiceExpression } from '../../../utils/dice-parser';
import * as limits from '../../game-systems/sheetLimits';
import { JSON_DEPTH_MAX } from '../../../utils/jsonDepth';
import { TOKEN_LIMITS } from '../../tokenLimits';

const root = path.join(__dirname, '../../../../..');
const guide = fs.readFileSync(path.join(root, 'docs/GAME_SYSTEM_PACKAGES.md'), 'utf8');
const exampleBytes = fs.readFileSync(path.join(__dirname, '../__fixtures__/examplePackage.json'));

/** The text of the section under a heading, up to the next heading of its level or above. */
function section(heading: string): string {
  const start = guide.indexOf(`\n${heading}\n`);
  if (start === -1) throw new Error(`the guide has no "${heading}"`);
  const level = heading.split(' ')[0];
  const rest = guide.slice(start + heading.length + 2);
  const end = rest.search(new RegExp(`\\n#{1,${level.length}} `));
  return end === -1 ? rest : rest.slice(0, end);
}

describe('the package authors\' guide', () => {
  it('prints the example package the tests read, and the reader accepts it', () => {
    const printed = /```json\n([\s\S]*?)\n```/.exec(section('## The whole example'));
    if (!printed) throw new Error('the guide prints no example');
    const fromGuide = readSystemPackage(Buffer.from(printed[1], 'utf8'));
    const fromFixture = readSystemPackage(exampleBytes);
    if (!fromGuide.ok || !fromFixture.ok) throw new Error('the example is refused');
    expect(fromGuide.checksum).toBe(fromFixture.checksum);
  });

  it('opens with a small package the reader accepts', () => {
    const printed = /```json\n([\s\S]*?)\n```/.exec(section('## A first look'));
    if (!printed) throw new Error('the guide prints no first package');
    expect(readSystemPackage(Buffer.from(printed[1], 'utf8'))).toMatchObject({ ok: true });
  });

  it('gives every limit as the code has it', () => {
    const rows = new Map(
      [...section('## Limits').matchAll(/^\| (.+?) \| (.+?) \|$/gm)].map((row) => [row[1], row[2]] as const),
    );
    const n = (value: number) => value.toLocaleString('en-US');
    expect(Object.fromEntries(rows)).toEqual({
      'What': 'The most',
      'The file': `${limits.PACKAGE_MAX_BYTES / (1024 * 1024)} MB`,
      'Objects and lists inside one another': `${JSON_DEPTH_MAX} levels`,
      'Values in the whole file, of every kind': n(limits.PACKAGE_MAX_VALUES),
      'Entries of any one list': n(PACKAGE_LONGEST_LIST),
      'Keys of any one object': n(PACKAGE_WIDEST_OBJECT),
      'A name, title, label, option, author or licence name': `${n(limits.PACKAGE_LABEL_MAX)} characters`,
      'The description of a package or a preset': `${n(limits.PACKAGE_DESCRIPTION_MAX)} characters`,
      'A licence notice': `${n(limits.PACKAGE_NOTICE_MAX)} characters`,
      'Authors': n(limits.PACKAGE_MAX_AUTHORS),
      'Sections': n(limits.PACKAGE_MAX_SECTIONS),
      'Fields, over all groups': n(limits.PACKAGE_MAX_FIELDS),
      'Columns a group is laid out in': n(limits.PACKAGE_GROUP_COLUMNS_MAX),
      'Options of one select': n(limits.PACKAGE_MAX_OPTIONS),
      'Options, over all selects': n(limits.PACKAGE_MAX_OPTIONS_TOTAL),
      'Columns of one table': n(limits.PACKAGE_MAX_COLUMNS),
      'Fixed rows of one table': n(limits.PACKAGE_MAX_FIXED_ROWS),
      'Formulas': n(limits.PACKAGE_MAX_FORMULAS),
      'A number the package writes': `${n(limits.PACKAGE_NUMBER_MAX)} either side of zero`,
      'A roll\'s dice text': `${n(limits.PACKAGE_DICE_MAX)} characters`,
      'Conditions': n(limits.PACKAGE_MAX_CONDITIONS),
      'A condition\'s name': `${n(TOKEN_LIMITS.maxConditionLength)} characters, counting a symbol outside the common ranges, such as an emoji, as two`,
      'A condition\'s abbreviation': `${n(limits.PACKAGE_CONDITION_ABBREVIATION_MAX)} characters`,
      'Lookup tables': n(limits.PACKAGE_MAX_LOOKUPS),
      'Rows of one lookup table': n(limits.PACKAGE_MAX_LOOKUP_ROWS),
      'Presets': n(limits.PACKAGE_MAX_PRESETS),
    });
  });

  it('names every key a package has at the top', () => {
    const named = [...section('## The keys of a package').matchAll(/^\| `(\w+)` \|/gm)].map((row) => row[1]);
    expect(named.sort()).toEqual(Object.keys(SystemPackageSchema.shape).sort());
  });

  it('lists the tints, the dice checks, the ids kept back and the parts of a resource', () => {
    const coded = (values: readonly string[]) => values.map((value) => `\`${value}\``).join(', ');
    expect(guide).toContain(coded(PACKAGE_TINTS));
    expect(section('## Ids')).toContain(coded(PACKAGE_RESERVED_IDS));
    for (const check of PACKAGE_DICE_CHECKS) expect(guide).toContain(`\`${check}\``);
    for (const part of PACKAGE_RESOURCE_PARTS) expect(section('## Rolls')).toContain(`\`${part}\``);
  });
  /** The cells of every table row under a heading, without each table's heading row. */
  const rows = (heading: string): string[][] => {
    const lines = section(heading).split('\n');
    return lines
      .filter((line, index) => /^\| .+ \|$/.test(line) && !(lines[index + 1] ?? '').startsWith('|---'))
      .map((line) => line.slice(2, -2).split(' | '));
  };

  /** The keys a piece of the guide names: each word written as code, but for the two values. */
  const keysNamed = (text: string): string[] =>
    [...new Set([...text.matchAll(/`([A-Za-z]+)`/g)].map((match) => match[1]).filter((word) => word !== 'true' && word !== 'false'))].sort();

  /** The rows whose first cell is one word written as code, by that word. */
  const rowsByName = (heading: string): Map<string, string[]> =>
    new Map(rows(heading).flatMap((cells) => {
      const name = /^`(\w+)`$/.exec(cells[0]);
      return name ? [[name[1], cells] as const] : [];
    }));

  /** What every part has, which the guide says once above each table. */
  const SHARED = ['id', 'label', 'title', 'type', 'gmOnly'];

  /** Each type of a union with the keys that are its own. */
  const ownKeys = (options: readonly { shape: Record<string, unknown> }[]): Record<string, string[]> =>
    Object.fromEntries(options.map((option) => {
      const type = (option.shape.type as { value: string }).value;
      return [type, Object.keys(option.shape).filter((key) => !SHARED.includes(key)).sort()];
    }));

  const typesWith = (options: readonly { shape: Record<string, unknown> }[], key: string): string[] =>
    options.filter((option) => key in option.shape).map((option) => (option.shape.type as { value: string }).value).sort();

  it('lists the section types, each with the keys the schema gives it', () => {
    const named = rowsByName('## Sections');
    const expected = ownKeys(PACKAGE_PIECES.section.options);
    // A table's keys have a section of their own.
    const table = [...rowsByName('## Tables').keys()].filter((key) => expected.table.includes(key)).sort();
    expect(Object.fromEntries([...named].map(([type, cells]) => [type, type === 'table' ? table : keysNamed(cells[2] ?? '')]))).toEqual(expected);
  });

  it('says which sections may be for the GM alone', () => {
    const sentence = /^A (.+) section may also have `"gmOnly": true`/m.exec(section('## Sections'));
    if (!sentence) throw new Error('the guide no longer says which sections may be for the GM alone');
    expect(keysNamed(sentence[1])).toEqual(typesWith(PACKAGE_PIECES.section.options, 'gmOnly'));
  });

  it('lists the field types, each with the keys the schema gives it, and every field may be for the GM alone', () => {
    const named = rowsByName('## Fields');
    expect(Object.fromEntries([...named].map(([type, cells]) => [type, keysNamed(cells[2] ?? '')]))).toEqual(ownKeys(PACKAGE_PIECES.field.options));
    expect(section('## Fields')).toContain('Every field may also have `"gmOnly": true`');
    expect(typesWith(PACKAGE_PIECES.field.options, 'gmOnly')).toEqual(Object.keys(ownKeys(PACKAGE_PIECES.field.options)).sort());
  });

  it('lists the column types, each with the keys the schema gives it, and no column is for the GM alone', () => {
    const expected = ownKeys(PACKAGE_PIECES.column.options);
    const named = [...rowsByName('## Tables')].filter(([name]) => name in expected);
    expect(Object.fromEntries(named.map(([type, cells]) => [type, keysNamed(cells[2] ?? '')]))).toEqual(expected);
    expect(typesWith(PACKAGE_PIECES.column.options, 'gmOnly')).toEqual([]);
  });

  it('names the keys of a fixed row and of an option', () => {
    expect(Object.keys(PACKAGE_PIECES.fixedRow.shape).sort()).toEqual(['id', 'labels']);
    expect(section('## Tables')).toContain('Each fixed row is an object with an `id` and `labels`');
    expect(Object.keys(PACKAGE_SHAPES.option.shape).sort()).toEqual(['id', 'label']);
    expect(section('## Fields')).toContain('`{ "id": "pilot", "label": "Pilot" }`');
  });

  it('names the keys inside licence, dice and sheet', () => {
    const top = rowsByName('## The keys of a package');
    const shape = SystemPackageSchema.shape;
    expect(keysNamed(top.get('licence')?.[2] ?? '')).toEqual(Object.keys(shape.licence.shape).sort());
    expect(keysNamed(top.get('dice')?.[2] ?? '')).toEqual(Object.keys(shape.dice.shape).sort());
    expect(keysNamed(top.get('sheet')?.[2] ?? '')).toEqual(Object.keys(shape.sheet.shape).sort());
  });

  it('names the keys of table, the kinds of initiative and the keys of a condition', () => {
    const heading = '## What the table needs: `table`';
    const named = rowsByName(heading);
    expect([...named.keys()].sort()).toEqual(Object.keys(SystemPackageSchema.shape.table.unwrap().shape).sort());
    expect(keysNamed(named.get('conditions')?.[1] ?? '')).toEqual(Object.keys(PACKAGE_PIECES.condition.shape).sort());
    const kinds = Object.fromEntries(PACKAGE_SHAPES.initiative.options.map((option) => [option.shape.kind.value, Object.keys(option.shape).sort()]));
    const written = Object.fromEntries([...(named.get('initiative')?.[1] ?? '').matchAll(/`(\{ "kind": .+?\})`/g)].map((match) => {
      const example = JSON.parse(match[1]) as { kind: string };
      return [example.kind, Object.keys(example).sort()];
    }));
    expect(written).toEqual(kinds);
  });

  it('names the keys of a preset and of a roll', () => {
    expect([...rowsByName('## Presets').keys()].sort()).toEqual(Object.keys(PACKAGE_PIECES.preset.shape).sort());
    expect([...rowsByName('## Rolls').keys()].filter((name) => !(PACKAGE_DICE_CHECKS as readonly string[]).includes(name)).sort())
      .toEqual(Object.keys(PACKAGE_SHAPES.roll.shape).sort());
  });

  it('gives the dice roller\'s own limits', () => {
    // The roller keeps these to itself, so they are stated here once: this
    // fails when the roller's change, and the sentence in the guide with it.
    expect(parseDiceExpression('100d6')).toBe(true);
    expect(() => parseDiceExpression('101d6')).toThrow();
    expect(parseDiceExpression('1d1000')).toBe(true);
    expect(() => parseDiceExpression('1d1001')).toThrow();
    expect(parseDiceExpression('1d20 + 9999')).toBe(true);
    expect(() => parseDiceExpression('1d20 + 10000')).toThrow();
    expect(section('## Rolls')).toContain('The roller takes at most 100 dice in one roll, dice of at most 1,000 sides and plain numbers of at most 9,999.');
  });
});

import fs from 'fs';
import path from 'path';
import { PACKAGE_LONGEST_LIST, PACKAGE_WIDEST_OBJECT, readSystemPackage } from '../read';
import { PACKAGE_DICE_CHECKS, PACKAGE_RESERVED_IDS, PACKAGE_RESOURCE_PARTS, PACKAGE_TINTS, SystemPackageSchema } from '../schema';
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
});

import { isDeepStrictEqual } from 'util';
import { REFUSED, bytesOf, exampleCopy, put } from '../__fixtures__/refused/cases';
import { PACKAGE_ISSUES_LISTED, readSystemPackage } from '../read';
import { checkPresets } from '../presets';
import { packageParts } from '../parts';
import { sheetSchemaOf } from '../../../game-systems/packageSchema';
import { PACKAGE_MAX_BYTES } from '../../game-systems/sheetLimits';
import type { JsonValue } from '../canonical';
import type { SystemPackage } from '../schema';
import { timeBudget } from '../../../__tests__/helpers/timeBudget';

/** The example with `change` made to it, as its bytes. */
function changed(change: (pkg: { [key: string]: JsonValue }) => void): Buffer {
  const pkg = exampleCopy();
  change(pkg);
  return bytesOf(pkg);
}

/** A starting sheet with every part of the example filled in but the one for the GM only. */
const full: JsonValue = {
  themeColor: '#336699',
  name: 'Maren Tolk',
  calling: 'pilot',
  motto: 'Read the water first.',
  veteran: true,
  grit: 40,
  knack: 65,
  nerve: 55.5,
  strain: { current: 5 },
  luck: 12,
  debts: 'Owes the chandler for a coil of rope.',
  stamina: { current: 6 },
  trades: { caulk: { value: 30, practised: true }, rig: { value: 55 }, haggle: {}, forecast: { practised: false } },
  tools: [{ id: 'row-a', tool: 'Sounding line', condition: 'sound', edge: 2 }, { id: 'row-b' }],
  cargo: [{ id: 'item-a', text: 'Tar', checked: true }, { id: 'item-b', text: 'Oakum' }],
  story: 'Came down the coast in the autumn.',
};

describe('the starting sheets of a package', () => {
  it('may fill in every part of the sheet that is not for the GM only', () => {
    const result = readSystemPackage(changed((pkg) => put(pkg, 'presets.1.data', full)));
    expect(result.ok ? [] : result.issues).toEqual([]);
  });

  it('are stored unchanged by the sheet\'s schema once the reader has accepted them', () => {
    const result = readSystemPackage(changed((pkg) => put(pkg, 'presets.1.data', full)));
    if (!result.ok) throw new Error('refused');
    const { schema } = sheetSchemaOf(result.definition);
    for (const preset of result.definition.presets ?? []) expect(schema.parse(preset.data)).toEqual(preset.data);
  });

  it('are refused exactly when the sheet\'s schema would refuse them or keep less than they hold', () => {
    // Every case refused for its presets alone, and the example itself.
    const cases = REFUSED.filter((refused) => /^(a preset |the first preset )/.test(refused.name) && refused.issues.every((issue) => issue.path.includes('.data.')));
    let reached = 0;
    for (const refused of [...cases, { name: 'the example', bytes: bytesOf(exampleCopy()), issues: [] }]) {
      const pkg = JSON.parse(refused.bytes.toString('utf8')) as unknown;
      const presets = (pkg as { presets: { data: unknown }[] }).presets;
      reached += 1;
      const { schema } = sheetSchemaOf(pkg as SystemPackage);
      const keepsAll = presets.every((preset) => {
        const parsed = schema.safeParse(preset.data);
        // A player's name is kept by the schema, and is the one thing a preset may not hold that a sheet does.
        const keys = Object.keys(preset.data as object);
        // Nor may one set a part for the GM only, which the sheet's schema keeps.
        const setsGmOnly = packageParts(pkg as SystemPackage).some(({ part }) => part.gmOnly === true && keys.includes(part.id));
        return parsed.success && isDeepStrictEqual(parsed.data, preset.data) && !keys.includes('playerName') && !setsGmOnly;
      });
      expect([refused.name, keepsAll]).toEqual([refused.name, refused.issues.length === 0]);
      expect([refused.name, checkPresets(pkg as SystemPackage).length === 0]).toEqual([refused.name, keepsAll]);
    }
    expect(reached).toBeGreaterThan(20);
  });

  it('are given up on at the most issues a refusal lists, quickly', () => {
    const rows = Array.from({ length: 1000 }, (_, index) => ({ id: `r${index}`, tool: 1, condition: 1, edge: 'x' }));
    const bytes = changed((pkg) => {
      put(pkg, 'presets', Array.from({ length: 10 }, (_, index) => ({ name: `preset_${index}`, label: 'Preset', data: { tools: rows } })));
    });
    expect(bytes.length).toBeLessThanOrEqual(PACKAGE_MAX_BYTES);
    readSystemPackage(bytesOf(exampleCopy()));
    const started = Date.now();
    const result = readSystemPackage(bytes);
    expect(Date.now() - started).toBeLessThan(timeBudget(1000));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toHaveLength(PACKAGE_ISSUES_LISTED);
      expect(result.issues.slice(0, 4)).toEqual([
        { path: 'presets.0.data.tools.0.tool', reason: 'This must be text.' },
        { path: 'presets.0.data.tools.0.condition', reason: 'This must be text.' },
        { path: 'presets.0.data.tools.0.edge', reason: 'This must be a number.' },
        { path: 'presets.0.data.tools.1.tool', reason: 'This must be text.' },
      ]);
    }
  });

  it('are not looked at in a package that has none', () => {
    const pkg = exampleCopy();
    delete pkg.presets;
    expect(checkPresets(pkg as unknown as SystemPackage)).toEqual([]);
    expect(readSystemPackage(bytesOf(pkg)).ok).toBe(true);
  });
});

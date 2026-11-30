/**
 * A package creature's values in a campaign archive: held to the limits the
 * creature routes keep, a text or a table too long cut down to them as any
 * other part of a stat block is, never the whole stat block lost for it.
 */

import { ImportReport, prepareCreature, prepareTokenTemplate } from '../campaignImportContent';
import { holdPackages } from '../../game-systems/registry';
import { packageEntry } from '../../game-systems/packageEntry';
import { readSystemPackage } from '../../validators/systemPackage';
import { bytesOf, exampleCopy } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { SHEET_SHORT_TEXT_MAX, PACKAGE_MAX_CREATURE_ROWS } from '../../validators/game-systems/sheetLimits';
import { STAT_BLOCK_LIMITS } from '../../validators/statBlockLimits';
import { MAX_STAT_BLOCK_LENGTH } from '../../validators/statBlock';

const PACKAGE = 'brine-and-bellows';

beforeAll(() => {
  const read = readSystemPackage(bytesOf(exampleCopy()));
  if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
  const made = packageEntry(read.definition);
  if (!made.ok) throw new Error(`no entry: ${JSON.stringify(made.issues)}`);
  holdPackages([{ entry: made.entry, enabled: true, rowChecksum: null }]);
});
afterAll(() => holdPackages([]));

const context = (report: ImportReport) => ({ campaignSystem: PACKAGE, remapAsset: () => null, isTokenPicture: () => false, report });

/** A package creature's stat block, its values over their limits. */
const statBlock = () => ({
  gameSystem: PACKAGE,
  ac: 0,
  speed: '',
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  values: {
    grit: 60,
    knacks: Array.from({ length: PACKAGE_MAX_CREATURE_ROWS + 1 }, (_, index) => ({ id: `row-${index}`, knack_name: index === 0 ? 'x'.repeat(SHEET_SHORT_TEXT_MAX + 5) : 'Climb' })),
  },
});

describe('a package creature\'s values in an archive', () => {
  it('are cut down to the limits, and the creature imported with them and a line in the report', () => {
    const report = new ImportReport();
    const row = prepareCreature({ name: 'Harbour eel', statBlock: statBlock() }, context(report));
    expect(report.result().skipped).toEqual([]);
    expect(row).not.toBeNull();
    const values = (row?.statBlock as { values: { grit: number; knacks: { knack_name: string }[] } }).values;
    expect(values.grit).toBe(60);
    expect(values.knacks).toHaveLength(PACKAGE_MAX_CREATURE_ROWS);
    expect(values.knacks[0].knack_name).toHaveLength(SHEET_SHORT_TEXT_MAX);
    expect(report.result()).toEqual({
      warnings: ['Creature "Harbour eel": shortened text or lists in its stat block to what the creature editor keeps.'],
      skipped: [],
    });
  });

  it('keep a token template\'s stat block, cut down the same way', () => {
    const report = new ImportReport();
    const row = prepareTokenTemplate({ name: 'Harbour eel', type: 'npc', statBlock: statBlock() }, context(report));
    const values = (row?.statBlock as { values: { knacks: unknown[] } } | null)?.values;
    expect(values?.knacks).toHaveLength(PACKAGE_MAX_CREATURE_ROWS);
  });

  it('are written into a creature\'s notes, which is imported naming no game system, when they name a package the server does not hold', () => {
    const report = new ImportReport();
    const row = prepareCreature({ name: 'Harbour eel', statBlock: { ...statBlock(), gameSystem: 'not-installed' } }, context(report));
    expect(report.result().skipped).toEqual([]);
    expect(row?.statBlock).not.toHaveProperty('values');
    expect(row?.statBlock).not.toHaveProperty('gameSystem');
    expect((row?.statBlock as { notes: string }).notes).toMatch(/^grit: 60\nknacks: knack_name x/);
  });

  it('keep what the notes cannot hold in further traits, when they name a package the server does not hold', () => {
    const report = new ImportReport();
    const values: Record<string, string> = {};
    for (let index = 0; index < 40; index++) values[`trait_${index}`] = `T${7_400_000 + index} `.padEnd(900, 'w');
    const row = prepareCreature({ name: 'Harbour eel', statBlock: { ...statBlock(), gameSystem: 'not-installed', values } }, context(report));
    const kept = row?.statBlock as { notes: string; traits: { name: string; description: string }[] };
    expect(kept.notes.length).toBeLessThanOrEqual(STAT_BLOCK_LIMITS.maxNotesLength);
    expect(kept.traits.map((trait) => trait.name)).toEqual(kept.traits.map((_, index) => `Values (part ${index + 2})`));
    const written = JSON.stringify(kept);
    expect(Array.from({ length: 40 }, (_, index) => `T${7_400_000 + index}`).filter((marker) => !written.includes(marker))).toEqual([]);
    expect(written.length).toBeLessThanOrEqual(MAX_STAT_BLOCK_LENGTH);
    expect(report.result().warnings.join('\n')).toContain('its values were written into its notes and traits');
  });
});

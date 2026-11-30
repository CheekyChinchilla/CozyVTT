/**
 * A package creature's values in a campaign archive: held to the limits the
 * creature routes keep, a text or a table too long cut down to them as any
 * other part of a stat block is, never the whole stat block lost for it.
 */

import { ImportReport, prepareCreature, prepareMap, prepareTokenTemplate } from '../campaignImportContent';
import { holdPackages } from '../../game-systems/registry';
import { packageEntry } from '../../game-systems/packageEntry';
import { readSystemPackage } from '../../validators/systemPackage';
import { bytesOf, exampleCopy } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { SHEET_SHORT_TEXT_MAX, PACKAGE_MAX_CREATURE_ROWS } from '../../validators/game-systems/sheetLimits';
import { STAT_BLOCK_LIMITS } from '../../validators/statBlockLimits';
import { MAX_STAT_BLOCK_LENGTH } from '../../validators/statBlock';
import { valuesMovedLine } from '../../game-systems/creatureValues';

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

  it('keep every cell of a table that fits, and write only a cell the version installed here refuses into the notes', () => {
    const report = new ImportReport();
    const knacks = [{ id: 'row-a', knack_name: 'Climb rigging', value: 70 }, { id: 'row-b', knack_name: 'Swim', value: 5000 }];
    const row = prepareCreature({ name: 'Harbour eel', statBlock: { ...statBlock(), values: { grit: 60, knacks } } }, context(report));
    expect(row?.statBlock).toMatchObject({
      gameSystem: PACKAGE,
      values: { grit: 60, knacks: [knacks[0], { id: 'row-b', knack_name: 'Swim' }] },
      // The archive carries no file of the package: the version they were stored under goes unsaid.
      notes: `${valuesMovedLine(null, '1.0.0', new Date().toISOString())}\nknacks: value 5000`,
    });
    expect(report.result().warnings).toEqual([
      `Creature "Harbour eel": "${PACKAGE}" as it is installed here has no place for some of its values, so those were written into its notes; the rest were kept.`,
    ]);
  });

  it('are written into a creature\'s notes when the version installed here has a place for none of them, never dropped', () => {
    const report = new ImportReport();
    const values = { mast_height: 7, rigging: 'Tarred hemp' };
    const row = prepareCreature({ name: 'Harbour eel', statBlock: { ...statBlock(), values } }, context(report));
    expect(report.result().skipped).toEqual([]);
    expect(row?.statBlock).not.toHaveProperty('values');
    // Still the package's creature, as an update leaves one, so its editor is the package's.
    expect(row?.statBlock).toMatchObject({ gameSystem: PACKAGE, notes: `${valuesMovedLine(null, '1.0.0', new Date().toISOString())}\nmast_height: 7\nrigging: Tarred hemp` });
    expect(report.result().warnings).toEqual([
      `Creature "Harbour eel": "${PACKAGE}" as it is installed here has no place for any of its values, so they were written into its notes; its stat block still names it.`,
    ]);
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

// A token or token template whose stat block keeps no temporary hit points
// (a Horror d100 creature, a package's creature) arrives holding none, so
// it is placed and saved as it is.
describe('temporary hit points in an archive', () => {
  const hp = (temp: number) => ({ current: 11, max: 11, temp });
  const block = (gameSystem: string) => ({ gameSystem, ac: 12, speed: '30 ft.', abilities: { str: 10, dex: 12, con: 10, int: 10, wis: 10, cha: 10 } });
  const imported = (gameSystem: string, campaignSystem = 'FIFTH_EDITION') => {
    const report = new ImportReport();
    const template = prepareTokenTemplate({ name: 'Bog lurker', type: 'npc', hp: hp(4), statBlock: block(gameSystem) }, { campaignSystem, remapAsset: () => null, isTokenPicture: () => false, report });
    const map = prepareMap(
      { name: 'Marsh', width: 10, height: 10, gridSize: 50, feetPerSquare: 5, tokens: [{ id: 't-1', name: 'Bog lurker', imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, type: 'npc', hp: hp(4), statBlock: block(gameSystem) }] },
      { index: 0, importTokens: true, remapAsset: () => null, isMapPicture: () => true, isTokenPicture: () => true, report, campaignSystem },
    );
    return { template: template?.hp, token: (map?.data.tokens as { hp: unknown }[])[0].hp };
  };

  it('are kept at 0 on a token template and a token whose stat block keeps none', () => {
    expect(imported('HORROR_D100')).toEqual({ template: hp(0), token: hp(0) });
    expect(imported(PACKAGE, PACKAGE)).toEqual({ template: hp(0), token: hp(0) });
  });

  it('are kept on one whose stat block keeps them', () => {
    expect(imported('FIFTH_EDITION')).toEqual({ template: hp(4), token: hp(4) });
  });
});

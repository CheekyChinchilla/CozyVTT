/**
 * The entry a creature's stat block is read by on the server
 * (`statBlockEntry`), row by row against the table the page's reading is
 * held to as well (fixtures/statBlockReadings.json, whose frontend copy is
 * frontend/src/test/fixtures/statBlockReadings.json). A stat block is read
 * as a package's creature only when its label names that package; an
 * unlabelled one in a package campaign is a 5E one, as every creature made
 * there before the package had a `creatures` block is.
 */

import { bytesOf, drop, exampleCopy, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { readSystemPackage } from '../../validators/systemPackage';
import { packageEntry } from '../packageEntry';
import { creatureInitiativeIn, creatureTemporaryHitPoints, holdPackage, holdPackages, statBlockEntry } from '../registry';
import table from './fixtures/statBlockReadings.json';

type State = 'creatures' | 'noCreatures' | 'listed' | 'disabled' | 'absent';

/** Holds the table's package as `state` says, as the server holds it: every installed package, enabled or not. */
function hold(state: State): void {
  holdPackages([]);
  if (state === 'absent') return;
  const pkg = exampleCopy();
  put(pkg, 'id', table.package);
  if (state === 'noCreatures') drop(pkg, 'creatures');
  const read = readSystemPackage(bytesOf(pkg));
  if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
  const made = packageEntry(read.definition);
  if (!made.ok) throw new Error(`refused: ${JSON.stringify(made.issues)}`);
  holdPackage(table.package, { entry: made.entry, enabled: state !== 'disabled', rowChecksum: null });
}

afterEach(() => holdPackages([]));

describe('the entry a stat block is read by on the server', () => {
  it.each(table.rows.map((row) => [row.case, row] as const))('%s', (_case, row) => {
    hold(row.state as State);
    const statBlock = {
      ac: 12, speed: '30 ft.', abilities: { str: 10, dex: 14, con: 10, int: 10, wis: 10, cha: 10 },
      ...(row.label !== null ? { gameSystem: row.label } : {}),
      ...(row.values ? { values: { knack: 65 } } : {}),
    };
    const entry = statBlockEntry(row.campaign, statBlock);
    const read = entry.kind === 'package' ? 'package' : entry.kind === 'none' ? 'none' : entry.id;
    expect(read).toBe(row.server);
  });

  it.each(table.rows.map((row) => [row.case, row] as const))('keeps temporary hit points as the table says: %s', (_case, row) => {
    hold(row.state as State);
    const statBlock = {
      ac: 12, speed: '30 ft.', abilities: { str: 10, dex: 14, con: 10, int: 10, wis: 10, cha: 10 },
      ...(row.label !== null ? { gameSystem: row.label } : {}),
      ...(row.values ? { values: { knack: 65 } } : {}),
    };
    expect(creatureTemporaryHitPoints(row.campaign, statBlock)).toBe(row.temporary);
  });

  it.each(table.rows.map((row) => [row.case, row] as const))('settles initiative as the table says: %s', (_case, row) => {
    hold(row.state as State);
    const statBlock = {
      ac: 12, speed: '30 ft.', abilities: { str: 10, dex: 14, con: 10, int: 10, wis: 10, cha: 10 },
      ...(row.label !== null ? { gameSystem: row.label } : {}),
      ...(row.values ? { values: { knack: 65 } } : {}),
    };
    expect(creatureInitiativeIn(row.campaign, statBlock)?.label ?? 'plain d20').toBe(row.initiative);
  });

  it('says why wherever it answers otherwise than the page', () => {
    for (const row of table.rows) {
      const page = row.page.replace(/^(builtIn|fallback):/, '');
      const agree = page === row.server || (page === 'notHeld' && row.server === 'none');
      expect([row.case, agree || 'differs' in row]).toEqual([row.case, true]);
    }
  });
});

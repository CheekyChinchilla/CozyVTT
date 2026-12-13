/**
 * The registry entry built from a game system package: the answers every
 * entry gives, read from the package where a built-in system's are written
 * in code.
 */

import { bytesOf, drop, exampleAsRead, exampleCopy, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { readSystemPackage } from '../../validators/systemPackage';
import type { SystemPackage } from '../../validators/systemPackage';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { PACKAGE_INITIATIVE_MAX, packageEntry } from '../packageEntry';
import { buildCreatureValuesSchema, buildSheetSchema } from '../packageSchema';
import { creatureSheetDefinition } from '../../utils/rules/packageCreatures';
import { NO_SYSTEM, builtInEntries, systemEntry, type PackageSystemEntry, type SystemEntry } from '../registry';
import { parseDiceExpression, rollDice } from '../../utils/dice-parser';
import { extractCharacterHp } from '../../utils/characterHp';
import { timeBudget } from '../../__tests__/helpers/timeBudget';

/** The example with `change` made to it, read as a package file is. */
function packageWith(change: (pkg: { [key: string]: JsonValue }) => void = () => {}): { definition: SystemPackage; checksum: string } {
  const pkg = exampleCopy();
  change(pkg);
  const result = readSystemPackage(bytesOf(pkg));
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.issues)}`);
  return result;
}

function entryOf(change?: (pkg: { [key: string]: JsonValue }) => void): PackageSystemEntry {
  const { definition } = packageWith(change);
  const made = packageEntry(definition);
  if (!made.ok) throw new Error(`refused: ${JSON.stringify(made.issues)}`);
  return made.entry;
}

// A harbour pilot some way into a voyage.
const pilot = {
  name: 'Maren Tolk',
  grit: 40,
  knack: 65,
  nerve: 55,
  strain: { current: 5 },
  stamina: { current: 6 },
};

describe('the registry entry of a package', () => {
  const { definition, checksum } = packageWith();
  const entry = entryOf();

  it('is the third kind of entry, named by the package\'s id', () => {
    expect(entry.kind).toBe('package');
    expect(entry.id).toBe('brine-and-bellows');
    expect(entry.checksum).toBe(checksum);
    expect(entry.definition).toBe(packageEntry(definition).ok ? entry.definition : null);
    expect(entry.definition).toEqual(definition);
    expect(builtInEntries().map((builtIn) => builtIn.kind)).toEqual(['builtIn', 'builtIn', 'builtIn']);
    expect(NO_SYSTEM.kind).toBe('none');
    // An entry is told from the others by its kind.
    const kinds = (entries: SystemEntry[]) => entries.map((each) => (each.kind === 'package' ? each.definition.name : each.kind === 'builtIn' ? each.id : null));
    expect(kinds([entry, NO_SYSTEM, builtInEntries()[0]])).toEqual(['Brine & Bellows', null, 'FIFTH_EDITION']);
  });

  it('is not answered by systemEntry, which knows the built-in systems alone', () => {
    expect(systemEntry('brine-and-bellows')).toBe(NO_SYSTEM);
    expect(systemEntry(entry.id)).toBe(NO_SYSTEM);
  });

  it('copies the name field', () => {
    expect(entry.rules.nameField).toBe('name');
    expect(entryOf((pkg) => {
      put(pkg, 'sheet.nameField', 'motto');
    }).rules.nameField).toBe('motto');
  });

  it('lists the stored parts that are for the GM only, as keys of the sheet', () => {
    expect(entry.rules.gmOnlyFields).toEqual(['gm_notes']);
    const more = entryOf((pkg) => {
      put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
      put(pkg, 'sheet.sections.2.fields.3.gmOnly', true);
      put(pkg, 'sheet.sections.5.gmOnly', true);
      put(pkg, 'sheet.sections.6.gmOnly', true);
      // A computed field for the GM is no key of a stored sheet.
      put(pkg, 'sheet.sections.1.fields.5.gmOnly', true);
      put(pkg, 'sheet.sections.1.fields.9.gmOnly', true);
    });
    expect(more.rules.gmOnlyFields).toEqual(['luck', 'debts', 'tools', 'cargo', 'gm_notes']);
    expect(entryOf((pkg) => {
      (pkg.sheet as { sections: JsonValue[] }).sections.splice(8, 1);
    }).rules.gmOnlyFields).toEqual([]);
  });

  describe('hit points', () => {
    it('are the resource the package names, with temporary ones when it has them', () => {
      expect(entry.rules.hitPoints).toEqual({ field: 'stamina', temporary: false, stopsAtZero: true });
      expect(entryOf((pkg) => put(pkg, 'sheet.sections.3.temporary', true)).rules.hitPoints)
        .toEqual({ field: 'stamina', temporary: true, stopsAtZero: true });
      expect(entryOf((pkg) => { put(pkg, 'table.hitPoints', 'strain'); drop(pkg, 'sheet.sections.2.fields.0.starts'); }).rules.hitPoints).toEqual({ field: 'strain', temporary: false, stopsAtZero: true });
    });

    it('are none when the package names none', () => {
      const none = entryOf((pkg) => {
        delete (pkg.table as { [key: string]: JsonValue }).hitPoints;
      });
      expect(none.rules.hitPoints).toBeNull();
      expect(none.rules.hitPointMaximum(pilot)).toBeNull();
      const bare = entryOf((pkg) => {
        delete pkg.table;
      });
      expect(bare.rules.hitPoints).toBeNull();
      expect(bare.rules.hitPointMaximum(pilot)).toBeNull();
    });

    it('have the maximum the package\'s formula comes to', () => {
      // A tenth of grit 40 and nerve 55, rounded down.
      expect(entry.rules.hitPointMaximum(pilot)).toBe(9);
      expect(entry.rules.hitPointMaximum({ ...pilot, nerve: 70 })).toBe(11);
      expect(entry.rules.hitPointMaximum({})).toBeNull();
      expect(entry.rules.hitPointMaximum(null)).toBeNull();
      // A maximum written on the sheet is not the package's.
      expect(entry.rules.hitPointMaximum({ ...pilot, stamina: { current: 6, maximum: 99 } })).toBe(9);
    });

    it('have the maximum the package fixes', () => {
      const fixed = entryOf((pkg) => { put(pkg, 'table.hitPoints', 'strain'); drop(pkg, 'sheet.sections.2.fields.0.starts'); });
      expect(fixed.rules.hitPointMaximum(pilot)).toBe(10);
      expect(fixed.rules.hitPointMaximum({})).toBe(10);
    });

    it('have the maximum the sheet stores when the package gives none', () => {
      const typed = entryOf((pkg) => {
        put(pkg, 'sheet.sections.3', { id: 'stamina', type: 'resource', title: 'Stamina', temporary: true });
      });
      expect(typed.rules.hitPoints).toEqual({ field: 'stamina', temporary: true, stopsAtZero: true });
      expect(typed.rules.hitPointMaximum({ stamina: { current: 6, maximum: 14, temporary: 2 } })).toBe(14);
      expect(typed.rules.hitPointMaximum({ stamina: { current: 6 } })).toBeNull();
      expect(typed.rules.hitPointMaximum({ stamina: { maximum: '14' } })).toBeNull();
    });

    it('read the same on the roster and the token bar as on the sheet, from every starting sheet and with nothing written', () => {
      const shapes = [
        entry,
        entryOf((pkg) => { put(pkg, 'table.hitPoints', 'strain'); drop(pkg, 'sheet.sections.2.fields.0.starts'); }),
        entryOf((pkg) => put(pkg, 'sheet.sections.3', { id: 'stamina', type: 'resource', title: 'Stamina', temporary: true })),
      ];
      const sheets: Record<string, unknown>[] = [
        {}, { grit: 40, nerve: 55 }, { grit: 40, nerve: 55, stamina: {} }, { stamina: { maximum: 12 } },
        { grit: 40, nerve: 55, stamina: { current: 3 }, strain: { current: 2 } }, pilot,
      ];
      for (const each of shapes) {
        const field = each.rules.hitPoints?.field ?? '';
        for (const data of [...sheets, ...each.templates.all().map((template) => template.data)]) {
          const hp = extractCharacterHp(each.rules, data);
          const onSheet = each.sheet.over(data).value(`${field}.current`);
          expect([data, hp === null ? null : hp.current]).toEqual([data, hp === null ? null : onSheet]);
        }
      }
      // A new harbour pilot has Stamina 9 of 9 everywhere.
      const harbourPilot = entry.templates.get('pilot').data;
      expect(extractCharacterHp(entry.rules, harbourPilot)).toEqual({ current: 9, max: 9, temp: 0 });
      expect(entry.sheet.over(harbourPilot).value('stamina.current')).toBe(9);
    });
  });

  describe('initiative', () => {
    it('by roll: the package\'s dice with each placeholder\'s number in its place', () => {
      // The tens of knack 65.
      expect(entry.rules.characterInitiative(pilot)).toEqual({ kind: 'roll', expression: '1d10 + 6', label: '1d10 + 6' });
      const several = entryOf((pkg) => put(pkg, 'table.initiative.expression', '2d6kh1 + {knack_tens} - {haul} + {strain.current} + {knack_tens}'));
      expect(several.rules.characterInitiative(pilot)).toEqual({ kind: 'roll', expression: '2d6kh1 + 6 - 2 + 5 + 6', label: '2d6kh1 + 6 - 2 + 5 + 6' });
    });

    it('by roll: a placeholder is its number rounded down, as the sheet\'s roll button reads it', () => {
      const halves = entryOf((pkg) => {
        put(pkg, 'sheet.sections.1.fields.4.formula', 'knack / 10');
      });
      // knack 65 is 6.5 tenths.
      expect(halves.rules.characterInitiative(pilot)).toEqual({ kind: 'roll', expression: '1d10 + 6', label: '1d10 + 6' });
      expect(halves.sheet.over(pilot).placeholder('knack_tens')).toBe(6);
      expect(halves.rules.characterInitiative({ knack: 70 })).toEqual({ kind: 'roll', expression: '1d10 + 7', label: '1d10 + 7' });
      const below = entryOf((pkg) => put(pkg, 'sheet.sections.1.fields.4.formula', '(knack - 100) / 10'));
      expect(below.rules.characterInitiative(pilot)).toEqual({ kind: 'roll', expression: '1d10 - 4', label: '1d10 - 4' });
    });

    it('by roll: nothing applies where a placeholder has no number, so a plain d20 is rolled and never a 0 in its place', () => {
      expect(entry.rules.characterInitiative({})).toBeNull();
      expect(entry.rules.characterInitiative({ knack: 'quick' })).toBeNull();
    });

    it('by roll: a number below zero is written as a subtraction, which the dice roller takes', () => {
      const below = entryOf((pkg) => put(pkg, 'sheet.sections.1.fields.4.formula', 'floor(knack / 10) - 9'));
      const resolved = below.rules.characterInitiative(pilot);
      expect(resolved).toEqual({ kind: 'roll', expression: '1d10 - 3', label: '1d10 - 3' });
      if (resolved?.kind !== 'roll') throw new Error('no roll');
      expect(parseDiceExpression(resolved.expression)).toBe(true);
    });

    it('by roll: nothing applies when the numbers make a roll the dice roller refuses', () => {
      const large = entryOf((pkg) => {
        put(pkg, 'sheet.sections.1.fields.1', { id: 'knack', label: 'Knack', type: 'number' });
        put(pkg, 'presets.1.data', {});
      });
      expect(large.rules.characterInitiative({ knack: 99_990 })).toEqual({ kind: 'roll', expression: '1d10 + 9999', label: '1d10 + 9999' });
      // The dice roller takes a plain number of at most 9,999.
      expect(large.rules.characterInitiative({ knack: 100_000 })).toBeNull();
    });

    it('by roll: a number of dice from the sheet, none at 0 or below, and nothing applies past what the dice roller takes', () => {
      const pool = entryOf((pkg) => {
        put(pkg, 'sheet.sections.1.fields.1', { id: 'knack', label: 'Knack', type: 'number' });
        put(pkg, 'presets.1.data', {});
        put(pkg, 'table.initiative.expression', '{knack}d6');
      });
      expect(pool.rules.characterInitiative({ knack: 3 })).toEqual({ kind: 'roll', expression: '3d6', label: '3d6' });
      expect(pool.rules.characterInitiative({ knack: 0 })).toEqual({ kind: 'roll', expression: '0d6', label: '0d6' });
      expect(pool.rules.characterInitiative({ knack: -2 })).toEqual({ kind: 'roll', expression: '0d6', label: '0d6' });
      expect(pool.rules.characterInitiative({ knack: 100 })).toEqual({ kind: 'roll', expression: '100d6', label: '100d6' });
      expect(pool.rules.characterInitiative({ knack: 101 })).toBeNull();
      expect(pool.rules.characterInitiative({})).toBeNull();
    });

    // An initiative that counts successes is rolled like any other, and its
    // count is the initiative; a die size from the sheet is refused at the
    // package's reading, since its placeholder touches the count.
    it('by roll: a count of successes, its number of dice from the sheet, rolled as the count', () => {
      const pool = entryOf((pkg) => {
        put(pkg, 'sheet.sections.1.fields.1', { id: 'knack', label: 'Knack', type: 'number' });
        put(pkg, 'presets.1.data', {});
        put(pkg, 'table.initiative.expression', '{knack}d6>=5 + 1');
      });
      const initiative = pool.rules.characterInitiative({ knack: 4 });
      expect(initiative).toEqual({ kind: 'roll', expression: '4d6>=5 + 1', label: '4d6>=5 + 1' });
      expect(pool.rules.characterInitiative({ knack: 0 })).toEqual({ kind: 'roll', expression: '0d6>=5 + 1', label: '0d6>=5 + 1' });
      expect(pool.rules.characterInitiative({ knack: 101 })).toBeNull();
      const random = jest.spyOn(Math, 'random');
      try {
        for (const face of [6, 2, 5, 1]) random.mockReturnValueOnce((face - 0.5) / 6);
        expect(initiative?.kind === 'roll' ? rollDice(initiative.expression).total : null).toBe(3);
      } finally {
        random.mockRestore();
      }
    });

    it('by roll: a die size from the sheet, and nothing applies where it is below 1 or past the largest die', () => {
      const die = entryOf((pkg) => {
        put(pkg, 'sheet.sections.1.fields.1', { id: 'knack', label: 'Knack', type: 'number' });
        put(pkg, 'presets.1.data', {});
        put(pkg, 'table.initiative.expression', '1d{knack}');
      });
      expect(die.rules.characterInitiative({ knack: 8 })).toEqual({ kind: 'roll', expression: '1d8', label: '1d8' });
      expect(die.rules.characterInitiative({ knack: 0 })).toBeNull();
      expect(die.rules.characterInitiative({ knack: 1001 })).toBeNull();
    });

    it('by field: the number the field holds, with nothing rolled', () => {
      const byComputed = entryOf((pkg) => put(pkg, 'table.initiative', { kind: 'field', field: 'knack_tens' }));
      expect(byComputed.rules.characterInitiative(pilot)).toEqual({ kind: 'fixed', value: 6, label: 'Quickness 6' });
      const byNumber = entryOf((pkg) => put(pkg, 'table.initiative', { kind: 'field', field: 'nerve' }));
      expect(byNumber.rules.characterInitiative(pilot)).toEqual({ kind: 'fixed', value: 55, label: 'Nerve 55' });
    });

    it('by field: a whole number the tracker can hold, never a fraction, never minus zero', () => {
      const byNumber = entryOf((pkg) => {
        put(pkg, 'sheet.sections.1.fields.2', { id: 'nerve', label: 'Nerve', type: 'number' });
        put(pkg, 'sheet.sections.3.max.formula', 'floor(grit / 10)');
        put(pkg, 'presets.1.data', {});
        put(pkg, 'table.initiative', { kind: 'field', field: 'nerve' });
      });
      expect(byNumber.rules.characterInitiative({ nerve: 55.5 })).toBeNull();
      expect(byNumber.rules.characterInitiative({ nerve: -7 })).toEqual({ kind: 'fixed', value: -7, label: 'Nerve -7' });
      const zero = byNumber.rules.characterInitiative(JSON.parse('{"nerve":-0}'));
      expect(zero).toEqual({ kind: 'fixed', value: 0, label: 'Nerve 0' });
      expect(zero?.kind === 'fixed' && Object.is(zero.value, 0)).toBe(true);
      // The largest total the dice roller gives is the largest initiative a roll can put on the tracker.
      const byComputed = entryOf((pkg) => {
        put(pkg, 'sheet.sections.1.fields.1', { id: 'knack', label: 'Knack', type: 'number' });
        put(pkg, 'sheet.sections.1.fields.4.formula', 'knack * 1000');
        put(pkg, 'presets.1.data', {});
        put(pkg, 'table.initiative', { kind: 'field', field: 'knack_tens' });
      });
      expect(byComputed.rules.characterInitiative({ knack: 2_147_483 })).toEqual({ kind: 'fixed', value: 2_147_483_000, label: 'Quickness 2147483000' });
      expect(byComputed.rules.characterInitiative({ knack: 2_147_484 })).toBeNull();
      expect(byComputed.rules.characterInitiative({ knack: -2_147_484 })).toBeNull();
      expect(parseDiceExpression('1d1 * 9999 * 9999 * 21')).toBe(true);
      expect(() => parseDiceExpression('1d1 * 9999 * 9999 * 22')).toThrow();
      expect(PACKAGE_INITIATIVE_MAX).toBe(2_147_483_647);
    });

    it('by field: nothing applies when the field holds no number', () => {
      const byComputed = entryOf((pkg) => put(pkg, 'table.initiative', { kind: 'field', field: 'knack_tens' }));
      expect(byComputed.rules.characterInitiative({})).toBeNull();
      expect(byComputed.rules.characterInitiative({ knack: '65' })).toBeNull();
      expect(byComputed.rules.characterInitiative({ knack: 150 })).toBeNull();
    });

    it('none: nothing applies, as for a package that says nothing of initiative', () => {
      expect(entryOf((pkg) => put(pkg, 'table.initiative', { kind: 'none' })).rules.characterInitiative(pilot)).toBeNull();
      expect(entryOf((pkg) => {
        delete (pkg.table as { [key: string]: JsonValue }).initiative;
      }).rules.characterInitiative(pilot)).toBeNull();
      expect(entryOf((pkg) => {
        delete pkg.table;
      }).rules.characterInitiative(pilot)).toBeNull();
    });

    it('nothing applies with no sheet, as the built-in systems answer', () => {
      for (const odd of [null, undefined, 7, 'sheet', []]) expect(entry.rules.characterInitiative(odd)).toBeNull();
      for (const builtIn of builtInEntries()) expect(builtIn.rules.characterInitiative(null)).toBeNull();
    });

    it('a creature\'s stat block labelled with the package settles it from its values, as creatures.initiative says', () => {
      expect(entry.rules.statBlockInitiative({ gameSystem: entry.id, values: { knack: 65 } }))
        .toEqual({ kind: 'roll', expression: '1d10 + 6', label: '1d10 + 6' });
    });

    it('any other stat block, and one keeping no values, settles nothing', () => {
      expect(entry.rules.statBlockInitiative({ abilities: { dex: 16 } })).toBeNull();
      expect(entry.rules.statBlockInitiative({ values: { knack: 65 } })).toBeNull();
      expect(entry.rules.statBlockInitiative({ gameSystem: 'HORROR_D100', abilities: { dex: 70 } })).toBeNull();
      expect(entry.rules.statBlockInitiative({ gameSystem: entry.id, abilities: { dex: 70 } })).toBeNull();
      expect(entry.rules.statBlockInitiative(null)).toBeNull();
    });
  });

  it('tracks no hit dice, and bounds a stat block on the standard scale', () => {
    expect(entry.rules.hitDice).toBe(false);
    expect(entry.rules.statBlockScale).toBe('standard');
  });

  it('works the checksum out from the package itself, the same as the reader gave', () => {
    expect(entry.checksum).toBe(checksum);
    expect(entryOf((pkg) => put(pkg, 'version', '1.0.1')).checksum).not.toBe(checksum);
  });

  it('holds the schema built for the package, the one its checksum is kept under', () => {
    expect(entry.sheetSchema).toBe(buildSheetSchema(definition));
    expect(entry.sheetSchema.parse({ ...pilot, grit_half: 20, heft: 1 })).toEqual(pilot);
  });

  it('holds the package\'s formulas read, in memory alone', () => {
    expect(entry.sheet.compute(pilot).get('grit_half')).toBe(20);
    expect(JSON.parse(JSON.stringify(entry.definition))).toEqual(exampleAsRead());
  });

  describe('creatures', () => {
    it('are held as the package\'s creatures block describes them: a package of their own, their formulas read and the schema of their values', () => {
      if (entry.creatures === null) throw new Error('the example has creatures');
      expect(entry.creatures.definition).toEqual(creatureSheetDefinition(definition));
      expect(entry.creatures.sheet.compute({ knack: 65 }).get('knack_tens')).toBe(6);
      expect(entry.creatures.valuesSchema).toBe(buildCreatureValuesSchema(definition));
      expect(entry.creatures.valuesSchema.parse({ grit: 60, knack_tens: 6 })).toEqual({ grit: 60 });
    });

    it('are none for a package without the block, whose other answers are unchanged', () => {
      const without = entryOf((pkg) => { delete pkg.creatures; });
      expect(without.creatures).toBeNull();
      expect(without.rules.characterInitiative(pilot)).toEqual(entry.rules.characterInitiative(pilot));
      expect(without.rules.hitPointMaximum(pilot)).toBe(entry.rules.hitPointMaximum(pilot));
      expect(without.rules.statBlockInitiative({ gameSystem: without.id, values: { knack: 65 } })).toBeNull();
      expect(without.templates.all()).toEqual(entry.templates.all());
      expect(without.sheetSchema.parse({ ...pilot, grit_half: 20 })).toEqual(pilot);
    });

    it('are refused, with the reasons and where they are in the block, when their formulas cannot be read', () => {
      const pkg = exampleCopy();
      put(pkg, 'creatures.sections.0.fields.3.formula', 'floor(luck / 10)');
      put(pkg, 'creatures.hitPoints.max.formula', 'grit +');
      expect(packageEntry(pkg as unknown as SystemPackage)).toEqual({
        ok: false,
        issues: [
          { path: 'creatures.sections.0.fields.3.formula', reason: '"luck" names no part of the sheet.' },
          { path: 'creatures.hitPoints.max.formula', reason: 'A number, a name, a function or an opening bracket belongs here, at character 7.' },
        ],
      });
    });
  });

  it('has nothing to convert and no old fields to move, as a built-in system with neither', () => {
    expect(entry.sheetConversion).toBeNull();
    expect(entry.oldFields).toBeNull();
    expect(systemEntry('FIFTH_EDITION').sheetConversion).toBeNull();
  });

  describe('starting sheets', () => {
    // The example's ratings start at 50, and its pools at 0.
    const defaults = { grit: 50, knack: 50, nerve: 50, tinker: 0, hammer: 0, extra_dice: 0 };

    it('are the package\'s presets, each begun from the fields\' defaults', () => {
      expect(entry.templates.all()).toEqual([
        { key: 'blank', name: 'Blank sheet', description: '', gameSystem: 'brine-and-bellows', data: { ...defaults } },
        {
          key: 'pilot', name: 'Harbour pilot', description: 'Quick hands and a steady eye for weather.', gameSystem: 'brine-and-bellows',
          data: { ...defaults, calling: 'pilot', grit: 40, knack: 65, nerve: 55 },
        },
      ]);
    });

    it('are found by the preset\'s name, the blank one when none is given', () => {
      expect(entry.templates.get('pilot')).toBe(entry.templates.all()[1]);
      expect(entry.templates.get('blank')).toBe(entry.templates.all()[0]);
      expect(entry.templates.get()).toBe(entry.templates.all()[0]);
    });

    it('refuse a name the package has no preset of, without repeating it', () => {
      for (const name of ['captain', 'constructor', '__proto__', 'toString', 'Pilot', '']) {
        expect(() => entry.templates.get(name)).toThrow(new Error('This game system has no starting sheet of that name.'));
      }
    });

    it('include a blank sheet of the defaults when the package has no preset named blank', () => {
      const none = entryOf((pkg) => {
        delete pkg.presets;
      });
      expect(none.templates.all()).toEqual([{ key: 'blank', name: 'Blank sheet', description: '', gameSystem: 'brine-and-bellows', data: defaults }]);
      expect(none.templates.get()).toBe(none.templates.all()[0]);
      const other = entryOf((pkg) => put(pkg, 'presets', [{ name: 'pilot', label: 'Harbour pilot', data: { grit: 40 } }]));
      expect(other.templates.all().map((template) => [template.key, template.data])).toEqual([
        ['blank', defaults],
        ['pilot', { ...defaults, grit: 40 }],
      ]);
    });

    it('each pass the package\'s schema unchanged', () => {
      for (const template of entry.templates.all()) expect(entry.sheetSchema.parse(template.data)).toEqual(template.data);
    });

    it('cannot be changed by whoever is handed one', () => {
      const template = entry.templates.get('pilot');
      expect(Object.isFrozen(template)).toBe(true);
      expect(Object.isFrozen(template.data)).toBe(true);
      const nested = entryOf((pkg) => put(pkg, 'presets.1.data', { strain: { current: 2 }, cargo: [{ id: 'a', text: 'Tar' }] })).templates.get('pilot');
      expect(Object.isFrozen(nested.data.strain)).toBe(true);
      expect(Object.isFrozen((nested.data.cargo as unknown[])[0])).toBe(true);
      // A copy is the caller's own.
      expect(structuredClone(nested.data)).toEqual({ ...defaults, strain: { current: 2 }, cargo: [{ id: 'a', text: 'Tar' }] });
    });
  });

  it('is refused for a package the reader would not have accepted: hit points or initiative named from the wrong kind of part', () => {
    const naming = (table: SystemPackage['table']) => packageEntry({ ...definition, table });
    for (const hitPoints of ['grit', 'trades', 'name', 'heft', 'constructor', 'gm_notes']) {
      expect([hitPoints, naming({ hitPoints })]).toEqual([hitPoints, { ok: false, issues: [{ path: 'table.hitPoints', reason: 'This names no resource of the sheet.' }] }]);
    }
    for (const field of ['motto', 'strain', 'trades', 'heft', 'constructor']) {
      expect([field, naming({ initiative: { kind: 'field', field } })]).toEqual([
        field, { ok: false, issues: [{ path: 'table.initiative.field', reason: 'This names no number or computed field of the sheet.' }] },
      ]);
    }
    expect(naming({ hitPoints: 'strain', initiative: { kind: 'field', field: 'grit' } }).ok).toBe(true);
  });

  it('is refused, with the reasons, for a package whose formulas cannot be read', () => {
    const broken = { ...definition, sheet: { ...definition.sheet, sections: [...definition.sheet.sections, { id: 'extra', type: 'resource' as const, title: 'Extra', max: { formula: 'heft +' } }] } };
    expect(packageEntry(broken)).toEqual({
      ok: false,
      issues: [{ path: 'sheet.sections.10.max.formula', reason: 'A number, a name, a function or an opening bracket belongs here, at character 7.' }],
    });
    for (const odd of [null, undefined, {}, [], 7]) {
      expect(packageEntry(odd as unknown as SystemPackage)).toEqual({ ok: false, issues: [{ path: '', reason: 'The package could not be read.' }] });
    }
  });

  it('builds the largest package\'s entry within half a second', () => {
    const large = packageWith((pkg) => {
      const fields = (pkg.sheet as { sections: { fields: JsonValue[] }[] }).sections[1].fields;
      for (let index = 0; index < 982; index++) {
        fields.push({ id: `more_${index}`, label: 'More', type: 'computed', formula: `floor(grit / 2) + ${index > 0 ? `more_${index - 1}` : 'grit'}`, roll: { dice: '1d6', target: 'floor(grit / 2)' } });
      }
    });
    packageEntry(definition);
    const started = Date.now();
    const made = packageEntry(large.definition);
    expect(Date.now() - started).toBeLessThan(timeBudget(500));
    expect(made.ok).toBe(true);
  });
});

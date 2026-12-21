import { describe, it, expect } from 'vitest';
import {
  PACKAGE_RESOURCE_NUMBER, PACKAGE_RESOURCE_PARTS, PACKAGE_SHEET_ISSUES_LISTED, PACKAGE_SHEET_NUMBER_MAX, buildPackageSheet, diceFilled, dicePlaceholderUses,
  dicePlaceholders, diceWithUses, diceWithValues, packageHitPoints, packageNumberBounds, packageNumberFits, packageResourcePartBounds, packageResourceReads,
  packageResourceStores, packageRowRolls, rollFilled,
} from '../rules/packageSheet';
import type { DicePlaceholderUse, PackageSheet, PackageSheetIssue } from '../rules/packageSheet';
import type { PackageColumn, PackageField, PackageSection, PackageTableSection, SystemPackage } from '../rules/packageDefinition';
import { packageInitiative } from '../rules/packageInitiative';
import { FORMULA_LIMITS } from '../formula';
import { rollDice } from '../dice-parser';
import { timeBudget } from '../../__tests__/helpers/timeBudget';

/**
 * A package's formulas, read once into a sheet that works its values out.
 * The formulas and the sheet's values are both a stranger's, so these hold
 * what is refused and why, what each value reads as, and that nothing
 * reaches an object's own members by a name from either.
 *
 * The frontend's copy of this file is the same text under one line importing
 * Vitest (keepInStep.test.ts), so both copies of packageSheet.ts answer to
 * the same tests.
 */

const group = (id: string, fields: PackageField[]): PackageSection => ({ id, type: 'group', title: id, fields });
const number = (id: string, more: Partial<Extract<PackageField, { type: 'number' }>> = {}): PackageField => ({ id, label: id, type: 'number', ...more });
const computed = (id: string, formula: string, more: Partial<Extract<PackageField, { type: 'computed' }>> = {}): PackageField =>
  ({ id, label: id, type: 'computed', formula, ...more });

function pkg(sections: PackageSection[], more: Partial<SystemPackage> = {}): SystemPackage {
  return {
    cozyVttPackage: 1,
    id: 'test-game',
    name: 'Test Game',
    version: '1.0.0',
    licence: { name: 'CC0 1.0' },
    dice: { check: 'd20-high' },
    sheet: { nameField: 'name', sections: [group('identity', [{ id: 'name', label: 'Name', type: 'text' }]), ...sections] },
    ...more,
  };
}

function built(definition: SystemPackage): PackageSheet {
  const result = buildPackageSheet(definition);
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.issues)}`);
  return result.sheet;
}

function issuesOf(definition: SystemPackage): PackageSheetIssue[] {
  const result = buildPackageSheet(definition);
  if (result.ok) throw new Error('accepted');
  return result.issues;
}

/** The issues of a package whose one group holds `fields`, with each path as text. */
const refusals = (fields: PackageField[], more: Partial<SystemPackage> = {}): [string, string][] =>
  issuesOf(pkg([group('stats', fields)], more)).map((issue) => [issue.path.join('.'), issue.reason]);

const FIELD = 'sheet.sections.1.fields';

const OWN_CURRENT = 'A maximum cannot read its own resource\'s current value, which reads as the maximum until one is written';

/** A small game: three numbers, values worked out from them, a resource, two tables and a lookup. */
const game = (): SystemPackage => pkg([
  group('stats', [
    number('grit', { min: 1, max: 99, integer: false, roll: { dice: '1d100', target: 'grit' } }),
    number('knack', { min: 1, max: 99 }),
    { id: 'veteran', label: 'Veteran', type: 'boolean' },
    computed('grit_half', 'floor(grit / 2)', { roll: { dice: '1d100', target: 'if(veteran, grit, grit_half)' } }),
    computed('reach', 'grit_half + knack_tens'),
    computed('knack_tens', 'floor(knack / 10)'),
    computed('rank', 'lookup(ranks, reach)'),
    { id: 'strain', label: 'Strain', type: 'resource', max: 10 },
    { id: 'luck', label: 'Luck', type: 'resource', temporary: true },
    computed('spare', 'strain.maximum - strain.current + stamina.maximum'),
    computed('best_trade', 'max(trades.caulk.value, trades.rig.value)'),
    computed('practised_rig', 'if(trades.rig.practised, 1, 0)'),
  ]),
  { id: 'stamina', type: 'resource', title: 'Stamina', max: { formula: 'floor((grit + knack) / 10)' } },
  {
    id: 'trades', type: 'table', title: 'Trades', rows: 'fixed',
    columns: [
      { id: 'trade', label: 'Trade', type: 'label' },
      { id: 'value', label: 'Value', type: 'number', min: 0, max: 99 },
      { id: 'practised', label: 'Practised', type: 'boolean' },
    ],
    fixedRows: [{ id: 'caulk', labels: { trade: 'Caulk' } }, { id: 'rig', labels: { trade: 'Rig' } }],
    rowRoll: { dice: '1d100', target: 'if(practised, value, floor(value / 2))' },
  },
  {
    id: 'tools', type: 'table', title: 'Tools', rows: 'free',
    columns: [{ id: 'tool', label: 'Tool', type: 'text' }, { id: 'edge', label: 'Edge', type: 'number', min: 0, max: 20, integer: true }],
    rowRoll: { dice: '1d6 + {edge}', target: 'edge + knack_tens' },
  },
], { lookups: { ranks: [[0, 9, 'Green'], [10, 29, 'Able'], [25, 99, 'Old hand'], [100, 200, 3]] } });

const sheet = {
  name: 'Corin',
  grit: 41,
  knack: 65,
  veteran: false,
  strain: { current: 4 },
  luck: { current: 2, maximum: 5, temporary: 1 },
  stamina: { current: 7 },
  trades: { caulk: { value: 30, practised: true }, rig: { value: 55, practised: false } },
  tools: [{ id: 'row-1', tool: 'Adze', edge: 3 }, { id: 'row-2', tool: 'Maul', edge: 7 }],
};

describe('buildPackageSheet', () => {
  it('computes each value after what it reads', () => {
    const made = built(game());
    // reach reads knack_tens, written after it; rank reads reach.
    expect(made.order.indexOf('knack_tens')).toBeLessThan(made.order.indexOf('reach'));
    expect(made.order.indexOf('grit_half')).toBeLessThan(made.order.indexOf('reach'));
    expect(made.order.indexOf('reach')).toBeLessThan(made.order.indexOf('rank'));
    expect(made.order.indexOf('stamina.maximum')).toBeLessThan(made.order.indexOf('spare'));
    expect([...made.order].sort()).toEqual(
      ['best_trade', 'grit_half', 'knack_tens', 'practised_rig', 'rank', 'reach', 'spare', 'stamina.maximum'],
    );
    expect(Object.isFrozen(made.order)).toBe(true);

    // grit 41 halves to 20; knack 65 has 6 tens; 26 is in two rows of the lookup, and the first is read.
    expect(Object.fromEntries(made.compute(sheet))).toEqual({
      grit_half: 20,
      knack_tens: 6,
      reach: 26,
      rank: 'Able',
      'stamina.maximum': 10,
      spare: 16,
      best_trade: 55,
      practised_rig: 0,
    });
  });

  it('gives null for what has no value yet, and for what reads it; a checkbox with nothing stored reads as unticked', () => {
    const made = built(game());
    expect(Object.fromEntries(made.compute({}))).toEqual({
      grit_half: null, knack_tens: null, reach: null, rank: null, 'stamina.maximum': null, spare: null, best_trade: null, practised_rig: 0,
    });
    expect(Object.fromEntries(made.compute({ grit: 41 }))).toMatchObject({ grit_half: 20, reach: null, 'stamina.maximum': null });
  });

  it('a wrong-typed stored value reads as null', () => {
    const made = built(game());
    const values = (data: Record<string, unknown>) => Object.fromEntries(made.compute({ ...sheet, ...data }));
    expect(values({ grit: '41' }).grit_half).toBeNull();
    expect(values({ grit: true }).grit_half).toBeNull();
    expect(values({ grit: null }).grit_half).toBeNull();
    expect(values({ grit: [41] }).grit_half).toBeNull();
    expect(values({ grit: { valueOf: () => 41 } }).grit_half).toBeNull();
    expect(values({ grit: NaN }).grit_half).toBeNull();
    expect(values({ grit: Infinity }).grit_half).toBeNull();
    // A resource's current value that holds no number reads as its maximum: Strain's 10 less 10, plus Stamina's 10.
    expect(values({ strain: 4 }).spare).toBe(10);
    expect(values({ strain: { current: '4' } }).spare).toBe(10);
    expect(values({ strain: [4] }).spare).toBe(10);
    expect(values({ trades: [] }).best_trade).toBeNull();
    expect(values({ trades: { caulk: { value: '30' }, rig: { value: 55 } } }).best_trade).toBeNull();
    expect(values({ trades: { caulk: { value: 30 }, rig: { value: 55, practised: 1 } } }).practised_rig).toBeNull();
    // A checkbox that holds a number is no checkbox, and a number that holds one no number.
    expect(made.rollTarget('grit_half', { ...sheet, veteran: 1 })).toBeNull();
  });

  it('a stored number outside its field\'s bounds reads as null', () => {
    const made = built(game());
    const half = (grit: number) => made.compute({ ...sheet, grit }).get('grit_half');
    expect(half(1)).toBe(0);
    expect(half(99)).toBe(49);
    expect(half(0)).toBeNull();
    expect(half(100)).toBeNull();
    // knack takes whole numbers only, as a number does unless it says integer is false.
    expect(made.compute({ ...sheet, knack: 65.5 }).get('knack_tens')).toBeNull();
    // A resource's parts run from 0 up.
    expect(made.compute({ ...sheet, strain: { current: -1 } }).get('spare')).toBeNull();
    expect(made.compute({ ...sheet, strain: { current: PACKAGE_SHEET_NUMBER_MAX + 1 } }).get('spare')).toBeNull();
    // A field with no bounds of its own takes any number the package limit allows.
    const open = built(pkg([group('stats', [number('depth', { integer: false }), computed('twice', 'depth * 2')])]));
    expect(open.compute({ depth: -PACKAGE_SHEET_NUMBER_MAX }).get('twice')).toBe(-2 * PACKAGE_SHEET_NUMBER_MAX);
    expect(open.compute({ depth: PACKAGE_SHEET_NUMBER_MAX + 1 }).get('twice')).toBeNull();
    expect(open.compute({ depth: 2.5 }).get('twice')).toBe(5);
  });

  it('reads the first lookup row that holds the number, and nothing where none does', () => {
    const made = built(pkg([group('stats', [number('n', { integer: false }), computed('found', 'lookup(steps, n)')])], {
      lookups: { steps: [[5, 10, 1], [0, 20, 2], [10, 10, 3], [30, 40, 'far']] },
    }));
    const found = (n: number) => made.compute({ n }).get('found');
    expect(found(5)).toBe(1);
    expect(found(10)).toBe(1);
    expect(found(4)).toBe(2);
    expect(found(20)).toBe(2);
    expect(found(35)).toBe('far');
    expect(found(25)).toBeNull();
    expect(found(-1)).toBeNull();
    expect(found(7.5)).toBe(1);
  });

  it('takes a formula maximum that comes to no number as no maximum', () => {
    const made = built(pkg([
      group('stats', [number('grit'), { id: 'veteran', label: 'Veteran', type: 'boolean' }]),
      { id: 'stamina', type: 'resource', title: 'Stamina', max: { formula: 'if(veteran, grit > 3, 4)' } },
    ]));
    expect(made.compute({ grit: 5, veteran: true }).get('stamina.maximum')).toBeNull();
    expect(made.compute({ grit: 5, veteran: false }).get('stamina.maximum')).toBe(4);
  });

  it('accepts a package with no formula at all', () => {
    const made = built(pkg([]));
    expect(made.order).toEqual([]);
    expect([...made.compute({ name: 'Corin' })]).toEqual([]);
    expect(made.rollTarget('name', {})).toBeNull();
    expect(made.placeholder('name', { name: 'Corin' })).toBeNull();
  });

  describe('refuses, with where and why', () => {
    it.each([
      ['grit +', 'A number, a name, a function or an opening bracket belongs here, at character 7.'],
      ['grit # 2', 'This character is not part of a formula, at character 6.'],
      ['"grit"', 'Text cannot be written in a formula, at character 1.'],
      ['sqrt(grit)', 'This is not a function a formula can call, at character 1.'],
      ['grit.current.value.more', 'A name has at most three parts, joined by dots, at character 19.'],
      ['1 < grit < 3', 'Comparisons do not chain; join two with and, at character 10.'],
      [`grit${' + 1'.repeat(125)}`, `A formula is at most ${FORMULA_LIMITS.length} characters, at character ${FORMULA_LIMITS.length + 1}.`],
      [`grit${'+1'.repeat(50)}`, `A formula is at most ${FORMULA_LIMITS.tokens} numbers, names and signs, at character 104.`],
      [`${'('.repeat(21)}grit${')'.repeat(21)}`, `Brackets, functions and leading signs nest at most ${FORMULA_LIMITS.depth} deep, at character 21.`],
    ])('a formula the grammar refuses: %s', (formula, reason) => {
      expect(refusals([number('grit'), computed('bad', formula)])).toEqual([[`${FIELD}.1.formula`, reason]]);
    });

    it('a formula in each of the places one is written', () => {
      const reason = 'A number, a name, a function or an opening bracket belongs here, at character 2.';
      expect(issuesOf(pkg([
        group('stats', [
          number('grit', { roll: { dice: '1d20', target: '(' } }),
          computed('half', '('),
          { id: 'strain', label: 'Strain', type: 'resource', max: { formula: '(' } },
        ]),
        { id: 'stamina', type: 'resource', title: 'Stamina', max: { formula: '(' } },
        {
          id: 'tools', type: 'table', title: 'Tools', rows: 'free',
          columns: [{ id: 'edge', label: 'Edge', type: 'number' }], rowRoll: { dice: '1d6', target: '(' },
        },
      ])).map((issue) => [issue.path.join('.'), issue.reason])).toEqual([
        [`${FIELD}.0.roll.target`, reason],
        [`${FIELD}.1.formula`, reason],
        [`${FIELD}.2.max.formula`, reason],
        ['sheet.sections.2.max.formula', reason],
        ['sheet.sections.3.rowRoll.target', reason],
      ]);
    });

    it('a reference that names nothing', () => {
      expect(refusals([number('grit'), computed('bad', 'grit + heft + grit.current + heft.rows.value')])).toEqual([
        [`${FIELD}.1.formula`, '"heft" names no part of the sheet.'],
        [`${FIELD}.1.formula`, '"grit.current" names no part of a resource.'],
        [`${FIELD}.1.formula`, '"heft.rows.value" names no number or checkbox cell of a table with fixed rows.'],
      ]);
    });

    it('a reference to a part a formula cannot read', () => {
      const fields: PackageField[] = [
        { id: 'motto', label: 'Motto', type: 'text' },
        { id: 'debts', label: 'Debts', type: 'longtext' },
        { id: 'calling', label: 'Calling', type: 'select', options: [{ id: 'pilot', label: 'Pilot' }] },
        { id: 'strain', label: 'Strain', type: 'resource' },
        computed('bad', 'motto + debts + calling + strain + cargo + stats + tools + ranks'),
      ];
      const issues = issuesOf(pkg([
        group('stats', fields),
        { id: 'cargo', type: 'list', title: 'Cargo' },
        { id: 'tools', type: 'table', title: 'Tools', rows: 'free', columns: [{ id: 'edge', label: 'Edge', type: 'number' }] },
      ], { lookups: { ranks: [[0, 1, 1]] } }));
      const kind = (id: string) => `"${id}" is no number, checkbox or computed field, so a formula cannot read it.`;
      expect(issues.map((issue) => [issue.path.join('.'), issue.reason])).toEqual([
        [`${FIELD}.4.formula`, kind('motto')],
        [`${FIELD}.4.formula`, kind('debts')],
        [`${FIELD}.4.formula`, kind('calling')],
        [`${FIELD}.4.formula`, '"strain" is a resource, which a formula reads by a part, such as strain.current.'],
        [`${FIELD}.4.formula`, kind('cargo')],
        // A group is no part of the sheet, and a lookup is read with lookup().
        [`${FIELD}.4.formula`, '"stats" names no part of the sheet.'],
        [`${FIELD}.4.formula`, kind('tools')],
        [`${FIELD}.4.formula`, '"ranks" names no part of the sheet.'],
      ]);
    });

    it('a part a resource does not have', () => {
      expect(refusals([
        { id: 'strain', label: 'Strain', type: 'resource' },
        { id: 'luck', label: 'Luck', type: 'resource', max: 5, temporary: false },
        computed('bad', 'strain.temporary + luck.temporary + strain.value + strain.constructor'),
        computed('good', 'strain.current + strain.maximum + luck.current + luck.maximum'),
      ])).toEqual([
        [`${FIELD}.2.formula`, '"strain.temporary" names no part of a resource.'],
        [`${FIELD}.2.formula`, '"luck.temporary" names no part of a resource.'],
        [`${FIELD}.2.formula`, '"strain.value" names no part of a resource.'],
        [`${FIELD}.2.formula`, '"strain.constructor" names no part of a resource.'],
      ]);
    });

    it('a cell that is no number or checkbox of a table with fixed rows', () => {
      const cell = (reference: string) => `"${reference}" names no number or checkbox cell of a table with fixed rows.`;
      const issues = issuesOf(pkg([
        group('stats', [computed('bad', 'trades.caulk.trade + trades.caulk.note + trades.swim.value + trades.caulk.heft + tools.caulk.edge + trades.constructor.value')]),
        {
          id: 'trades', type: 'table', title: 'Trades', rows: 'fixed',
          columns: [
            { id: 'trade', label: 'Trade', type: 'label' },
            { id: 'note', label: 'Note', type: 'text' },
            { id: 'value', label: 'Value', type: 'number' },
          ],
          fixedRows: [{ id: 'caulk', labels: { trade: 'Caulk' } }],
        },
        { id: 'tools', type: 'table', title: 'Tools', rows: 'free', columns: [{ id: 'edge', label: 'Edge', type: 'number' }] },
      ]));
      expect(issues.map((issue) => [issue.path.join('.'), issue.reason])).toEqual([
        [`${FIELD}.0.formula`, cell('trades.caulk.trade')],
        [`${FIELD}.0.formula`, cell('trades.caulk.note')],
        [`${FIELD}.0.formula`, cell('trades.swim.value')],
        [`${FIELD}.0.formula`, cell('trades.caulk.heft')],
        [`${FIELD}.0.formula`, cell('tools.caulk.edge')],
        [`${FIELD}.0.formula`, cell('trades.constructor.value')],
      ]);
    });

    it('a name longer than an id, without repeating it', () => {
      const long = 'x'.repeat(41);
      const reason = 'A name in this formula is longer than an id can be, so it names nothing.';
      expect(refusals([computed('a', long), computed('b', `strain.${long}`), computed('c', `lookup(${long}, 1)`)])).toEqual([
        [`${FIELD}.0.formula`, reason],
        [`${FIELD}.1.formula`, reason],
        [`${FIELD}.2.formula`, reason],
      ]);
    });

    it('a lookup the package does not have', () => {
      expect(refusals([number('grit'), computed('bad', 'lookup(ranks, grit) + lookup(grit, 1) + lookup(constructor, 1)')], { lookups: { steps: [[0, 1, 1]] } })).toEqual([
        [`${FIELD}.1.formula`, '"ranks" names no lookup of the package.'],
        [`${FIELD}.1.formula`, '"grit" names no lookup of the package.'],
        [`${FIELD}.1.formula`, '"constructor" names no lookup of the package.'],
      ]);
    });

    it('a formula that reads itself', () => {
      expect(refusals([number('grit'), computed('loop', 'grit + loop')])).toEqual([[`${FIELD}.1.formula`, 'This formula reads its own value.']]);
    });

    it('a maximum that reads itself', () => {
      expect(refusals([{ id: 'strain', label: 'Strain', type: 'resource', max: { formula: 'strain.maximum + 1' } }])).toEqual([
        [`${FIELD}.0.max.formula`, 'This formula reads its own value.'],
      ]);
    });

    it('three formulas that read each other in a circle, a maximum among them', () => {
      expect(refusals([
        computed('a', 'b + 1'),
        computed('b', 'strain.maximum'),
        { id: 'strain', label: 'Strain', type: 'resource', max: { formula: 'a * 2' } },
        computed('outside', 'a'),
      ])).toEqual([[`${FIELD}.0.formula`, 'These formulas read each other in a circle: a, b, strain.maximum.']]);
    });

    it('a circle of many, naming the first six', () => {
      const fields = Array.from({ length: 40 }, (_, index) => computed(`f${index}`, `f${(index + 1) % 40}`));
      expect(refusals(fields)).toEqual([[`${FIELD}.0.formula`, 'These formulas read each other in a circle: f0, f1, f2, f3, f4, f5 and 34 more.']]);
    });

    it.each(['and', 'or', 'not'])('the id %s, wherever a formula looks for a name', (word) => {
      const reason = 'A formula reads and, or and not as words of its own, so no section, field, column, fixed row or lookup can have one as its id.';
      expect(issuesOf(pkg([
        group(word, [number('grit')]),
        group('stats', [number(word)]),
        {
          id: 'trades', type: 'table', title: 'Trades', rows: 'fixed',
          columns: [{ id: 'trade', label: 'Trade', type: 'label' }, { id: word, label: 'Value', type: 'number' }],
          fixedRows: [{ id: word, labels: { trade: 'Caulk' } }],
        },
      ], { lookups: { [word]: [[0, 1, 1]] } })).map((issue) => [issue.path.join('.'), issue.reason])).toEqual([
        ['sheet.sections.1.id', reason],
        ['sheet.sections.2.fields.0.id', reason],
        ['sheet.sections.3.columns.1.id', reason],
        ['sheet.sections.3.fixedRows.0.id', reason],
        [`lookups.${word}`, reason],
      ]);
    });

    it('lets an option, a preset and the package itself be named and, or or not', () => {
      expect(buildPackageSheet(pkg([group('stats', [
        { id: 'calling', label: 'Calling', type: 'select', options: [{ id: 'and', label: 'And' }, { id: 'or', label: 'Or' }, { id: 'not', label: 'Not' }] },
      ])], { id: 'and-or-not', presets: [{ name: 'not', label: 'Not', data: {} }] })).ok).toBe(true);
    });

    describe('a formula that is not for the GM alone reading what is', () => {
      const gm = (reference: string) => `This reads "${reference}", which is for the GM only, from a part that is not.`;

      it('directly: a field, a resource and a cell', () => {
        const issues = issuesOf(pkg([
          group('stats', [
            number('secret', { gmOnly: true }),
            { id: 'doom', label: 'Doom', type: 'resource', max: 10, gmOnly: true },
            computed('a', 'secret + 1'),
            computed('b', 'doom.current + doom.maximum'),
            computed('c', 'ledger.debt.owed'),
            number('grit', { roll: { dice: '1d20', target: 'grit + secret' } }),
            { id: 'strain', label: 'Strain', type: 'resource', max: { formula: 'secret' } },
          ]),
          {
            id: 'ledger', type: 'table', title: 'Ledger', rows: 'fixed', gmOnly: true,
            columns: [{ id: 'entry', label: 'Entry', type: 'label' }, { id: 'owed', label: 'Owed', type: 'number' }],
            fixedRows: [{ id: 'debt', labels: { entry: 'Debt' } }],
            rowRoll: { dice: '1d20', target: 'owed + secret' },
          },
          {
            id: 'tools', type: 'table', title: 'Tools', rows: 'free',
            columns: [{ id: 'edge', label: 'Edge', type: 'number' }],
            rowRoll: { dice: '1d6', target: 'edge + secret' },
          },
        ]));
        expect(issues.map((issue) => [issue.path.join('.'), issue.reason])).toEqual([
          [`${FIELD}.2.formula`, gm('secret')],
          [`${FIELD}.3.formula`, gm('doom.current')],
          [`${FIELD}.3.formula`, gm('doom.maximum')],
          [`${FIELD}.4.formula`, gm('ledger.debt.owed')],
          [`${FIELD}.5.roll.target`, gm('secret')],
          [`${FIELD}.6.max.formula`, gm('secret')],
          ['sheet.sections.3.rowRoll.target', gm('secret')],
        ]);
      });

      it('through a computed field that is for the GM', () => {
        expect(refusals([
          number('secret', { gmOnly: true }),
          computed('hidden', 'secret * 2', { gmOnly: true }),
          computed('shown', 'hidden + 1'),
          computed('also_hidden', 'hidden + secret', { gmOnly: true, roll: { dice: '1d20', target: 'hidden' } }),
        ])).toEqual([[`${FIELD}.2.formula`, gm('hidden')]]);
      });

      it('through a maximum that is for the GM', () => {
        expect(refusals([
          number('secret', { gmOnly: true }),
          { id: 'doom', label: 'Doom', type: 'resource', max: { formula: 'secret' }, gmOnly: true },
          computed('shown', 'doom.maximum'),
        ])).toEqual([[`${FIELD}.2.formula`, gm('doom.maximum')]]);
      });
    });

    describe('a formula that can come to text where a number is needed', () => {
      const lookups = { names: [[0, 9, 'Low'], [10, 99, 'High']] as [number, number, string][], steps: [[0, 9, 1]] as [number, number, number][] };

      it('as a roll\'s target, directly and through a computed field', () => {
        const reason = 'This formula can come to text, and a target is a number.';
        expect(issuesOf(pkg([
          group('stats', [
            number('grit', { roll: { dice: '1d20', target: 'lookup(names, grit)' } }),
            computed('label', 'if(grit > 5, lookup(names, grit), 0)', { roll: { dice: '1d20', target: 'label' } }),
            computed('again', 'label'),
            number('knack', { roll: { dice: '1d20', target: 'if(knack > 1, again, 2)' } }),
            number('nerve', { roll: { dice: '1d20', target: 'lookup(steps, nerve) + again' } }),
          ]),
          {
            id: 'tools', type: 'table', title: 'Tools', rows: 'free',
            columns: [{ id: 'edge', label: 'Edge', type: 'number' }], rowRoll: { dice: '1d6', target: 'if(edge > 1, edge, label)' },
          },
        ], { lookups })).map((issue) => [issue.path.join('.'), issue.reason])).toEqual([
          [`${FIELD}.0.roll.target`, reason],
          [`${FIELD}.1.roll.target`, reason],
          [`${FIELD}.3.roll.target`, reason],
          ['sheet.sections.2.rowRoll.target', reason],
        ]);
      });

      it('as a resource\'s maximum', () => {
        expect(refusals([
          number('grit'),
          computed('label', 'lookup(names, grit)'),
          { id: 'strain', label: 'Strain', type: 'resource', max: { formula: 'if(grit > 5, label, 3)' } },
          { id: 'luck', label: 'Luck', type: 'resource', max: { formula: 'lookup(steps, grit)' } },
        ], { lookups })).toEqual([[`${FIELD}.2.max.formula`, 'This formula can come to text, and a maximum is a number.']]);
      });

      it('and says of each computed field whether it can', () => {
        const made = built(pkg([group('stats', [
          number('grit'),
          computed('label', 'lookup(names, grit)'),
          computed('again', 'if(grit > 1, label, 0)'),
          computed('step', 'lookup(steps, grit)'),
          computed('length', 'label + 1'),
        ])], { lookups }));
        expect(['label', 'again', 'step', 'length', 'grit', 'nothing', 'constructor'].map((key) => made.mayBeText(key)))
          .toEqual([true, true, false, false, false, false, false]);
        expect(Object.fromEntries(made.compute({ grit: 12 }))).toEqual({ label: 'High', again: 'High', step: null, length: null });
      });
    });

    describe('a formula that can only come to true or false where a number is needed', () => {
      it('as a roll\'s target, directly, through a computed field and from a checkbox column', () => {
        const reason = 'This formula can only come to true or false, and a target is a number.';
        expect(issuesOf(pkg([
          group('stats', [
            number('grit', { roll: { dice: '1d20', target: 'grit > 40' } }),
            { id: 'veteran', label: 'Veteran', type: 'boolean' },
            computed('tough', 'grit > 50 and veteran', { roll: { dice: '1d20', target: 'tough' } }),
            number('knack', { roll: { dice: '1d20', target: 'if(knack > 1, tough, not veteran)' } }),
            number('nerve', { roll: { dice: '1d20', target: 'if(nerve > 1, tough, nerve)' } }),
          ]),
          {
            id: 'tools', type: 'table', title: 'Tools', rows: 'free',
            columns: [{ id: 'edge', label: 'Edge', type: 'number' }, { id: 'sharp', label: 'Sharp', type: 'boolean' }],
            rowRoll: { dice: '1d6', target: 'sharp' },
          },
        ])).map((issue) => [issue.path.join('.'), issue.reason])).toEqual([
          [`${FIELD}.0.roll.target`, reason],
          [`${FIELD}.2.roll.target`, reason],
          [`${FIELD}.3.roll.target`, reason],
          ['sheet.sections.2.rowRoll.target', reason],
        ]);
      });

      it('as a resource\'s maximum', () => {
        expect(refusals([
          number('grit'),
          { id: 'strain', label: 'Strain', type: 'resource', max: { formula: 'grit > 3 or grit < 1' } },
          { id: 'luck', label: 'Luck', type: 'resource', max: { formula: 'if(grit > 3, grit, 3)' } },
        ])).toEqual([[`${FIELD}.1.max.formula`, 'This formula can only come to true or false, and a maximum is a number.']]);
      });

      it('in none of these places in a package already installed, where it comes to no number', () => {
        const stored = buildPackageSheet(pkg([group('stats', [
          number('grit', { roll: { dice: '1d20', target: 'grit > 40' } }),
          { id: 'strain', label: 'Strain', type: 'resource', max: { formula: 'grit > 3' } },
        ])]), { stored: true });
        if (!stored.ok) throw new Error(`refused: ${JSON.stringify(stored.issues)}`);
        expect(stored.sheet.rollTarget('grit', { grit: 50 })).toBeNull();
        expect(stored.sheet.maximum('strain', { grit: 50 })).toBeNull();
      });

      it('and says of each computed field whether it can come to a number', () => {
        const made = built(pkg([group('stats', [
          number('grit'),
          { id: 'veteran', label: 'Veteran', type: 'boolean' },
          computed('tough', 'grit > 50'),
          computed('again', 'if(veteran, tough, not tough)'),
          computed('either', 'if(veteran, tough, grit)'),
          computed('plain', 'veteran'),
        ])]));
        expect(['tough', 'again', 'either', 'plain', 'grit', 'veteran', 'nothing', 'constructor'].map((key) => made.mayBeNumber(key)))
          .toEqual([false, false, true, false, true, true, true, true]);
      });
    });

    it('lists no more issues than the most a refusal lists', () => {
      const fields = Array.from({ length: 80 }, (_, index) => computed(`f${index}`, `heft_${index} + (`));
      expect(issuesOf(pkg([group('stats', fields)]))).toHaveLength(PACKAGE_SHEET_ISSUES_LISTED);
      expect(PACKAGE_SHEET_ISSUES_LISTED).toBe(50);
      const few = buildPackageSheet(pkg([group('stats', fields)]), { issues: 3 });
      expect(few.ok ? [] : few.issues).toHaveLength(3);
    });

    it('never accepts a package with a refused formula, whatever limit it is given', () => {
      const bad = pkg([group('stats', [computed('a', 'heft + ('), computed('b', 'heft')])]);
      for (const limit of [0, -1, -50, 0.5, NaN, -Infinity, '3' as unknown as number, null as unknown as number]) {
        const result = buildPackageSheet(bad, { issues: limit });
        expect([limit, result.ok, result.ok ? 0 : result.issues.length]).toEqual([limit, false, 1]);
      }
      const all = buildPackageSheet(bad, { issues: Infinity });
      expect(all.ok ? 0 : all.issues.length).toBe(2);
      expect(buildPackageSheet(bad, { issues: 1.9 })).toMatchObject({ ok: false, issues: [{}] });
    });

    it('never accepts a circle, a GM-only read or text for a number at a limit of one', () => {
      const one = { issues: 0 };
      expect(buildPackageSheet(pkg([group('stats', [computed('a', 'a')])]), one).ok).toBe(false);
      expect(buildPackageSheet(pkg([group('stats', [number('secret', { gmOnly: true }), computed('a', 'secret')])]), one).ok).toBe(false);
      expect(buildPackageSheet(pkg([group('stats', [number('n', { roll: { dice: '1d6', target: 'lookup(t, n)' } })])], { lookups: { t: [[0, 1, 'x']] } }), one).ok).toBe(false);
      expect(buildPackageSheet(pkg([group('and', [number('n')])]), one).ok).toBe(false);
    });

    it('with reasons that are plain, short text, whatever the formula holds', () => {
      const fields = [
        computed('a', `${'z'.repeat(450)}.b + ‮ + <script>`),
        computed('b', `lookup(${'q'.repeat(400)}, 1)`),
        computed('c', 'café'),
      ];
      for (const issue of issuesOf(pkg([group('stats', fields)]))) {
        expect(issue.reason).toMatch(/^[\x20-\x7e]{1,200}$/);
        expect(issue.path.every((step) => typeof step === 'number' || /^[A-Za-z]+$/.test(step))).toBe(true);
      }
    });
  });

  describe('a roll\'s target', () => {
    const made = built(game());

    it('is worked out from the sheet', () => {
      expect(made.rollTarget('grit', sheet)).toBe(41);
      expect(made.rollTarget('grit_half', sheet)).toBe(20);
      expect(made.rollTarget('grit_half', { ...sheet, veteran: true })).toBe(41);
    });

    it('reads the columns of its own row, in a table with fixed rows and in one with free rows', () => {
      expect(made.rollTarget('trades', sheet, 'caulk')).toBe(30);
      expect(made.rollTarget('trades', sheet, 'rig')).toBe(27);
      expect(made.rollTarget('tools', sheet, 'row-1')).toBe(9);
      expect(made.rollTarget('tools', sheet, 'row-2')).toBe(13);
    });

    it('is null for a row the sheet does not have, and for a roll with no row named', () => {
      expect(made.rollTarget('trades', sheet, 'swim')).toBeNull();
      expect(made.rollTarget('trades', sheet, 'constructor')).toBeNull();
      expect(made.rollTarget('trades', sheet, '__proto__')).toBeNull();
      expect(made.rollTarget('trades', sheet)).toBeNull();
      expect(made.rollTarget('tools', sheet, 'row-3')).toBeNull();
      expect(made.rollTarget('tools', sheet, 'length')).toBeNull();
      expect(made.rollTarget('tools', { ...sheet, tools: { 'row-1': { edge: 3 } } }, 'row-1')).toBeNull();
    });

    it('is null for a row the package does not list, though the sheet holds something under its id', () => {
      const stray = { ...sheet, trades: { ...sheet.trades, sail: { value: 44, practised: true }, tostring: { value: 12 } } };
      expect(made.rollTarget('trades', stray, 'caulk')).toBe(30);
      expect(made.rollTarget('trades', stray, 'sail')).toBeNull();
      expect(made.rollTarget('trades', stray, 'tostring')).toBeNull();
      expect(made.placeholder('value', stray, { table: 'trades', row: 'sail' })).toBeNull();
      expect(made.value('value', stray, { table: 'trades', row: 'sail' })).toBeNull();
      expect(made.placeholder('value', stray, { table: 'trades', row: 'caulk' })).toBe(30);
      expect(made.value('trades.sail.value', stray)).toBeNull();
    });

    it('reads a cell outside its column\'s bounds as nothing', () => {
      // A trade's value runs from 0 to 99, and a tool's edge from 0 to 20 in whole numbers.
      const over = { ...sheet, trades: { caulk: { value: 100, practised: true }, rig: { value: -1 } }, tools: [{ id: 'row-1', edge: 21 }, { id: 'row-2', edge: 2.5 }, { id: 'row-3', edge: 20 }] };
      expect(made.rollTarget('trades', over, 'caulk')).toBeNull();
      expect(made.rollTarget('trades', over, 'rig')).toBeNull();
      expect(made.compute(over).get('best_trade')).toBeNull();
      expect(made.value('trades.caulk.value', over)).toBeNull();
      expect(made.placeholder('value', over, { table: 'trades', row: 'caulk' })).toBeNull();
      expect(made.placeholder('edge', over, { table: 'tools', row: 'row-1' })).toBeNull();
      expect(made.placeholder('edge', over, { table: 'tools', row: 'row-2' })).toBeNull();
      expect(made.rollTarget('tools', over, 'row-1')).toBeNull();
      expect(made.placeholder('edge', over, { table: 'tools', row: 'row-3' })).toBe(20);
      expect(made.rollTarget('tools', over, 'row-3')).toBe(26);
      expect(made.value('trades.caulk.value', { trades: { caulk: { value: 99 } } })).toBe(99);
      expect(made.value('trades.caulk.value', { trades: { caulk: { value: 0 } } })).toBe(0);
    });

    it('is null for a part with no target, and for a name that is no part', () => {
      expect(made.rollTarget('knack', sheet)).toBeNull();
      expect(made.rollTarget('rank', sheet)).toBeNull();
      expect(made.rollTarget('nothing', sheet)).toBeNull();
      expect(made.rollTarget('constructor', sheet)).toBeNull();
      expect(made.rollTarget('__proto__', sheet)).toBeNull();
      expect(made.rollTarget('toString', sheet)).toBeNull();
    });

    it('is null where the formula comes to no number', () => {
      expect(made.rollTarget('grit', {})).toBeNull();
      const odd = built(pkg([group('stats', [
        { id: 'veteran', label: 'Veteran', type: 'boolean' },
        number('grit', { roll: { dice: '1d20', target: 'if(veteran, grit > 3, grit)' } }),
        number('n', { roll: { dice: '1d20', target: '1 / n' } }),
      ])]));
      expect(odd.rollTarget('grit', { grit: 5, veteran: false })).toBe(5);
      expect(odd.rollTarget('grit', { grit: 5, veteran: true })).toBeNull();
      expect(odd.rollTarget('n', { n: 0 })).toBeNull();
      expect(odd.rollTarget('n', { n: 4 })).toBe(0.25);
    });
  });

  describe('a placeholder', () => {
    const made = built(game());

    it('is the whole number a field, a computed field or a part of a resource holds', () => {
      expect(made.placeholder('grit', sheet)).toBe(41);
      expect(made.placeholder('knack_tens', sheet)).toBe(6);
      expect(made.placeholder('strain.current', sheet)).toBe(4);
      expect(made.placeholder('strain.maximum', sheet)).toBe(10);
      expect(made.placeholder('stamina.maximum', sheet)).toBe(10);
      expect(made.placeholder('luck.temporary', sheet)).toBe(1);
    });

    it('is a number column of the row being rolled', () => {
      expect(made.placeholder('edge', sheet, { table: 'tools', row: 'row-2' })).toBe(7);
      expect(made.placeholder('value', sheet, { table: 'trades', row: 'rig' })).toBe(55);
      // A row roll still reads the rest of the sheet.
      expect(made.placeholder('knack_tens', sheet, { table: 'tools', row: 'row-2' })).toBe(6);
    });

    it('is a number with a fraction rounded down, as floor does, and null for what is no number', () => {
      expect(made.placeholder('grit', { ...sheet, grit: 41.5 })).toBe(41);
      expect(made.placeholder('rank', sheet)).toBeNull();
      expect(made.placeholder('veteran', sheet)).toBeNull();
      expect(made.placeholder('grit', {})).toBeNull();
      const halves = built(pkg([group('stats', [number('grit', { integer: false }), computed('half', 'grit / 2')])]));
      expect(halves.placeholder('half', { grit: 4 })).toBe(2);
      expect(halves.placeholder('half', { grit: 5 })).toBe(2);
      expect(halves.placeholder('half', { grit: -5 })).toBe(-3);
      expect(Object.is(halves.placeholder('half', { grit: -0.5 }), -1)).toBe(true);
      expect(Object.is(halves.placeholder('half', { grit: 0.5 }), 0)).toBe(true);
    });

    it('is null for what the sheet has no number for', () => {
      for (const reference of [
        'heft', 'name', 'strain', 'strain.value', 'strain.temporary', 'tools', 'trades.caulk.value', 'trades.rig.value', 'trades.caulk', 'edge', 'value', 'tool', '', '.', 'a..b', 'grit.',
        'GRIT', 'grit + 1', 'constructor', '__proto__', 'toString', 'strain.constructor', 'strain.__proto__', 'trades.constructor.value',
        'trades.__proto__.value', 'x'.repeat(5000),
      ]) {
        expect([reference, made.placeholder(reference, sheet)]).toEqual([reference, null]);
      }
      expect(made.placeholder('tool', sheet, { table: 'tools', row: 'row-1' })).toBeNull();
      expect(made.placeholder('edge', sheet, { table: 'tools', row: 'row-9' })).toBeNull();
      expect(made.placeholder('edge', sheet, { table: 'trades', row: 'caulk' })).toBeNull();
      expect(made.placeholder('edge', sheet, { table: 'constructor', row: 'row-1' })).toBeNull();
      expect(made.placeholder('value', sheet, { table: 'trades', row: 'toString' })).toBeNull();
    });
  });

  describe('a value read by its reference', () => {
    const made = built(game());

    it('is whatever a formula naming it would read: a number, true or false, a text, or nothing', () => {
      expect(made.value('grit', sheet)).toBe(41);
      expect(made.value('veteran', sheet)).toBe(false);
      expect(made.value('rank', sheet)).toBe('Able');
      expect(made.value('grit_half', sheet)).toBe(20);
      expect(made.value('strain.current', sheet)).toBe(4);
      expect(made.value('trades.rig.value', sheet)).toBe(55);
      expect(made.value('trades.caulk.practised', sheet)).toBe(true);
      expect(made.value('edge', sheet, { table: 'tools', row: 'row-1' })).toBe(3);
      expect(made.value('grit', { grit: 41.5 })).toBe(41.5);
      expect(made.value('grit', {})).toBeNull();
    });

    it('is nothing for what no formula could name', () => {
      for (const reference of ['name', 'strain', 'tools', 'heft', 'strain.temporary', 'constructor', '__proto__', 'strain.constructor', '', 'x'.repeat(5000)]) {
        expect([reference, made.value(reference, sheet)]).toEqual([reference, null]);
      }
      expect(made.value(7 as unknown as string, sheet)).toBeNull();
    });

    it('is what a placeholder stands for, rounded down, where it is a number', () => {
      for (const data of [sheet, { ...sheet, grit: 41.5 }]) {
        for (const reference of ['grit', 'knack_tens', 'strain.current', 'stamina.maximum', 'rank', 'veteran', 'heft']) {
          const value = made.value(reference, data);
          expect(made.placeholder(reference, data)).toBe(typeof value === 'number' ? Math.floor(value) : null);
        }
      }
    });
  });

  describe('a maximum the player writes', () => {
    const made = built(pkg([group('stats', [
      { id: 'luck', label: 'Luck', type: 'resource' },
      computed('half', 'floor(luck.maximum / 2)'),
      computed('left', 'luck.maximum - luck.current'),
      number('n', { roll: { dice: '1d20 + {luck.maximum}', target: 'luck.maximum' } }),
    ])]));

    it('is read by a formula, a target and a placeholder as the sheet stores it', () => {
      const data = { luck: { current: 3, maximum: 9 } };
      expect(Object.fromEntries(made.compute(data))).toEqual({ half: 4, left: 6 });
      expect(made.rollTarget('n', data)).toBe(9);
      expect(made.placeholder('luck.maximum', data)).toBe(9);
      expect(made.value('luck.maximum', data)).toBe(9);
    });

    it('reads as nothing when it is not written, or is no whole number from 0 up', () => {
      for (const maximum of [undefined, -1, 9.5, '9', null, NaN, PACKAGE_SHEET_NUMBER_MAX + 1]) {
        const data = { luck: { current: 3, maximum } };
        expect([maximum, made.compute(data).get('half'), made.placeholder('luck.maximum', data)]).toEqual([maximum, null, null]);
      }
    });
  });

  describe('the numbers of a resource', () => {
    const made = built(game());

    it('are whole: a stored part with a fraction reads as nothing', () => {
      expect(made.value('strain.current', { strain: { current: 4.5 } })).toBeNull();
      expect(made.value('strain.current', { strain: { current: 4 } })).toBe(4);
      expect(made.value('luck.temporary', { luck: { temporary: 0.5 } })).toBeNull();
      expect(PACKAGE_RESOURCE_NUMBER).toEqual({ min: 0, max: PACKAGE_SHEET_NUMBER_MAX, integer: true });
    });

    it('a maximum a formula gives is rounded down to a whole number', () => {
      // A tenth of grit and knack: 10.6 is 10, 9.9 is 9.
      const tenth = built(pkg([
        group('stats', [number('grit'), computed('spare', 'stamina.maximum + 1')]),
        { id: 'stamina', type: 'resource', title: 'Stamina', max: { formula: 'grit / 10' } },
      ]));
      const maximum = (grit: number) => [tenth.compute({ grit }).get('stamina.maximum'), tenth.maximum('stamina', { grit }), tenth.compute({ grit }).get('spare')];
      expect(maximum(106)).toEqual([10, 10, 11]);
      expect(maximum(99)).toEqual([9, 9, 10]);
      expect(maximum(5)).toEqual([0, 0, 1]);
      expect(maximum(0)).toEqual([0, 0, 1]);
      expect(Object.is(tenth.maximum('stamina', { grit: 0 }), 0)).toBe(true);
    });

    it('a stored zero written with a minus sign reads as plain zero', () => {
      const typed = built(pkg([
        group('stats', [number('grit'), computed('left', 'strain.current + strain.maximum')]),
        { id: 'strain', type: 'resource', title: 'Strain' },
      ]));
      const sheet = { strain: { current: -0, maximum: -0 } };
      expect(Object.is(typed.maximum('strain', sheet), 0)).toBe(true);
      expect(Object.is(typed.value('strain.current', sheet), 0)).toBe(true);
      expect(Object.is(typed.value('strain.maximum', sheet), 0)).toBe(true);
      expect(Object.is(typed.compute(sheet).get('left'), 0)).toBe(true);
    });

    it('a maximum a formula gives below 0, or past the largest number a sheet holds, is no maximum', () => {
      const wide = built(pkg([
        group('stats', [number('grit')]),
        { id: 'stamina', type: 'resource', title: 'Stamina', max: { formula: 'grit * 1000' } },
      ]));
      expect(wide.maximum('stamina', { grit: 999_999 })).toBe(999_999_000);
      expect(wide.maximum('stamina', { grit: 1_000_000 })).toBeNull();
      expect(wide.maximum('stamina', { grit: -0.0001 })).toBeNull();
      expect(wide.maximum('stamina', { grit: -1 })).toBeNull();
      expect(wide.compute({ grit: -1 }).get('stamina.maximum')).toBeNull();
    });
  });

  describe('a resource\'s maximum', () => {
    const made = built(game());

    it('is the package\'s number, what its formula comes to, or the one the sheet stores', () => {
      // Strain's is 10 in the package; Stamina's is a tenth of grit and knack; Luck's is the player's to write.
      expect(made.maximum('strain', sheet)).toBe(10);
      expect(made.maximum('strain', {})).toBe(10);
      expect(made.maximum('stamina', sheet)).toBe(10);
      expect(made.maximum('stamina', { ...sheet, grit: 91 })).toBe(15);
      expect(made.maximum('luck', sheet)).toBe(5);
      expect(made.maximum('luck', { luck: { current: 2, maximum: 7 } })).toBe(7);
    });

    it('is null where there is none', () => {
      expect(made.maximum('stamina', {})).toBeNull();
      expect(made.maximum('luck', {})).toBeNull();
      expect(made.maximum('luck', { luck: { current: 2 } })).toBeNull();
      for (const stored of [-1, 7.5, '5', null, NaN, Infinity, PACKAGE_SHEET_NUMBER_MAX + 1, [5], { maximum: 5 }]) {
        expect([stored, made.maximum('luck', { luck: { maximum: stored } })]).toEqual([stored, null]);
      }
      expect(made.maximum('luck', { luck: Object.create({ maximum: 5 }) as Record<string, unknown> })).toBeNull();
      expect(made.maximum('luck', { luck: [5] })).toBeNull();
    });

    it('is null for what is no resource', () => {
      for (const id of ['grit', 'trades', 'name', 'heft', 'strain.maximum', 'constructor', '__proto__', 'toString', '']) {
        expect([id, made.maximum(id, sheet)]).toEqual([id, null]);
      }
      expect(made.maximum(null as unknown as string, sheet)).toBeNull();
      for (const odd of [null, undefined, 7, [], 'sheet']) expect(made.maximum('luck', odd as unknown as Record<string, unknown>)).toBeNull();
    });

    it('a stored maximum is not read where the package gives one', () => {
      expect(made.maximum('strain', { strain: { current: 1, maximum: 99 } })).toBe(10);
      expect(made.maximum('stamina', { ...sheet, stamina: { current: 1, maximum: 99 } })).toBe(10);
    });
  });

  describe('a resource\'s current value that is not written', () => {
    const made = built(game());

    it('reads as its maximum: the package\'s number, what its formula comes to, or the one the sheet stores', () => {
      expect(made.value('strain.current', {})).toBe(10);
      expect(made.value('stamina.current', { grit: 41, knack: 65 })).toBe(10);
      expect(made.value('luck.current', { luck: { maximum: 5 } })).toBe(5);
      expect(made.placeholder('strain.current', {})).toBe(10);
      expect(made.placeholder('stamina.current', { grit: 41, knack: 65, stamina: {} })).toBe(10);
      // Strain's maximum less its current value, plus Stamina's maximum.
      expect(made.compute({ grit: 41, knack: 65 }).get('spare')).toBe(10);
    });

    it('reads as nothing where there is no maximum either', () => {
      expect(made.value('luck.current', {})).toBeNull();
      expect(made.value('stamina.current', {})).toBeNull();
    });

    it('is read as written once it is, and a written value outside a resource\'s numbers reads as nothing', () => {
      expect(made.value('strain.current', { strain: { current: 0 } })).toBe(0);
      expect(made.value('strain.current', { strain: { current: -1 } })).toBeNull();
      expect(made.value('strain.current', { strain: { current: 4.5 } })).toBeNull();
    });

    it('is worked out after the maximum it reads as, whatever order the package writes them in', () => {
      const early = built(pkg([
        group('stats', [number('grit'), computed('wounded', 'stamina.current < 5'), computed('left', 'stamina.current')]),
        { id: 'stamina', type: 'resource', title: 'Stamina', max: { formula: 'floor(grit / 10)' } },
      ]));
      expect(early.order.indexOf('stamina.maximum')).toBeLessThan(early.order.indexOf('wounded'));
      expect(early.order).not.toContain('stamina.current');
      expect(Object.fromEntries(early.compute({ grit: 41 }))).toEqual({ 'stamina.maximum': 4, wounded: true, left: 4 });
      expect(Object.fromEntries(early.compute({ grit: 41, stamina: { current: 1 } }))).toEqual({ 'stamina.maximum': 4, wounded: true, left: 1 });
    });

    it('is refused in its own maximum\'s formula, and in a circle of maximums', () => {
      expect(refusals([{ id: 'strain', label: 'Strain', type: 'resource', max: { formula: 'strain.current + 1' } }])).toEqual([
        [`${FIELD}.0.max.formula`, 'A maximum cannot read its own resource\'s current value, which reads as the maximum until one is written.'],
      ]);
      expect(refusals([
        { id: 'a', label: 'A', type: 'resource', max: { formula: 'b.current' } },
        { id: 'b', label: 'B', type: 'resource', max: { formula: 'a.current' } },
      ])).toEqual([[`${FIELD}.0.max.formula`, `${OWN_CURRENT}; these do, through each other: a.maximum, b.maximum.`]]);
      expect(refusals([
        number('grit'),
        { id: 'strain', label: 'Strain', type: 'resource', max: { formula: 'grit + left' } },
        computed('left', 'strain.current - 1'),
      ])).toEqual([[`${FIELD}.1.max.formula`, `${OWN_CURRENT}; these do, through each other: strain.maximum, left.`]]);
    });

    it('is read as stored, and refused nowhere, in a package already installed', () => {
      const own = buildPackageSheet(pkg([group('stats', [
        number('grit'),
        { id: 'strain', label: 'Strain', type: 'resource', max: { formula: 'grit + strain.current' } },
        { id: 'a', label: 'A', type: 'resource', max: { formula: 'b.current + 1' } },
        { id: 'b', label: 'B', type: 'resource', max: { formula: 'a.current + 1' } },
      ])]), { stored: true });
      if (!own.ok) throw new Error(`refused: ${JSON.stringify(own.issues)}`);
      expect(own.sheet.maximum('strain', { grit: 5, strain: { current: 2 } })).toBe(7);
      expect(own.sheet.maximum('b', { a: { current: 3 } })).toBe(4);
    });
  });

  describe('a sheet worked out once', () => {
    const made = built(game());

    it('answers as the package sheet does when asked with the sheet each time', () => {
      const values = made.over(sheet);
      expect(Object.fromEntries(values.computed)).toEqual(Object.fromEntries(made.compute(sheet)));
      for (const part of ['grit', 'grit_half', 'knack', 'nothing', 'constructor']) expect(values.rollTarget(part)).toBe(made.rollTarget(part, sheet));
      for (const row of ['caulk', 'rig', 'swim', 'constructor']) expect(values.rollTarget('trades', row)).toBe(made.rollTarget('trades', sheet, row));
      for (const row of ['row-1', 'row-2', 'row-3']) expect(values.rollTarget('tools', row)).toBe(made.rollTarget('tools', sheet, row));
      for (const reference of ['grit', 'knack_tens', 'rank', 'veteran', 'strain.current', 'stamina.maximum', 'trades.rig.value', 'heft', 'constructor']) {
        expect(values.value(reference)).toBe(made.value(reference, sheet));
        expect(values.placeholder(reference)).toBe(made.placeholder(reference, sheet));
      }
      for (const resource of ['strain', 'stamina', 'luck', 'grit', 'heft']) expect(values.maximum(resource)).toBe(made.maximum(resource, sheet));
      expect(values.placeholder('edge', { table: 'tools', row: 'row-2' })).toBe(7);
      expect(values.value('edge', { table: 'tools', row: 'row-2' })).toBe(7);
    });

    it('does not carry the row of one question into the next', () => {
      const values = made.over(sheet);
      expect(values.placeholder('edge', { table: 'tools', row: 'row-1' })).toBe(3);
      expect(values.placeholder('edge')).toBeNull();
      expect(values.value('edge')).toBeNull();
      expect(values.rollTarget('tools', 'row-1')).toBe(9);
      expect(values.rollTarget('tools')).toBeNull();
      expect(values.rollTarget('trades', 'caulk')).toBe(30);
      expect(values.rollTarget('grit')).toBe(41);
      expect(values.placeholder('edge', { table: 'tools', row: 'row-2' })).toBe(7);
      expect(values.placeholder('edge', { table: 'tools', row: 'row-9' })).toBeNull();
    });

    it('is not changed by what the sheet becomes afterwards', () => {
      const changing: Record<string, unknown> = { ...sheet };
      const values = made.over(changing);
      changing.grit = 99;
      expect(values.computed.get('grit_half')).toBe(20);
      expect(values.rollTarget('grit_half')).toBe(20);
      expect(made.over(changing).computed.get('grit_half')).toBe(49);
    });

    it('never throws, whatever the sheet is', () => {
      const throwing = Object.defineProperty({}, 'grit', { enumerable: true, get: () => { throw new Error('no'); } }) as Record<string, unknown>;
      for (const odd of [null, undefined, 7, [], throwing]) {
        const values = made.over(odd as unknown as Record<string, unknown>);
        expect(Object.fromEntries(values.computed)).toEqual(Object.fromEntries(made.compute({})));
        expect(values.rollTarget('grit')).toBeNull();
        expect(values.placeholder('grit')).toBeNull();
        expect(values.value('grit')).toBeNull();
        expect(values.maximum('luck')).toBeNull();
        expect(values.maximum('strain')).toBe(10);
      }
    });
  });

  describe('the scope answers nothing for constructor, __proto__ and toString paths', () => {
    it('a sheet whose keys are named for what every object has reads as it would without them', () => {
      const made = built(game());
      const hostile = JSON.parse(
        '{"__proto__":{"grit":50,"knack":50},"constructor":{"prototype":{"grit":50}},"toString":41,"hasOwnProperty":1,'
        + '"strain":{"__proto__":{"current":3}},"trades":{"__proto__":{"caulk":{"value":10}},"constructor":{"value":10}}}',
      ) as Record<string, unknown>;
      expect(Object.fromEntries(made.compute(hostile))).toEqual(Object.fromEntries(made.compute({})));
      expect(made.placeholder('grit', hostile)).toBeNull();
      // Strain's current value is not written in its own keys, so it reads as Strain's maximum.
      expect(made.placeholder('strain.current', hostile)).toBe(10);
      expect(made.rollTarget('trades', hostile, 'caulk')).toBeNull();
      expect(made.rollTarget('trades', hostile, 'constructor')).toBeNull();
    });

    it('a value an object inherits is not a value of the sheet', () => {
      const made = built(game());
      const inherited = Object.create({ grit: 41, knack: 65, strain: { current: 4 } }) as Record<string, unknown>;
      expect(made.compute(inherited).get('grit_half')).toBeNull();
      // An inherited current value is none written: it reads as the maximum, 10 less 10, plus Stamina's 10.
      const block = Object.create({ current: 4 }) as Record<string, unknown>;
      expect(made.compute({ ...sheet, strain: block }).get('spare')).toBe(10);
      const marked = Object.prototype as unknown as Record<string, unknown>;
      marked.grit = 41;
      marked.current = 4;
      marked.caulk = { value: 30 };
      try {
        expect(made.compute({}).get('grit_half')).toBeNull();
        expect(made.compute({ strain: {}, stamina: {} }).get('spare')).toBeNull();
        expect(made.compute({ trades: {} }).get('best_trade')).toBeNull();
        expect(made.placeholder('grit', {})).toBeNull();
        expect(made.rollTarget('trades', { trades: {} }, 'caulk')).toBeNull();
      } finally {
        delete marked.grit;
        delete marked.current;
        delete marked.caulk;
      }
    });

    it('a field named like a member of every object is read as any other', () => {
      const made = built(pkg([group('stats', [number('tostring'), number('valueof'), number('hasownproperty'), computed('sum', 'tostring + valueof + hasownproperty')])]));
      expect(made.compute({ tostring: 1, valueof: 2, hasownproperty: 3 }).get('sum')).toBe(6);
      expect(made.compute({}).get('sum')).toBeNull();
    });
  });

  it('remembers nothing of the references it is asked for that the package does not name', () => {
    const made = built(game());
    const values = made.over(sheet);
    // What the package names is found once; a reference it does not name is worked out each time and kept nowhere.
    const before = made.remembered();
    expect(before).toBeGreaterThan(0);
    for (let index = 0; index < 20_000; index++) {
      expect(values.placeholder(`heft_${index}`)).toBeNull();
      expect(values.value(`strain.part_${index}`)).toBeNull();
      expect(made.placeholder(`${'x'.repeat(50)}${index}`, sheet)).toBeNull();
    }
    // A reference the package could name but no formula of it does is read, and still not kept.
    expect(values.value('trades.caulk.value')).toBe(30);
    expect(values.value('luck.temporary')).toBe(1);
    expect(made.remembered()).toBe(before);
  });

  describe('never throws', () => {
    it('whatever the sheet is', () => {
      const made = built(game());
      const throwing = Object.defineProperty({}, 'grit', { enumerable: true, get: () => { throw new Error('no'); } }) as Record<string, unknown>;
      const proxy = new Proxy({}, { ownKeys: () => { throw new Error('no'); } }) as Record<string, unknown>;
      const nothing = Object.fromEntries(made.compute({}));
      for (const odd of [null, undefined, 7, 'sheet', [], [sheet], throwing, proxy, new Map([['grit', 41]]), () => 1]) {
        const data = odd as unknown as Record<string, unknown>;
        expect(Object.fromEntries(made.compute(data))).toEqual(nothing);
        expect(made.rollTarget('grit', data)).toBeNull();
        expect(made.rollTarget('trades', data, 'caulk')).toBeNull();
        expect(made.placeholder('grit', data)).toBeNull();
        expect(made.placeholder('edge', data, { table: 'tools', row: 'row-1' })).toBeNull();
      }
      // A resource that cannot be read has no current value written, so it reads as its maximum.
      expect(made.compute({ ...sheet, strain: throwing }).get('spare')).toBe(10);
      expect(made.rollTarget('tools', { ...sheet, tools: [throwing, proxy, null, 7] }, 'row-1')).toBeNull();
      expect(made.placeholder(7 as unknown as string, sheet)).toBeNull();
      expect(made.rollTarget(null as unknown as string, sheet)).toBeNull();
      expect(made.placeholder('edge', sheet, 'tools' as unknown as { table: string; row: string })).toBeNull();
      expect(made.mayBeText(null as unknown as string)).toBe(false);
    });

    it('whatever the package is', () => {
      const unreadable = [{ path: [], reason: 'The package could not be read.' }];
      for (const odd of [null, undefined, 7, 'package', [], {}, { sheet: {} }, { sheet: { sections: [null] } }, { sheet: { sections: [{ type: 'group' }] } }]) {
        expect(buildPackageSheet(odd as unknown as SystemPackage)).toEqual({ ok: false, issues: unreadable });
      }
    });
  });

  describe('at the size of the largest package', () => {
    const NUMBERS = 47;
    const COMPUTED = 952;
    const RESOURCES = 46;
    const TABLES = 50;
    const LOOKUPS = 50;
    /** As many lookups as fit one formula's tokens: six tokens each, and a plus between them. */
    const READS = 14;

    /**
     * The largest sheet the format allows: 1,000 fields, 100 sections bar
     * one, 2,000 formulas of 97 tokens each, a chain of 952 computed fields
     * that each read the one before, and 50 lookups of 200 rows where the
     * row that holds a number is the last.
     */
    function largest(): SystemPackage {
      const numbers = Array.from({ length: NUMBERS }, (_, index) => number(`n${index}`, { min: 0, max: 99 }));
      const formula = (index: number, reads: (at: number) => string): string =>
        Array.from({ length: READS }, (_, at) => `lookup(t${(index + at) % LOOKUPS}, ${reads(at)})`).join(' + ');
      const fields = Array.from({ length: COMPUTED }, (_, index) => computed(
        `c${index}`,
        formula(index, (at) => (at === 0 && index > 0 ? `c${index - 1}` : `n${(index + at) % NUMBERS}`)),
        { roll: { dice: '1d20', target: formula(index, (at) => (at === 0 ? `c${index}` : `n${(index * 7 + at) % NUMBERS}`)) } },
      ));
      const resources: PackageSection[] = Array.from({ length: RESOURCES }, (_, index) => ({
        id: `r${index}`, type: 'resource', title: 'Resource', max: { formula: formula(index, (at) => `c${(index * 9 + at) % COMPUTED}`) },
      }));
      const tables: PackageSection[] = Array.from({ length: TABLES }, (_, index) => ({
        id: `rows${index}`, type: 'table', title: 'Rows', rows: 'free', columns: [{ id: 'col', label: 'Col', type: 'number' }],
        rowRoll: { dice: '1d20', target: formula(index, (at) => (at === 0 ? 'col' : `c${at}`)) },
      }));
      const lookups = Object.fromEntries(Array.from({ length: LOOKUPS }, (_, index) => [
        `t${index}`,
        Array.from({ length: 200 }, (_, row): [number, number, number] => (row < 199 ? [1000 + row, 1000 + row, 0] : [-1e9, 1e9, (index % 7) + 1])),
      ]));
      return pkg([group('numbers', numbers), group('worked', fields), ...resources, ...tables], { lookups });
    }

    // Measured at about 40 ms and 25 ms; the bounds leave room for a loaded machine.
    const BUILD_MS = 500;
    const COMPUTE_MS = 250;

    it('is as large as the format allows', () => {
      const definition = largest();
      const fields = definition.sheet.sections.reduce((sum, section) => sum + (section.type === 'group' ? section.fields.length : 0), 0);
      expect(fields).toBe(1000);
      expect(definition.sheet.sections).toHaveLength(99);
      expect(COMPUTED * 2 + RESOURCES + TABLES).toBe(2000);
      expect(READS * 6 + READS - 1).toBeLessThanOrEqual(FORMULA_LIMITS.tokens);
      expect((READS + 1) * 6 + READS).toBeGreaterThan(FORMULA_LIMITS.tokens);
    });

    it(`builds a 1,000-field, 2,000-formula package's sheet within ${BUILD_MS} ms`, () => {
      const definition = largest();
      built(definition);
      const started = Date.now();
      const made = built(definition);
      expect(Date.now() - started).toBeLessThan(timeBudget(BUILD_MS));
      expect(made.order).toHaveLength(COMPUTED + RESOURCES);
      expect(made.order.indexOf('c0')).toBeLessThan(made.order.indexOf(`c${COMPUTED - 1}`));
    });

    it(`evaluating a maximal sheet takes less than ${COMPUTE_MS} ms: every value, a target, a row's target and a placeholder`, () => {
      const made = built(largest());
      const last = `c${COMPUTED - 1}`;
      const data: Record<string, unknown> = Object.fromEntries(Array.from({ length: NUMBERS }, (_, index) => [`n${index}`, index]));
      data.rows0 = Array.from({ length: 1000 }, (_, index) => ({ id: `row-${index}`, col: index }));
      made.compute(data);
      const started = Date.now();
      const values = made.compute(data);
      const target = made.rollTarget(last, data);
      const rowTarget = made.rollTarget('rows0', data, 'row-999');
      const placeholder = made.placeholder(last, data);
      expect(Date.now() - started).toBeLessThan(timeBudget(COMPUTE_MS));
      expect(values.size).toBe(COMPUTED + RESOURCES);
      // Every lookup gives 1 to 7, and each formula adds fourteen of them.
      for (const value of [values.get(last), values.get(`r${RESOURCES - 1}.maximum`), target, rowTarget]) {
        expect(value).toBeGreaterThanOrEqual(READS);
        expect(value).toBeLessThanOrEqual(READS * 7);
      }
      expect(placeholder).toBe(values.get(last));
    });

    it(`reads a hundred placeholders and the targets of twenty rows off one maximal sheet within ${COMPUTE_MS} ms`, () => {
      const made = built(largest());
      const data: Record<string, unknown> = Object.fromEntries(Array.from({ length: NUMBERS }, (_, index) => [`n${index}`, index]));
      data.rows0 = Array.from({ length: 1000 }, (_, index) => ({ id: `row-${index}`, col: index }));
      made.over(data);
      const started = Date.now();
      const values = made.over(data);
      let sum = 0;
      for (let index = 0; index < 100; index++) sum += values.placeholder(`c${index}`) ?? 0;
      for (let index = 0; index < 1000; index += 50) sum += values.rollTarget('rows0', `row-${index}`) ?? 0;
      expect(Date.now() - started).toBeLessThan(timeBudget(COMPUTE_MS));
      expect(sum).toBeGreaterThanOrEqual(120 * READS);
    });

    it('refuses a circle through every formula quickly', () => {
      const fields = Array.from({ length: 1000 }, (_, index) => computed(`c${index}`, `c${(index + 1) % 1000} + 1`));
      const started = Date.now();
      const issues = issuesOf(pkg([group('worked', fields)]));
      expect(Date.now() - started).toBeLessThan(timeBudget(BUILD_MS));
      expect(issues).toEqual([{
        path: ['sheet', 'sections', 1, 'fields', 0, 'formula'],
        reason: 'These formulas read each other in a circle: c0, c1, c2, c3, c4, c5 and 994 more.',
      }]);
    });
  });
});

describe('a column worked out', () => {
  const rank: PackageColumn = { id: 'rank', label: 'Rank', type: 'number', min: 0, max: 10 };
  const total: PackageColumn = { id: 'total', label: 'Total', type: 'computed', formula: 'rank + floor(grit / 10)' };
  const worked = (id: string, formula: string): PackageColumn => ({ id, label: id, type: 'computed', formula });

  /** Grit, and a table of skills with a rank and a total worked out from it and from Grit, which the row's roll adds and is held against. */
  const skills = (rows: 'fixed' | 'free', more: PackageColumn[] = [], extra: Partial<SystemPackage> = {}, sections: PackageSection[] = []): SystemPackage => pkg([
    group('stats', [number('grit', { min: 1, max: 99 })]),
    {
      id: 'skills', type: 'table', title: 'Skills', rows,
      columns: [rows === 'fixed' ? { id: 'skill', label: 'Skill', type: 'label' } : { id: 'skill', label: 'Skill', type: 'text' }, rank, total, ...more],
      ...(rows === 'fixed' ? { fixedRows: [{ id: 'climb', labels: { skill: 'Climb' } }, { id: 'swim', labels: { skill: 'Swim' } }] } : {}),
      rowRoll: { dice: '1d20 + {total}', target: 'total' },
    },
    ...sections,
  ], extra);

  const fixedSheet = { grit: 47, skills: { climb: { rank: 3 }, swim: { rank: 5 } } };
  const freeSheet = { grit: 47, skills: [{ id: 'climb', skill: 'Climb', rank: 3 }, { id: 'swim', skill: 'Swim', rank: 5 }] };
  const COLUMN = 'sheet.sections.2.columns';

  it('works a row\'s value out from its own columns and the sheet, in a table with fixed rows and in one with free rows', () => {
    const fixed = built(skills('fixed')).over(fixedSheet);
    const free = built(skills('free')).over(freeSheet);
    expect([fixed.cell('skills', 'climb', 'total'), fixed.cell('skills', 'swim', 'total')]).toEqual([7, 9]);
    expect([free.cell('skills', 'climb', 'total'), free.cell('skills', 'swim', 'total')]).toEqual([7, 9]);
  });

  it('is null where what it reads is not written', () => {
    expect(built(skills('fixed')).over({ grit: 47, skills: { climb: {} } }).cell('skills', 'climb', 'total')).toBeNull();
    expect(built(skills('free')).over({ grit: 47, skills: [{ id: 'climb' }] }).cell('skills', 'climb', 'total')).toBeNull();
    expect(built(skills('fixed')).over({ skills: { climb: { rank: 3 } } }).cell('skills', 'climb', 'total')).toBeNull();
    // A fixed row the sheet holds nothing for is not on the sheet, as for its roll's target.
    expect(built(skills('fixed')).over({ grit: 47 }).cell('skills', 'climb', 'total')).toBeNull();
  });

  it('reads another worked-out column of its row, whether written before it or after it', () => {
    const made = built(skills('free', [worked('half', 'double / 4'), worked('double', 'total * 2')]));
    const values = made.over(freeSheet);
    expect(values.cell('skills', 'climb', 'double')).toBe(14);
    expect(values.cell('skills', 'climb', 'half')).toBe(3.5);
    expect(values.cell('skills', 'swim', 'double')).toBe(18);
  });

  it('reads what a target reads: a computed field, a part of a resource, a cell of a table with fixed rows and a lookup', () => {
    const made = built(pkg([
      group('stats', [number('grit', { min: 1, max: 99 }), computed('grit_tens', 'floor(grit / 10)'), { id: 'strain', label: 'Strain', type: 'resource', max: 10 }]),
      {
        id: 'trades', type: 'table', title: 'Trades', rows: 'fixed',
        columns: [{ id: 'trade', label: 'Trade', type: 'label' }, { id: 'value', label: 'Value', type: 'number' }],
        fixedRows: [{ id: 'caulk', labels: { trade: 'Caulk' } }],
      },
      {
        id: 'tools', type: 'table', title: 'Tools', rows: 'free',
        columns: [rank, worked('sum', 'rank + grit_tens + strain.current + trades.caulk.value + lookup(steps, rank)')],
      },
    ], { lookups: { steps: [[0, 10, 100]] } }));
    const data = { grit: 47, strain: { current: 2 }, trades: { caulk: { value: 30 } }, tools: [{ id: 'adze', rank: 3 }] };
    // 3 + 4 + 2 + 30 + 100.
    expect(made.over(data).cell('tools', 'adze', 'sum')).toBe(139);
  });

  it('comes to text where a lookup gives it, and says which of its columns can', () => {
    const lookups = { grades: [[0, 5, 'Green'], [6, 20, 'Able']] as [number, number, string][] };
    const made = built(skills('fixed', [worked('grade', 'lookup(grades, total)'), worked('flag', 'total > 5'), worked('again', 'if(rank > 0, grade, 0)')], { lookups }));
    expect(made.over(fixedSheet).cell('skills', 'climb', 'grade')).toBe('Able');
    expect(made.over(fixedSheet).cell('skills', 'climb', 'again')).toBe('Able');
    expect(['grade', 'again', 'total', 'flag', 'rank', 'nothing'].map((column) => made.mayBeText(column, 'skills'))).toEqual([true, true, false, false, false, false]);
    expect(['grade', 'again', 'total', 'flag', 'rank', 'nothing'].map((column) => made.mayBeNumber(column, 'skills'))).toEqual([false, true, true, false, true, true]);
    // Outside its table a column's id names nothing of the sheet.
    expect([made.mayBeText('grade'), made.mayBeNumber('flag'), made.mayBeText('grade', 'grit'), made.mayBeText('grade', 'constructor')]).toEqual([false, true, false, false]);
  });

  it('is null for a row that is not there, a column that is not worked out and a table that is no table', () => {
    const fixed = built(skills('fixed')).over(fixedSheet);
    const free = built(skills('free')).over(freeSheet);
    for (const [table, row, column] of [
      ['skills', 'dive', 'total'], ['skills', 'constructor', 'total'], ['skills', '__proto__', 'total'], ['skills', 'length', 'total'],
      ['skills', 'climb', 'rank'], ['skills', 'climb', 'skill'], ['skills', 'climb', 'nothing'], ['skills', 'climb', 'constructor'], ['skills', 'climb', '__proto__'],
      ['grit', 'climb', 'total'], ['stats', 'climb', 'total'], ['nothing', 'climb', 'total'], ['constructor', 'climb', 'total'], ['__proto__', 'climb', 'total'],
    ]) {
      expect([table, row, column, fixed.cell(table, row, column), free.cell(table, row, column)]).toEqual([table, row, column, null, null]);
    }
    // A row the sheet holds under an id the package does not list.
    expect(built(skills('fixed')).over({ grit: 47, skills: { dive: { rank: 3 } } }).cell('skills', 'dive', 'total')).toBeNull();
    for (const odd of [7, null, undefined, {}]) {
      const hostile = odd as unknown as string;
      expect([fixed.cell(hostile, 'climb', 'total'), fixed.cell('skills', hostile, 'total'), fixed.cell('skills', 'climb', hostile)]).toEqual([null, null, null]);
    }
  });

  it('is what the row\'s placeholder stands for and what its target comes to', () => {
    for (const [rows, data] of [['fixed', fixedSheet], ['free', freeSheet]] as const) {
      const made = built(skills(rows));
      expect(made.placeholder('total', data, { table: 'skills', row: 'climb' })).toBe(7);
      expect(made.value('total', data, { table: 'skills', row: 'climb' })).toBe(7);
      expect(made.rollTarget('skills', data, 'climb')).toBe(7);
      expect(made.rollTarget('skills', data, 'swim')).toBe(9);
      // Outside its row it names nothing.
      expect([made.placeholder('total', data), made.value('total', data), made.value('skills.climb.total', data)]).toEqual([null, null, null]);
    }
  });

  it('is null for a free row with no id of its own, and a row whose id an earlier row has reads as that earlier row', () => {
    const made = built(skills('free'));
    const data = { grit: 47, skills: [{ rank: 3 }, { id: 7, rank: 4 }, { id: 'a', rank: 1 }, { id: 'a', rank: 9 }] };
    const values = made.over(data);
    expect(['undefined', '7', '', 'null'].map((row) => values.cell('skills', row, 'total'))).toEqual([null, null, null, null]);
    expect(values.cell('skills', 'a', 'total')).toBe(5);
    expect([made.rollTarget('skills', data, 'a'), made.rollTarget('skills', data, '7')]).toEqual([5, null]);
  });

  it('reads nothing a sheet stores under its id, whatever it is', () => {
    const made = built(skills('free'));
    for (const stored of [99, 'x', true, null, { value: 1 }, [7]]) {
      const data = { grit: 47, skills: [{ id: 'climb', rank: 3, total: stored }] };
      expect([made.over(data).cell('skills', 'climb', 'total'), made.placeholder('total', data, { table: 'skills', row: 'climb' })]).toEqual([7, 7]);
    }
    expect(built(skills('fixed')).over({ grit: 47, skills: { climb: { total: 99 } } }).cell('skills', 'climb', 'total')).toBeNull();
  });

  it('is none of the sheet\'s own values: not in order, and not among what a sheet works out', () => {
    const made = built(skills('fixed'));
    expect(made.order).toEqual([]);
    expect([...made.compute(fixedSheet).keys()]).toEqual([]);
  });

  it('works each cell out once for each sheet, so 1,000 rows of ten columns that each read the one before cost 10,000 formulas', () => {
    const chain = Array.from({ length: 10 }, (_, at) => worked(`c${at}`, at === 0 ? 'rank + 1' : `c${at - 1} + 1`));
    const made = built(pkg([{ id: 'rows', type: 'table', title: 'Rows', rows: 'free', columns: [rank, ...chain] }]));
    const values = made.over({ rows: Array.from({ length: 1000 }, (_, row) => ({ id: `row-${row}`, rank: row % 11 })) });
    let sum = 0;
    let expected = 0;
    const started = Date.now();
    // Each cell asked twice, the last column of a row first, which works out each before it.
    for (let round = 0; round < 2; round++) {
      for (let row = 0; row < 1000; row++) {
        for (let at = 9; at >= 0; at--) {
          sum += Number(values.cell('rows', `row-${row}`, `c${at}`));
          expected += (row % 11) + at + 1;
        }
      }
    }
    expect(Date.now() - started).toBeLessThan(timeBudget(250));
    expect(sum).toBe(expected);
    expect(values.cellsWorked()).toBe(10_000);
    expect(made.over({ rows: [] }).cellsWorked()).toBe(0);
  });

  describe('refuses, with where and why', () => {
    const gm = (reference: string) => `This reads "${reference}", which is for the GM only, from a part that is not.`;
    const refused = (definition: SystemPackage, stored = false): [string, string][] => {
      const result = buildPackageSheet(definition, { stored });
      if (result.ok) throw new Error('accepted');
      return result.issues.map((issue) => [issue.path.join('.'), issue.reason]);
    };

    it('a column that reads itself, and columns that read each other in a circle, as an installed package too', () => {
      for (const stored of [false, true]) {
        expect(refused(skills('free', [worked('loop', 'loop + 1')]), stored)).toEqual([[`${COLUMN}.3.formula`, 'This formula reads its own value.']]);
        expect(refused(skills('free', [worked('a', 'b + rank'), worked('b', 'a + 1')]), stored))
          .toEqual([[`${COLUMN}.3.formula`, 'These formulas read each other in a circle: a, b.']]);
      }
    });

    it('a circle the row\'s target reads, at the columns and never at the roll', () => {
      const definition = skills('free', [worked('a', 'b'), worked('b', 'a')]);
      const table = definition.sheet.sections[2];
      if (table.type !== 'table') throw new Error('no table');
      table.rowRoll = { dice: '1d20 + {a}', target: 'a + b' };
      expect(refused(definition)).toEqual([[`${COLUMN}.3.formula`, 'These formulas read each other in a circle: a, b.']]);
    });

    it('a column of a table that is not for the GM alone reading what is', () => {
      const secret = group('hidden', [number('secret', { gmOnly: true })]);
      expect(refused(skills('free', [worked('peek', 'secret + rank')], {}, [secret]))).toEqual([[`${COLUMN}.3.formula`, gm('secret')]]);
      const definition = skills('free', [worked('peek', 'secret + rank')], {}, [secret]);
      const table = definition.sheet.sections[2];
      if (table.type !== 'table') throw new Error('no table');
      table.gmOnly = true;
      expect(buildPackageSheet(definition).ok).toBe(true);
    });

    it('a name that is nothing of the row or the sheet, and another table\'s worked-out column', () => {
      const other: PackageSection = { id: 'kit', type: 'table', title: 'Kit', rows: 'free', columns: [worked('heft', '1')] };
      expect(refused(skills('free', [worked('bad', 'heft + skill')], {}, [other]))).toEqual([
        [`${COLUMN}.3.formula`, '"heft" names no part of the sheet.'],
        [`${COLUMN}.3.formula`, '"skill" names no part of the sheet.'],
      ]);
    });

    it('a cell of a worked-out column named from anywhere, its own table included, as a cell of a text column is', () => {
      const cell = (reference: string) => `"${reference}" names no number or checkbox cell of a table with fixed rows.`;
      const definition = skills('fixed', [worked('own', 'skills.swim.total')], {}, [group('more', [computed('outside', 'skills.climb.total + skills.climb.skill')])]);
      expect(refused(definition)).toEqual([
        [`${COLUMN}.3.formula`, cell('skills.swim.total')],
        ['sheet.sections.3.fields.0.formula', cell('skills.climb.total')],
        ['sheet.sections.3.fields.0.formula', cell('skills.climb.skill')],
      ]);
    });

    it('a target of the row that can come to text, or only to true or false, through a column', () => {
      const lookups = { grades: [[0, 20, 'Able']] as [number, number, string][] };
      const definition = skills('free', [worked('grade', 'lookup(grades, total)'), worked('flag', 'total > 5')], { lookups });
      const table = definition.sheet.sections[2];
      if (table.type !== 'table') throw new Error('no table');
      table.rowRoll = { dice: '1d20', target: 'grade' };
      expect(refused(definition)).toEqual([['sheet.sections.2.rowRoll.target', 'This formula can come to text, and a target is a number.']]);
      table.rowRoll = { dice: '1d20', target: 'flag' };
      expect(refused(definition)).toEqual([['sheet.sections.2.rowRoll.target', 'This formula can only come to true or false, and a target is a number.']]);
    });

    it('a column named and, or or not', () => {
      expect(refused(skills('free', [worked('and', 'rank')]))).toEqual([[`${COLUMN}.3.id`, 'A formula reads and, or and not as words of its own, so no section, field, column, fixed row or lookup can have one as its id.']]);
    });
  });
});

describe('several rolls on a row', () => {
  /** Grit, and a table of weapons with free rows, whose rows each roll an attack, damage and a parry, the first and last held against a target. */
  const armoury = (more: Partial<PackageTableSection> = {}): SystemPackage => pkg([
    group('stats', [number('grit', { min: 1, max: 99 }), number('luck', { gmOnly: true })]),
    {
      id: 'weapons', type: 'table', title: 'Weapons', rows: 'free',
      columns: [
        { id: 'weapon', label: 'Weapon', type: 'text' },
        { id: 'skill', label: 'Skill', type: 'number', min: 0, max: 10 },
        { id: 'total', label: 'Total', type: 'computed', formula: 'skill + floor(grit / 10)' },
      ],
      rowRolls: [
        { dice: '1d20 + {total}', target: 'total', label: 'Attack' },
        { dice: '{skill}d6', label: 'Damage' },
        { dice: '1d20', target: 'skill * 2', label: 'Parry' },
      ],
      ...more,
    },
  ]);
  const armed = { grit: 47, weapons: [{ id: 'adze', weapon: 'Adze', skill: 3 }, { id: 'maul', weapon: 'Maul', skill: 5 }] };
  const WEAPONS = 'sheet.sections.2';

  it('gives the target of the roll at a place in the list, the first where no place is named', () => {
    const made = built(armoury());
    expect(made.rollTarget('weapons', armed, 'adze')).toBe(7);
    expect(made.rollTarget('weapons', armed, 'adze', 0)).toBe(7);
    expect(made.rollTarget('weapons', armed, 'adze', 2)).toBe(6);
    expect(made.rollTarget('weapons', armed, 'maul', 2)).toBe(10);
    expect(made.over(armed).rollTarget('weapons', 'maul', 0)).toBe(9);
    expect(made.over(armed).rollTarget('weapons', 'maul', 2)).toBe(10);
  });

  it('gives no target for a roll of the list with none, a place past the list, or a place that is no whole number from 0', () => {
    const values = built(armoury()).over(armed);
    for (const at of [1, 3, 6, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) expect([at, values.rollTarget('weapons', 'adze', at)]).toEqual([at, null]);
    expect(values.rollTarget('weapons', 'axe', 0)).toBeNull();
  });

  it('answers a table with one rowRoll as before at the first place, and with no target at any other', () => {
    const made = built(game());
    expect(made.rollTarget('tools', sheet, 'row-1', 0)).toBe(9);
    expect(made.rollTarget('trades', sheet, 'rig', 0)).toBe(27);
    expect(made.rollTarget('tools', sheet, 'row-1', 1)).toBeNull();
    expect(made.rollTarget('grit', sheet, undefined, 0)).toBe(41);
    expect(made.rollTarget('grit', sheet, undefined, 1)).toBeNull();
  });

  it('works each target of a row out from its own row, the second roll reading a worked-out column once with the first', () => {
    const values = built(armoury({ rowRolls: [
      { dice: '1d20', target: 'total', label: 'Attack' }, { dice: '1d20', target: 'total + 1', label: 'Feint' },
    ] })).over(armed);
    expect([values.rollTarget('weapons', 'adze', 0), values.rollTarget('weapons', 'adze', 1)]).toEqual([7, 8]);
    expect(values.cellsWorked()).toBe(1);
  });

  it('refuses a target of the list as a rowRoll\'s, at the roll\'s place', () => {
    const refused = (target: string) => issuesOf(armoury({ rowRolls: [
      { dice: '1d20', target: 'total', label: 'Attack' }, { dice: '1d20', target, label: 'Parry' },
    ] })).map((issue) => [issue.path.join('.'), issue.reason]);
    expect(refused('weapon')).toEqual([[`${WEAPONS}.rowRolls.1.target`, '"weapon" names no part of the sheet.']]);
    expect(refused('skill + luck')).toEqual([[`${WEAPONS}.rowRolls.1.target`, 'This reads "luck", which is for the GM only, from a part that is not.']]);
    expect(refused('skill > 2')).toEqual([[`${WEAPONS}.rowRolls.1.target`, 'This formula can only come to true or false, and a target is a number.']]);
  });

  it('names the rolls of a table: its rowRoll as a list of one, its rowRolls, or none', () => {
    const base: PackageTableSection = { id: 'tools', type: 'table', title: 'Tools', rows: 'free', columns: [{ id: 'edge', label: 'Edge', type: 'number' }] };
    const one = { dice: '1d6 + {edge}' };
    const two = [{ dice: '1d6', label: 'Strike' }, { dice: '2d6', label: 'Parry' }];
    expect(packageRowRolls(base)).toEqual([]);
    expect(packageRowRolls({ ...base, rowRoll: one })).toEqual([one]);
    expect(packageRowRolls({ ...base, rowRolls: two })).toEqual(two);
  });
});

describe('what a number field takes', () => {
  it('is its own bounds, or the package limit either side of zero, and whole unless integer is false', () => {
    expect(packageNumberBounds({})).toEqual({ min: -PACKAGE_SHEET_NUMBER_MAX, max: PACKAGE_SHEET_NUMBER_MAX, integer: true });
    expect(packageNumberBounds({ min: 1, max: 99, integer: true })).toEqual({ min: 1, max: 99, integer: true });
    expect(packageNumberBounds({ max: 5, integer: false })).toEqual({ min: -PACKAGE_SHEET_NUMBER_MAX, max: 5, integer: false });
  });

  it('is a finite number within them, whole where they say so', () => {
    const bounds = { min: 1, max: 9, integer: true };
    expect([1, 5, 9].every((value) => packageNumberFits(value, bounds))).toBe(true);
    expect([0, 10, 1.5, NaN, Infinity, -Infinity, '5', null, undefined, true, [5], {}].some((value) => packageNumberFits(value, bounds))).toBe(false);
    expect(packageNumberFits(1.5, { ...bounds, integer: false })).toBe(true);
  });
});

describe('the parts of a resource a sheet stores', () => {
  it('are its current value, its maximum when the package gives none, and its temporary points when it has them', () => {
    expect([...packageResourceStores({})]).toEqual(['current', 'maximum']);
    expect([...packageResourceStores({ max: 0 })]).toEqual(['current']);
    expect([...packageResourceStores({ max: { formula: '1' }, temporary: false })]).toEqual(['current']);
    expect([...packageResourceStores({ temporary: true })]).toEqual(['current', 'maximum', 'temporary']);
    expect([...packageResourceStores({ max: 3, temporary: true })]).toEqual(['current', 'temporary']);
  });

  it('are parts of a resource, every one', () => {
    for (const part of packageResourceStores({ temporary: true })) expect(PACKAGE_RESOURCE_PARTS).toContain(part);
  });
});

describe('the parts of a resource a formula or a roll may read', () => {
  it('are its current value, its maximum however it is given, and its temporary points when it has them', () => {
    expect([...PACKAGE_RESOURCE_PARTS]).toEqual(['current', 'maximum', 'temporary']);
    expect([...packageResourceReads({})]).toEqual(['current', 'maximum']);
    expect([...packageResourceReads({ max: 0 })]).toEqual(['current', 'maximum']);
    expect([...packageResourceReads({ max: { formula: '1' }, temporary: false })]).toEqual(['current', 'maximum']);
    expect([...packageResourceReads({ temporary: true })]).toEqual(['current', 'maximum', 'temporary']);
    expect([...packageResourceReads({ max: 3, temporary: true })]).toEqual(['current', 'maximum', 'temporary']);
  });
});

describe('the placeholders of a roll\'s dice', () => {
  it('are each name written in braces, once each, in the order written', () => {
    expect(dicePlaceholders('1d20 + {grit} - {stamina.current} + {grit}')).toEqual(['grit', 'stamina.current']);
    expect(dicePlaceholders('1d100')).toEqual([]);
    // Whatever is between two braces with no brace inside, for the package reader to judge.
    expect(dicePlaceholders('1d6 + { Grit } + {} + {{a}}')).toEqual([' Grit ', '', 'a']);
  });

  it('each stand as a number added, a number of dice or the size of a die', () => {
    const uses = (source: string) => dicePlaceholderUses(source)?.map((each) => each.use);
    expect(uses('1d20 + {grit}')).toEqual(['number']);
    expect(uses('{rating}d6kh1')).toEqual(['count']);
    expect(uses('{rating}D6')).toEqual(['count']);
    expect(uses('1d{die}')).toEqual(['size']);
    expect(uses('d{die} + {grit}')).toEqual(['size', 'number']);
    expect(uses('{n}d{die}')).toEqual(['count', 'size']);
    expect(uses('{n}d6 + {n}')).toEqual(['count', 'number']);
    expect(uses('{n}d%')).toEqual(['count']);
    expect(uses('1d20 - {extra}d6')).toEqual(['count']);
    expect(uses('1d100')).toEqual([]);
    expect(dicePlaceholderUses('{n}d{die} + {stamina.current}')).toEqual([
      { placeholder: 'n', use: 'count' }, { placeholder: 'die', use: 'size' }, { placeholder: 'stamina.current', use: 'number' },
    ]);
  });

  it('stand nowhere where anything else touches one, and the text then has no uses', () => {
    for (const source of [
      '{a}{b}d6', '2{a}d6', '{a}2d6', '1d6{a}', '4d6kh{a}', '{a}dl1', '1d6 + 1{haul}', '1d6 + {haul}{haul}', 'd{a}d6', 'kd{a}',
      '{n}d{die}kh1', '1d{die}6', '{a}d', '{a}dd6', '1d20 + {grit}x', 'x{grit}',
    ]) {
      expect([source, dicePlaceholderUses(source)]).toEqual([source, null]);
    }
  });

  it('stand nowhere where a comparison, a percent sign or anything else but an operator is next to one, past spaces', () => {
    for (const source of [
      '6d6>={a}', '6d6<={n}', '6d6={n}', '6d6>{n}', '6d6<{n}', '1d%{n}', '{a}>=6d6', '{n}<=3', '{n}=3', '{n}>1d6', '{n}%',
      '6d6 >= {a}', '6d6 <= {n}', '6d6 = {n}', '{a} >= 6d6', '6d6>=-{a}', '6d6 >= + {a}', '{a} - <= 3', '5<={n}d6', '5 >= {n}d6',
      '1d{die}>=3', '1d{die} <= 3', '1d% {n}', '1d20 {n}', '{n} d6', '1d6 + {n} 2',
    ]) {
      expect([source, dicePlaceholderUses(source)]).toEqual([source, null]);
    }
  });

  // A count of successes writes a comma between its faces and an x before a
  // face counted twice; a placeholder reached from either across spaces and
  // a sign would be read into the count.
  it('stand nowhere where a count\'s comma or x is next to one, past spaces and a sign', () => {
    for (const source of [
      '6d6=2,{f}', '6d6=2,-{f}', '6d6=2, + {f}', '6d6={f},2', '6d6=-{f},2', '6d6=6x{n}', '6d6=6x-{n}', '6d6=6X + {n}', '{a}x2', '{a} - x2',
      '{a} + X2', '{a}d6=6x{n}',
    ]) {
      expect([source, dicePlaceholderUses(source)]).toEqual([source, null]);
    }
  });

  it('stand as a number of dice before a count, and as a number added beside a whole count', () => {
    const uses = (source: string) => dicePlaceholderUses(source)?.map((each) => each.use);
    expect(uses('{n}d6>=5')).toEqual(['count']);
    expect(uses('{n}d6=2,4,6x2')).toEqual(['count']);
    expect(uses('1d20 + {n}d6<=2 - {m}')).toEqual(['count', 'number']);
    expect(uses('6d6=2,4 + {a}')).toEqual(['number']);
    expect(uses('6d6=6x2 - {a}')).toEqual(['number']);
    expect(uses('{a} * 6d6=1,2')).toEqual(['number']);
  });

  it('stand as a number added beside an operator or the text\'s edge, past spaces and signs that lead to no comparison', () => {
    const uses = (source: string) => dicePlaceholderUses(source)?.map((each) => each.use);
    expect(uses('1d% + {n}')).toEqual(['number']);
    expect(uses('{a} * -{b}')).toEqual(['number', 'number']);
    expect(uses('- {a}')).toEqual(['number']);
    expect(uses('6d6 - {a} / 2')).toEqual(['number']);
    expect(uses('  {a}  ')).toEqual(['number']);
    expect(uses('1d20 + {n}d6')).toEqual(['count']);
  });

  it('are each written over with the text given for how it stands', () => {
    const asChecked = (use: DicePlaceholderUse) => (use === 'number' ? '0' : '1');
    expect(diceWithUses('1d20 + {grit} - {stamina.current}', asChecked)).toBe('1d20 + 0 - 0');
    expect(diceWithUses('{n}d{die} + {grit}', asChecked)).toBe('1d1 + 0');
    expect(diceWithUses('1d20 / {n}d6', (use) => (use === 'count' ? '0' : '1'))).toBe('1d20 / 0d6');
    expect(diceWithUses('1d100', asChecked)).toBe('1d100');
  });

  it('are read without delay in a text of 200 characters built to make a pattern go back over itself', () => {
    const texts = [
      '{a}'.repeat(66), '{a}d'.repeat(50), 'd{a}'.repeat(50), '{'.repeat(200), '}'.repeat(200), '{a'.repeat(100), 'a}'.repeat(100),
      `{${'a'.repeat(198)}`, `+${' '.repeat(198)}{`, '+ '.repeat(100), '{}'.repeat(100), `${'{n}d{d}+'.repeat(25)}`,
      '{a} '.repeat(50), '{a}-'.repeat(50), `{a}${'- '.repeat(97)}{a}`, `{a}${' '.repeat(194)}{a}`,
    ];
    for (const text of texts) expect(text.length).toBeLessThanOrEqual(200);
    const started = Date.now();
    for (let round = 0; round < 200; round++) {
      for (const text of texts) {
        dicePlaceholderUses(text);
        diceWithUses(text, () => '1');
        diceWithValues(text, () => -3);
        diceFilled(text, () => 2);
      }
    }
    expect(Date.now() - started).toBeLessThan(timeBudget(500));
  });

  it('are each written over with the number given for it', () => {
    const numbers = new Map([['grit', 41], ['stamina.current', 4]]);
    expect(diceWithValues('1d20 + {grit} - {stamina.current} + {grit}', (name) => numbers.get(name) ?? 0)).toBe('1d20 + 41 - 4 + 41');
    expect(diceWithValues('1d6 + {missing}', () => 0)).toBe('1d6 + 0');
  });

  it('write a number below zero after a sign as the other sign and the number', () => {
    const numbers = new Map([['low', -3], ['grit', 41]]);
    const valueOf = (name: string) => numbers.get(name) ?? 0;
    expect(diceWithValues('1d10 + {low}', valueOf)).toBe('1d10 - 3');
    expect(diceWithValues('1d10 - {low}', valueOf)).toBe('1d10 + 3');
    expect(diceWithValues('1d10+{low}', valueOf)).toBe('1d10-3');
    expect(diceWithValues('1d20 + {grit} + {low} - {low}', valueOf)).toBe('1d20 + 41 - 3 + 3');
    // With no sign before it, the number keeps its own.
    expect(diceWithValues('{low} + 1d10', valueOf)).toBe('-3 + 1d10');
    expect(diceWithValues('2 * {low} + 1d6', valueOf)).toBe('2 * -3 + 1d6');
  });

  it('write a number of dice below zero as 0, never as a subtraction, and a die size as it is', () => {
    expect(diceWithValues('1d20 + {n}d6', () => -2)).toBe('1d20 + 0d6');
    expect(diceWithValues('1d20 - {n}d6', () => -2)).toBe('1d20 - 0d6');
    expect(diceWithValues('{n}d6 + {grit}', (name) => (name === 'n' ? 2 : -3))).toBe('2d6 - 3');
    expect(diceWithValues('1d{die}', () => 0)).toBe('1d0');
  });

  it('roll the same total with a number below zero written either way', () => {
    const valueOf = () => -3;
    for (const source of ['10 + {low}', '10 - {low}', '10 + {low} * 2', '10 - {low} / 2', '7 + {low} / 2', '{low} + 10', '10 * - {low}', '10 * + {low}', '1 - {low} - {low}']) {
      const tidied = diceWithValues(source, valueOf);
      expect(tidied).not.toContain('{');
      expect(rollDice(tidied).total).toBe(rollDice(source.replace(/\{low\}/g, '-3')).total);
    }
  });
});

describe('a roll\'s dice filled from the sheet', () => {
  const filled = (source: string, numbers: Record<string, number | null>) =>
    diceFilled(source, (name) => (Object.prototype.hasOwnProperty.call(numbers, name) ? numbers[name] : null));

  it('take a number of dice from the sheet, as 0 where it is 0 or below', () => {
    expect(filled('{r}d6kh1', { r: 3 })).toBe('3d6kh1');
    expect(filled('{r}d6kh1', { r: 0 })).toBe('0d6kh1');
    expect(filled('{r}d6kh1', { r: -2 })).toBe('0d6kh1');
    expect(rollDice('0d6kh1').total).toBe(0);
  });

  it('write a number of dice past what the roller takes as it is, for the roller to refuse', () => {
    expect(filled('{r}d6kh1', { r: 101 })).toBe('101d6kh1');
    expect(() => rollDice('101d6kh1')).toThrow();
  });

  it('come to nothing where a placeholder has no number', () => {
    expect(filled('{r}d6kh1', {})).toBeNull();
    expect(filled('{r}d6kh1', { r: null })).toBeNull();
    expect(filled('{n}d{die}', { n: 2 })).toBeNull();
  });

  it('never take a number of dice away', () => {
    expect(filled('1d20 + {n}d6', { n: -2 })).toBe('1d20 + 0d6');
    expect(filled('1d20 - {n}d6', { n: 2 })).toBe('1d20 - 2d6');
    expect(filled('{n}d6 + {grit}', { n: 2, grit: -3 })).toBe('2d6 - 3');
  });

  it('take the size of a die from the sheet, and come to nothing where it is below 1', () => {
    expect(filled('1d{die}', { die: 8 })).toBe('1d8');
    expect(filled('d{die}', { die: 1 })).toBe('d1');
    expect(filled('{n}d{die}', { n: 3, die: 10 })).toBe('3d10');
    expect(filled('1d{die}', { die: 0 })).toBeNull();
    expect(filled('1d{die}', { die: -4 })).toBeNull();
    expect(filled('1d{die} + {die}', { die: 0 })).toBeNull();
    // Past the roller's largest die it is written as it is, for the roller to refuse.
    expect(filled('1d{die}', { die: 1001 })).toBe('1d1001');
    expect(() => rollDice('1d1001')).toThrow();
  });

  it('come to nothing where a placeholder stands where none may', () => {
    expect(filled('2{r}d6', { r: 3 })).toBeNull();
    expect(filled('1d6 + {r}{r}', { r: 3 })).toBeNull();
  });
});

describe('a roll\'s dice, or its zeroPool, filled from the sheet', () => {
  const filled = (roll: { dice: string; zeroPool?: string }, numbers: Record<string, number | null>) =>
    rollFilled(roll, (name) => (Object.prototype.hasOwnProperty.call(numbers, name) ? numbers[name] : null));
  const pool = { dice: '{r}d6kh1', zeroPool: '2d6kl1' };

  it('roll the zeroPool where the number of dice comes to 0 or below, and the dice otherwise', () => {
    expect(filled(pool, { r: 0 })).toBe('2d6kl1');
    expect(filled(pool, { r: -1 })).toBe('2d6kl1');
    expect(filled(pool, { r: 1 })).toBe('1d6kh1');
  });

  it('roll the zeroPool only where every number of dice comes to 0 or below', () => {
    const two = { dice: '{a}d6 + {b}d6', zeroPool: '2d6kl1' };
    expect(filled(two, { a: 0, b: 0 })).toBe('2d6kl1');
    expect(filled(two, { a: 0, b: 2 })).toBe('0d6 + 2d6');
    expect(filled(two, { a: 3, b: -1 })).toBe('3d6 + 0d6');
  });

  it('fill the zeroPool\'s own placeholders, and come to nothing where one has no number', () => {
    const added = { dice: '{r}d6kh1', zeroPool: '2d6kl1 + {edge}' };
    expect(filled(added, { r: 0, edge: -1 })).toBe('2d6kl1 - 1');
    expect(filled(added, { r: 0 })).toBeNull();
    // The dice are rolled, so the zeroPool's numbers are not needed.
    expect(filled(added, { r: 2 })).toBe('2d6kh1');
  });

  it('come to nothing where a number of dice has no number, or a placeholder of the dice stands where none may', () => {
    expect(filled(pool, {})).toBeNull();
    expect(filled(pool, { r: null })).toBeNull();
    expect(filled({ dice: '2{r}d6', zeroPool: '2d6kl1' }, { r: 0 })).toBeNull();
  });

  it('fill the dice as they are where the roll has no zeroPool', () => {
    expect(filled({ dice: '{r}d6kh1' }, { r: 0 })).toBe('0d6kh1');
    expect(filled({ dice: '1d20 + {grit}' }, { grit: 4 })).toBe('1d20 + 4');
  });

  it('never roll the zeroPool of dice with no number of dice from the sheet', () => {
    expect(filled({ dice: '1d20 + {grit}', zeroPool: '2d6kl1' }, { grit: 0 })).toBe('1d20 + 0');
    expect(filled({ dice: '1d{die}', zeroPool: '2d6kl1' }, { die: 6 })).toBe('1d6');
  });

  it('give a zeroPool the roller takes', () => {
    expect(rollDice(filled(pool, { r: 0 }) ?? '').rolls[0]).toMatchObject({ type: 'dice', count: 2, sides: 6 });
    expect(rollDice(filled(pool, { r: 0 }) ?? '').rolls[0].kept).toHaveLength(1);
  });
});

describe('a resource that may go below zero', () => {
  const sheetWith = (belowZero: boolean): SystemPackage => pkg([
    group('wear', [{ id: 'stamina', label: 'Stamina', type: 'resource', max: 10, belowZero }, computed('left', 'stamina.current')]),
  ], { table: { hitPoints: 'stamina' } });

  it('holds a current value below zero where it says belowZero, and its hit points then do not stop at 0', () => {
    expect(packageResourcePartBounds({ belowZero: true }, 'current')).toEqual({ min: -PACKAGE_SHEET_NUMBER_MAX, max: PACKAGE_SHEET_NUMBER_MAX, integer: true });
    expect(packageResourcePartBounds({ belowZero: true }, 'maximum')).toBe(PACKAGE_RESOURCE_NUMBER);
    expect(packageResourcePartBounds({}, 'current')).toBe(PACKAGE_RESOURCE_NUMBER);
    const below = sheetWith(true);
    const stops = sheetWith(false);
    expect(built(below).compute({ stamina: { current: -3 } }).get('left')).toBe(-3);
    expect(built(stops).compute({ stamina: { current: -3 } }).get('left')).toBeNull();
    expect(packageHitPoints(below, built(below)).hitPoints).toEqual({ field: 'stamina', temporary: false, stopsAtZero: false });
    expect(packageHitPoints(stops, built(stops)).hitPoints).toEqual({ field: 'stamina', temporary: false, stopsAtZero: true });
  });
});

describe('a resource that starts empty', () => {
  const sheetWith = (starts: 'full' | 'empty' | undefined): SystemPackage => pkg([
    group('wear', [{ id: 'strain', label: 'Strain', type: 'resource', max: 10, ...(starts === undefined ? {} : { starts }) }, computed('left', 'strain.current')]),
  ]);

  it('reads a current value nothing wrote as 0, where a resource that starts full reads its maximum', () => {
    expect(built(sheetWith('empty')).compute({}).get('left')).toBe(0);
    expect(built(sheetWith('empty')).placeholder('strain.current', { strain: {} })).toBe(0);
    expect(built(sheetWith('empty')).compute({ strain: { current: 4 } }).get('left')).toBe(4);
    expect(built(sheetWith('full')).compute({}).get('left')).toBe(10);
    expect(built(sheetWith(undefined)).compute({}).get('left')).toBe(10);
  });
});

describe('a number that goes back after a roll', () => {
  const reset = (id: string, more: Partial<Extract<PackageField, { type: 'number' }>> = {}): PackageField => number(id, { min: 0, max: 9, afterRoll: 'reset', ...more });

  /**
   * Two numbers that go back after a roll, Extra (to 0) and Help (to its
   * default, 1), read by rolls of every kind: directly in the dice, through
   * a computed field, a target, a zeroPool, a resource's maximum and a
   * computed column, and a row's second roll that reads neither.
   */
  const pooled = (): SystemPackage => pkg([
    group('stats', [
      reset('extra'),
      number('rating', { min: 0, max: 4, roll: { dice: '{rating}d6kh1 + {extra}d6' } }),
      reset('help', { default: 1 }),
      computed('pool', 'rating + extra', { roll: { dice: '{pool}d6kh1' } }),
      number('plain', { roll: { dice: '1d20 + {plain}', target: 'plain + 10' } }),
      number('aim', { roll: { dice: '1d20', target: 'aim + help' } }),
      number('last', { roll: { dice: '{last}d6kh1', zeroPool: '2d6kl1 + {help}' } }),
      number('hold', { roll: { dice: '1d20 + {grip.current}' } }),
      number('both', { roll: { dice: '{pool}d6 + {help}' } }),
    ]),
    { id: 'grip', type: 'resource', title: 'Grip', max: { formula: 'extra + 5' } },
    {
      id: 'skills', type: 'table', title: 'Skills', rows: 'fixed',
      columns: [
        { id: 'skill', label: 'Skill', type: 'label' },
        { id: 'rank', label: 'Rank', type: 'number', min: 0, max: 4 },
        { id: 'total', label: 'Total', type: 'computed', formula: 'rank + extra' },
        { id: 'twice', label: 'Twice', type: 'computed', formula: 'total * 2' },
      ],
      fixedRows: [{ id: 'climb', labels: { skill: 'Climb' } }],
      rowRolls: [{ dice: '{twice}d6kh1', label: 'Pool' }, { dice: '1d20 + {rank}', label: 'Plain' }, { dice: '1d20', target: 'rank + help', label: 'Aimed' }],
    },
  ]);

  const fields = (sheet: PackageSheet, part: string, at?: number): string[] => sheet.resets(part, at).map((each) => each.field);

  it('names a field the roll\'s dice read directly, with the value it goes back to: its default, or 0', () => {
    const sheet = built(pooled());
    expect(sheet.resets('rating')).toEqual([{ field: 'extra', value: 0 }]);
    expect(sheet.resets('last')).toEqual([{ field: 'help', value: 1 }]);
  });

  it('names a field read through a computed field, a resource\'s maximum and a computed column that reads another', () => {
    const sheet = built(pooled());
    expect(fields(sheet, 'pool')).toEqual(['extra']);
    expect(fields(sheet, 'hold')).toEqual(['extra']);
    expect(fields(sheet, 'skills', 0)).toEqual(['extra']);
  });

  it('names a field read by a target, and by a zeroPool', () => {
    const sheet = built(pooled());
    expect(fields(sheet, 'aim')).toEqual(['help']);
    expect(fields(sheet, 'last')).toEqual(['help']);
    expect(fields(sheet, 'skills', 2)).toEqual(['help']);
  });

  it('names each field once, in the order the package lists them, however the roll reads them', () => {
    expect(fields(built(pooled()), 'both')).toEqual(['extra', 'help']);
  });

  it('names none for a roll that reads none, and only the rolls of a row that read one', () => {
    const sheet = built(pooled());
    expect(sheet.resets('plain')).toEqual([]);
    expect(fields(sheet, 'skills', 1)).toEqual([]);
    expect(fields(sheet, 'skills')).toEqual(['extra']);
  });

  it('reads a column of the row before a field of the same id, as the roll does', () => {
    const shadowed = pkg([
      group('stats', [reset('extra')]),
      {
        id: 'odd', type: 'table', title: 'Odd', rows: 'free',
        columns: [{ id: 'extra', label: 'Extra', type: 'number' }, { id: 'more', label: 'More', type: 'computed', formula: 'extra + 1' }],
        rowRolls: [{ dice: '{extra}d6', label: 'Column' }, { dice: '{more}d6', label: 'Worked' }],
      },
    ]);
    const sheet = built(shadowed);
    expect([fields(sheet, 'odd', 0), fields(sheet, 'odd', 1)]).toEqual([[], []]);
    // The roll reads the row's column, as the reset does.
    expect(sheet.over({ extra: 4, odd: [{ id: 'a', extra: 2 }] }).placeholder('extra', { table: 'odd', row: 'a' })).toBe(2);
  });

  it('takes the first part of an id, as a formula does: a second field of the id that goes back is none', () => {
    const sheet = built(pkg([group('stats', [number('extra', { roll: { dice: '1d20 + {extra}' } }), reset('extra')])]));
    expect(sheet.resets('extra')).toEqual([]);
  });

  it('names none for a part or a place that has no roll, and for what is no part or place', () => {
    const sheet = built(pooled());
    for (const [part, at] of [['extra', 0], ['help', 0], ['skills', 3], ['skills', -1], ['skills', 0.5], ['nothing', 0], ['constructor', 0], ['__proto__', 0]] as const) {
      expect(sheet.resets(part, at)).toEqual([]);
    }
  });

  it('names none in a package with no number that goes back', () => {
    const sheet = built(pkg([group('stats', [number('rating', { roll: { dice: '{rating}d6kh1' } })])]));
    expect(sheet.resets('rating')).toEqual([]);
  });

  it('answers the same list each time it is asked', () => {
    const sheet = built(pooled());
    expect(sheet.resets('both')).toBe(sheet.resets('both'));
    expect(Object.isFrozen(sheet.resets('both'))).toBe(true);
  });

  /**
   * Boxes of numbers that go back after a roll left empty, as on a sheet
   * made before the package gave it them: Extra, with no default, and Help,
   * with a default of 2, beside Rating, an ordinary number with a default.
   */
  const emptyBoxes = (initiative: 'field' | 'roll' = 'roll'): SystemPackage => pkg([
    group('stats', [
      reset('extra'),
      reset('help', { default: 2 }),
      number('rating', { min: 0, max: 4, default: 3 }),
      computed('pool', 'rating + extra + help', { roll: { dice: '{pool}d6kh1' } }),
      number('heave', { roll: { dice: '{extra}d6kh1', zeroPool: '2d6kl1 + {help}', target: 'help + extra + 10' } }),
    ]),
    {
      id: 'skills', type: 'table', title: 'Skills', rows: 'fixed',
      columns: [
        { id: 'skill', label: 'Skill', type: 'label' },
        { id: 'rank', label: 'Rank', type: 'number', min: 0, max: 4 },
        { id: 'total', label: 'Total', type: 'computed', formula: 'rank + extra + help' },
      ],
      fixedRows: [{ id: 'climb', labels: { skill: 'Climb' } }],
      rowRoll: { dice: '{total}d6kh1 + {help}' },
    },
  ], { table: { initiative: initiative === 'field' ? { kind: 'field', field: 'help' } : { kind: 'roll', expression: '1d20 + {extra} + {help}' } } });

  it('reads an empty box as its starting value, its default or 0, absent or null alike', () => {
    for (const data of [{}, { extra: null, help: null }]) {
      const values = built(emptyBoxes()).over(data);
      expect([values.value('extra'), values.value('help')]).toEqual([0, 2]);
      expect([values.placeholder('extra'), values.placeholder('help')]).toEqual([0, 2]);
    }
  });

  it('reads a number a box holds as it is, and a value that is no number as none', () => {
    const values = built(emptyBoxes()).over({ extra: 3, help: 0 });
    expect([values.value('extra'), values.value('help')]).toEqual([3, 0]);
    expect(built(emptyBoxes()).over({ extra: 'two', help: 12 }).value('extra')).toBeNull();
    expect(built(emptyBoxes()).over({ extra: 'two', help: 12 }).value('help')).toBeNull();
  });

  it('leaves an empty box of an ordinary number empty, whatever its default', () => {
    const values = built(emptyBoxes()).over({});
    expect(values.value('rating')).toBeNull();
    expect(values.computed.get('pool')).toBeNull();
  });

  it('reads the starting value through a computed field and a computed column', () => {
    const values = built(emptyBoxes()).over({ rating: 1, skills: { climb: { rank: 1 } } });
    expect(values.computed.get('pool')).toBe(3);
    expect(values.cell('skills', 'climb', 'total')).toBe(3);
  });

  it('fills a roll\'s dice, its zeroPool and its target with the starting value', () => {
    const values = built(emptyBoxes()).over({ rating: 1, skills: { climb: { rank: 1 } } });
    expect(diceFilled('{pool}d6kh1', (name) => values.placeholder(name))).toBe('3d6kh1');
    expect(diceFilled('{total}d6kh1 + {help}', (name) => values.placeholder(name, { table: 'skills', row: 'climb' }))).toBe('3d6kh1 + 2');
    expect(rollFilled({ dice: '{extra}d6kh1', zeroPool: '2d6kl1 + {help}' }, (name) => values.placeholder(name))).toBe('2d6kl1 + 2');
    expect(values.rollTarget('heave')).toBe(12);
  });

  it('gives initiative the starting value, as a roll and as a field', () => {
    const rolled = emptyBoxes('roll');
    expect(packageInitiative(rolled, built(rolled))({})).toEqual({ kind: 'roll', expression: '1d20 + 0 + 2', label: '1d20 + 0 + 2' });
    const fixed = emptyBoxes('field');
    expect(packageInitiative(fixed, built(fixed))({})).toEqual({ kind: 'fixed', value: 2, label: 'help 2' });
  });

  // Measured at about 30 ms; the bound leaves room for a loaded machine.
  const READ_MS = 500;

  it(`finds them for the most a package can hold within ${READ_MS} ms: 500 numbers that go back, a chain of 500 computed fields reading them, a roll on each`, () => {
    const NUMBERS = 500;
    const READS = 47;
    const numbers = Array.from({ length: NUMBERS }, (_, index) => reset(`n${index}`));
    const reads = (index: number): string => Array.from({ length: READS }, (_, at) => `n${(index * READS + at) % NUMBERS}`).join(' + ');
    const worked = Array.from({ length: NUMBERS - 1 }, (_, index) => computed(
      `c${index}`,
      `${index > 0 ? `c${index - 1}` : 'n0'} + ${reads(index)}`,
      { roll: { dice: `{c${index}}d6kh1`, target: reads(index + 1) } },
    ));
    const definition = pkg([group('numbers', numbers), group('worked', worked)]);
    expect(NUMBERS + worked.length + 1).toBe(1000);
    // A computed field's formula: the field before it and 47 numbers, with a plus between each.
    expect(2 * READS + 1).toBeLessThanOrEqual(FORMULA_LIMITS.tokens);
    built(definition);
    const started = Date.now();
    const sheet = built(definition);
    const last = sheet.resets(`c${NUMBERS - 2}`);
    expect(Date.now() - started).toBeLessThan(timeBudget(READ_MS));
    expect(last).toHaveLength(NUMBERS);
    expect(last.map((each) => each.field)).toEqual(numbers.map((field) => field.id));
    expect(sheet.resets('c0').length).toBe(READS * 2);
  });
});

describe('a checkbox nobody has ticked or unticked', () => {
  const trained: PackageColumn = { id: 'trained', label: 'Trained', type: 'boolean' };
  const skills = (rows: 'fixed' | 'free'): SystemPackage => {
    const stats = group('stats', [
      number('grit', { min: 1, max: 99 }),
      { id: 'veteran', label: 'Veteran', type: 'boolean' },
      computed('reach', 'if(veteran, grit, 1)', { roll: { dice: '1d20 + {reach}', target: 'if(veteran, grit, 2)' } }),
    ]);
    const table: PackageTableSection = {
      id: 'skills', type: 'table', title: 'Skills', rows,
      columns: [
        rows === 'fixed' ? { id: 'skill', label: 'Skill', type: 'label' } : { id: 'skill', label: 'Skill', type: 'text' },
        { id: 'bonus', label: 'Bonus', type: 'number' },
        trained,
        { id: 'total', label: 'Total', type: 'computed', formula: 'if(trained, bonus + 2, bonus)' },
      ],
      ...(rows === 'fixed' ? { fixedRows: [{ id: 'climb', labels: { skill: 'Climb' } }] } : {}),
      rowRoll: { dice: '1d20 + {total}' },
    };
    // Only a table with fixed rows has cells a formula outside it may name.
    return pkg(rows === 'fixed' ? [stats, table, group('more', [computed('climb_trained', 'if(skills.climb.trained, 1, 0)')])] : [stats, table]);
  };

  it('reads as unticked in a worked-out column, in a table with fixed rows and in one with free rows', () => {
    expect(built(skills('fixed')).over({ grit: 47, skills: { climb: { bonus: 5 } } }).cell('skills', 'climb', 'total')).toBe(5);
    expect(built(skills('free')).over({ grit: 47, skills: [{ id: 'climb', bonus: 5 }] }).cell('skills', 'climb', 'total')).toBe(5);
    expect(built(skills('free')).over({ grit: 47, skills: [{ id: 'climb', bonus: 5, trained: null }] }).cell('skills', 'climb', 'total')).toBe(5);
  });

  it('reads as it is stored once it is ticked or unticked', () => {
    const made = built(skills('free'));
    expect(made.over({ skills: [{ id: 'climb', bonus: 5, trained: true }] }).cell('skills', 'climb', 'total')).toBe(7);
    expect(made.over({ skills: [{ id: 'climb', bonus: 5, trained: false }] }).cell('skills', 'climb', 'total')).toBe(5);
  });

  it('reads as unticked as a field, in a computed field, a roll\'s target and a value read by its reference', () => {
    const made = built(skills('free'));
    expect(made.compute({ grit: 47 }).get('reach')).toBe(1);
    expect(made.rollTarget('reach', { grit: 47 })).toBe(2);
    expect(made.value('veteran', { grit: 47 })).toBe(false);
    expect(made.value('veteran', { grit: 47, veteran: null })).toBe(false);
  });

  it('reads as unticked in a cell a formula names, even for a fixed row the sheet holds nothing for', () => {
    const made = built(skills('fixed'));
    expect(made.compute({ grit: 47 }).get('climb_trained')).toBe(0);
    expect(made.compute({ grit: 47, skills: { climb: { trained: true } } }).get('climb_trained')).toBe(1);
  });

  it('has no answer where something other than true or false is stored', () => {
    const made = built(skills('free'));
    expect(made.compute({ grit: 47, veteran: 1 }).get('reach')).toBeNull();
    expect(made.over({ skills: [{ id: 'climb', bonus: 5, trained: 'yes' }] }).cell('skills', 'climb', 'total')).toBeNull();
  });

  it('leaves a number that is not written with no answer', () => {
    expect(built(skills('free')).over({ skills: [{ id: 'climb', trained: true }] }).cell('skills', 'climb', 'total')).toBeNull();
  });
});

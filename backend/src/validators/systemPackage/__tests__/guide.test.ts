import fs from 'fs';
import path from 'path';
import { PACKAGE_LONGEST_LIST, PACKAGE_WIDEST_OBJECT, readSystemPackage } from '../read';
import {
  PACKAGE_CREATURE_LISTS, PACKAGE_DICE_CHECKS, PACKAGE_PIECES, PACKAGE_RESERVED_IDS, PACKAGE_RESERVED_PACKAGE_IDS, PACKAGE_RESOURCE_PARTS, PACKAGE_SHAPES, PACKAGE_TINTS,
  SCHEMA_REASONS, SystemPackageSchema,
} from '../schema';
import { countsSuccesses, parseDiceExpression, rollDice } from '../../../utils/dice-parser';
import * as limits from '../../game-systems/sheetLimits';
import { JSON_DEPTH_MAX } from '../../../utils/jsonDepth';
import { TOKEN_LIMITS } from '../../tokenLimits';
import { STAT_BLOCK_LIMITS } from '../../statBlockLimits';
import { FORMULA_LIMITS, FORMULA_WORDS, parseFormula, type FormulaValue } from '../../../utils/formula';
import { checkFormulas } from '../formulas';
import { diceFilled, dicePlaceholderUses, rollFilled } from '../../../utils/rules/packageSheet';
import { sheetSchemaOf } from '../../../game-systems/packageSchema';
import { packageEntry } from '../../../game-systems/packageEntry';
import { bytesOf, exampleCopy, push, put } from '../__fixtures__/refused/cases';
import { parseJsonExactly } from '../../../utils/jsonExact';
import type { JsonValue } from '../canonical';
import { SHAPE_REASONS } from '../reasons';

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

  describe('on recipes and what a package cannot do yet', () => {
    /** The guide's first package, with `sections` added after its own. */
    const firstWith = (sections: JsonValue[]): Buffer => {
      const printed = /```json\n([\s\S]*?)\n```/.exec(section('## A first look'));
      if (!printed) throw new Error('the guide prints no first package');
      const pkg = JSON.parse(printed[1]) as { sheet: { sections: JsonValue[] } };
      pkg.sheet.sections.push(...sections);
      return Buffer.from(JSON.stringify(pkg), 'utf8');
    };

    const recipes = (): Map<string, string> => {
      const text = section('## Recipes');
      return new Map([...text.matchAll(/\n### (.+)\n[\s\S]*?```json\n([\s\S]*?)\n```/g)].map((match) => [match[1], match[2]] as const));
    };

    it('prints eight recipes, each sections the reader accepts pasted into the first package', () => {
      expect([...recipes().keys()]).toEqual([
        'A d20 skill list', 'A skill list with worked-out totals', 'A percentile skill list', 'A weapon list that rolls to hit and for damage', 'A 2d6 move',
        'A pool read by its highest die', 'A pool that counts successes', 'A pool that counts some faces',
      ]);
      expect(section('## Recipes')).toContain('Eight common shapes, each ready to paste');
      for (const [name, printed] of recipes()) {
        const read = readSystemPackage(firstWith(JSON.parse(`[${printed}]`) as JsonValue[]));
        expect([name, read.ok ? [] : read.issues]).toEqual([name, []]);
      }
    });

    it('works the 2d6 move out as it says: bruises start at 0, and a stat below zero is taken off', () => {
      const read = readSystemPackage(firstWith(JSON.parse(`[${recipes().get('A 2d6 move') ?? ''}]`) as JsonValue[]));
      if (!read.ok) throw new Error('refused');
      const formulas = checkFormulas(read.definition);
      if (!formulas.ok) throw new Error('formulas refused');
      expect(formulas.sheet.compute({ nerve: 2 }).get('push')).toBe(2);
      expect(formulas.sheet.compute({ nerve: 2, bruises: { current: 3 } }).get('push')).toBe(-1);
      expect(section('### A 2d6 move')).toContain('With Nerve at -1, **Face danger** rolls `2d6 - 1`.');
      expect(diceFilled('2d6 + {nerve}', () => -1)).toBe('2d6 - 1');
    });

    /** A recipe's sections, read as JSON. */
    const recipeSections = (heading: string): JsonValue[] => {
      const parsed = parseJsonExactly(`[${recipes().get(heading) ?? ''}]`);
      if (!Array.isArray(parsed)) throw new Error(`${heading} is not a list of sections`);
      return parsed;
    };
    /** The rowRoll of a recipe that is one fixed table with a `pool` column from 0, read in the first package and pasted into the whole example. */
    const countingRoll = (heading: string) => {
      const sections = recipeSections(heading);
      // Its ids are none of the whole example's, so it pastes into that package too.
      const example = exampleCopy();
      push(example, 'sheet.sections', ...sections);
      expect(readSystemPackage(Buffer.from(JSON.stringify(example), 'utf8'))).toMatchObject({ ok: true });

      const read = readSystemPackage(firstWith(sections));
      if (!read.ok) throw new Error(`${heading} is refused: ${JSON.stringify(read.issues)}`);
      const [table] = read.definition.sheet.sections.slice(-1);
      if (table.type !== 'table' || table.rowRoll === undefined) throw new Error(`${heading} is not a table with a rowRoll`);
      expect(table.rows).toBe('fixed');
      expect(table.columns.find((column) => column.id === 'pool')).toMatchObject({ type: 'number', min: 0 });
      return { roll: table.rowRoll, text: section(`### ${heading}`) };
    };
    /** A recipe's table with another rowRoll. */
    const withRowRoll = (heading: string, rowRoll: JsonValue): JsonValue[] => {
      const [table] = recipeSections(heading);
      if (table === null || typeof table !== 'object' || Array.isArray(table)) throw new Error(`${heading} is not a section`);
      return [{ ...table, rowRoll }];
    };
    /** The total of `rolled` with its dice showing `faces`, in order. */
    const totalShowing = (rolled: string, faces: number[]): number => {
      const random = jest.spyOn(Math, 'random');
      for (const face of faces) random.mockReturnValueOnce((face - 0.5) / 6);
      try {
        return rollDice(rolled).total;
      } finally {
        random.mockRestore();
      }
    };

    /** A recipe read in the first package, with its formulas. */
    const recipeRead = (heading: string) => {
      const sections = recipeSections(heading);
      const read = readSystemPackage(firstWith(sections));
      if (!read.ok) throw new Error(`${heading} is refused: ${JSON.stringify(read.issues)}`);
      const formulas = checkFormulas(read.definition);
      if (!formulas.ok) throw new Error(`${heading}'s formulas are refused`);
      const [table] = read.definition.sheet.sections.slice(-1);
      if (table.type !== 'table') throw new Error(`${heading} does not end with a table`);
      return { sections, definition: read.definition, sheet: formulas.sheet, table, text: section(`### ${heading}`) };
    };
    /** Whether `sections` paste into the whole example beside its own, sharing no id with it. */
    const pastesIntoExample = (sections: JsonValue[]): boolean => {
      const example = exampleCopy();
      push(example, 'sheet.sections', ...sections);
      return readSystemPackage(bytesOf(example)).ok;
    };

    it('works a skill\'s total out as it says: the training bonus added to a trained skill, and rolled', () => {
      const heading = 'A skill list with worked-out totals';
      const { sections, definition, sheet, table, text } = recipeRead(heading);
      // Its ids are none of the whole example's, so it pastes into that package too.
      expect(pastesIntoExample(sections)).toBe(true);
      expect(table.columns.find((column) => column.id === 'total')).toMatchObject({ type: 'computed' });
      const roll = table.rowRoll;
      if (roll === undefined) throw new Error('the recipe has no rowRoll');

      const sentence = /With a Training bonus of (\d+), (\w+) with a Bonus of (-?\d+) and Trained ticked has a Total of (-?\d+), and its button rolls `([^`]+)`\. Untick Trained and the Total is (-?\d+)\./.exec(text);
      if (!sentence) throw new Error('the recipe works no total out');
      const [, training, skill, bonus, total, rolled, unticked] = sentence;
      const row = skill.toLowerCase();
      const values = sheet.over({ proficiency: Number(training), skills: { [row]: { bonus: Number(bonus), trained: true } } });
      expect(values.cell('skills', row, 'total')).toBe(Number(total));
      expect(rollFilled(roll, (placeholder) => values.placeholder(placeholder, { table: 'skills', row }))).toBe(rolled);
      expect(parseDiceExpression(rolled)).toBe(true);
      expect(sheet.over({ proficiency: Number(training), skills: { [row]: { bonus: Number(bonus), trained: false } } }).cell('skills', row, 'total')).toBe(Number(unticked));
      // A row with no Bonus has no Total and no button.
      expect(text).toContain('a row\'s Total and its button appear once its Bonus has a number.');
      const empty = sheet.over({ proficiency: Number(training), skills: { [row]: { trained: true } } });
      expect(empty.cell('skills', row, 'total')).toBeNull();
      expect(rollFilled(roll, (placeholder) => empty.placeholder(placeholder, { table: 'skills', row }))).toBeNull();
      // The training bonus starts at its default on a new sheet.
      const entry = packageEntry(definition);
      expect(entry.ok && entry.entry.templates.get('blank').data.proficiency).toBe(Number(training));
      expect(section('### A d20 skill list')).toContain('For a total the sheet works out, see [A skill list with worked-out totals](#a-skill-list-with-worked-out-totals).');
    });

    it('rolls a weapon to hit and for damage as it says, each button on its own', () => {
      const heading = 'A weapon list that rolls to hit and for damage';
      const { table, sheet, text } = recipeRead(heading);
      expect(table.rows).toBe('free');
      const rolls = table.rowRolls ?? [];
      expect(rolls.map((roll) => roll.label)).toEqual(['Attack', 'Damage']);

      const sentence = /With a ([A-Za-z ]+) at an Attack of (-?\d+), Dice (\d+), Die (\d+) and Bonus (-?\d+), its \*\*Attack\*\* button rolls `([^`]+)` and its \*\*Damage\*\* button rolls `([^`]+)`\./.exec(text);
      if (!sentence) throw new Error('the recipe rolls no weapon');
      const [, weapon, attack, dice, die, bonus, toHit, damage] = sentence;
      const at = { table: 'weapons', row: 'row-1' };
      const values = sheet.over({ weapons: [{ id: 'row-1', weapon, attack: Number(attack), dice: Number(dice), die: Number(die), bonus: Number(bonus) }] });
      expect(rolls.map((roll) => rollFilled(roll, (placeholder) => values.placeholder(placeholder, at)))).toEqual([toHit, damage]);
      for (const rolled of [toHit, damage]) expect(parseDiceExpression(rolled)).toBe(true);
      // A row with an attack and no damage dice keeps the one button it can roll.
      expect(text).toContain('so a row with an Attack and no damage dice has only **Attack**.');
      const halfway = sheet.over({ weapons: [{ id: 'row-1', weapon, attack: Number(attack) }] });
      expect(rolls.map((roll) => rollFilled(roll, (placeholder) => halfway.placeholder(placeholder, at)))).toEqual([toHit, null]);
    });

    it('reads a pool by its highest die as it says: the rating and the extra dice, two dice keeping the lower at 0, the extra dice set back', () => {
      const heading = 'A pool read by its highest die';
      const { sections, definition, sheet, table, text } = recipeRead(heading);
      // Its ids are none of the whole example's, so it pastes into that package too.
      expect(pastesIntoExample(sections)).toBe(true);
      expect(table.rows).toBe('fixed');
      expect(table.columns.find((column) => column.id === 'rating')).toMatchObject({ type: 'number', min: 0 });
      expect(table.columns.find((column) => column.id === 'pool')).toMatchObject({ type: 'computed', formula: 'rating + added_dice' });
      const [group] = definition.sheet.sections.slice(-2);
      expect(group.type === 'group' && group.fields.find((field) => field.id === 'added_dice')).toMatchObject({ label: 'Extra dice', type: 'number', default: 0, afterRoll: 'reset' });
      const roll = table.rowRoll;
      expect(roll).toEqual({ dice: '{pool}d6kh1', zeroPool: '2d6kl1' });
      if (roll === undefined) throw new Error('the recipe has no rowRoll');

      const at = { table: 'ratings', row: 'sneak' };
      const sentences = [...text.matchAll(/With (\w+) at (\d+)(?: and Extra dice at (\d+)| and no extra dice)?, (?:its|the) button rolls `([^`]+)`/g)];
      expect(sentences.map((match) => [match[1], match[2], match[3], match[4]])).toEqual([['Sneak', '3', undefined, '3d6kh1'], ['Sneak', '0', undefined, '2d6kl1'], ['Sneak', '2', '1', '3d6kh1']]);
      for (const [, , rating, extra, rolled] of sentences) {
        const values = sheet.over({ added_dice: Number(extra ?? 0), ratings: { sneak: { rating: Number(rating) } } });
        expect(rollFilled(roll, (placeholder) => values.placeholder(placeholder, at))).toBe(rolled);
        expect(parseDiceExpression(rolled)).toBe(true);
      }
      expect(text).toContain('the highest die showing is the result');
      expect(text).toContain('and Extra dice is back at 0 for the next roll (see [A number that goes back after a roll](#a-number-that-goes-back-after-a-roll)).');
      expect(sheet.resets('ratings')).toEqual([{ field: 'added_dice', value: 0 }]);
      // An empty rating has no number, so the row has no button until one is written, 0 included; an empty Extra dice reads as its starting value.
      expect(text).toContain('A rating\'s button appears once a number is written in its box, 0 included. An empty Extra dice box counts as 0, its starting value, so a sheet made before the box was added rolls Sneak at 3 as `3d6kh1` too, and saves nothing after the roll.');
      const filled = (data: { [key: string]: JsonValue }) => {
        const values = sheet.over(data);
        return rollFilled(roll, (placeholder) => values.placeholder(placeholder, at));
      };
      expect(filled({ added_dice: 0, ratings: { sneak: {} } })).toBeNull();
      expect(filled({ ratings: { sneak: { rating: 3 } } })).toBe('3d6kh1');
      expect(filled({ added_dice: null, ratings: { sneak: { rating: 3 } } })).toBe('3d6kh1');
      expect(filled({ added_dice: 0, ratings: { sneak: { rating: 0 } } })).toBe('2d6kl1');
      const entry = packageEntry(definition);
      expect(entry.ok && entry.entry.templates.get('blank').data.added_dice).toBe(0);
    });

    it('counts the successes of a pool as it says: 5 or 6 on each die, an added success after the count, and none from no dice', () => {
      const heading = 'A pool that counts successes';
      const { roll, text } = countingRoll(heading);
      expect(roll).toEqual({ dice: '{pool}d6>=5' });
      expect(countsSuccesses(roll.dice)).toBe(true);

      const sentences = [...text.matchAll(/With (\w+) at (\d+), (?:its|the) button rolls `([^`]+)`/g)].map((match) => [match[1], match[2], match[3]]);
      expect(sentences).toEqual([['Forge', '4', '4d6>=5'], ['Forge', '0', '0d6>=5']]);
      for (const [, value, rolled] of sentences) {
        expect(rollFilled(roll, (placeholder) => (placeholder === 'pool' ? Number(value) : null))).toBe(rolled);
        expect(parseDiceExpression(rolled)).toBe(true);
      }
      expect(text).toContain('the total is how many of the four dice show 5 or 6');
      expect(totalShowing('4d6>=5', [5, 2, 6, 4])).toBe(2);
      expect(text).toContain('no dice, so no successes, and the total is 0');
      expect(rollDice('0d6>=5').total).toBe(0);
      expect(text).toContain('A craft\'s button appears once a number is written in its box, 0 included.');
      expect(rollFilled(roll, () => null)).toBeNull();

      const added = /with `"rowRoll": (\{ "dice": "\{pool\}d6>=5 \+ 1" \})` and Forge at 4, the button rolls `([^`]+)`, and the total is the dice that show 5 or 6, plus one\./.exec(text);
      if (!added) throw new Error('the recipe adds no success');
      const readAdded = readSystemPackage(firstWith(withRowRoll(heading, parseJsonExactly(added[1]))));
      if (!readAdded.ok) throw new Error(`the added success is refused: ${JSON.stringify(readAdded.issues)}`);
      const [addedTable] = readAdded.definition.sheet.sections.slice(-1);
      if (addedTable.type !== 'table' || addedTable.rowRoll === undefined) throw new Error('not a table');
      expect(rollFilled(addedTable.rowRoll, () => 4)).toBe(added[2]);
      expect(totalShowing(added[2], [5, 2, 6, 4])).toBe(3);

      expect(text).toContain('still lists a count whose number comes from the sheet, a face that takes a success away and a face that is rolled again');
      expect(section('## What a package cannot do yet')).toContain('| A count of successes whose number or faces come from the sheet, a face that takes a success away, or a face that is rolled again |');
    });

    it('counts some faces of a pool as it says: 2 and 4 once, 6 twice, a range refused', () => {
      const heading = 'A pool that counts some faces';
      const { roll, text } = countingRoll(heading);
      expect(roll).toEqual({ dice: '{pool}d6=2,4,6x2' });
      expect(countsSuccesses(roll.dice)).toBe(true);

      const sentence = /With (\w+) at (\d+), its button rolls `([^`]+)`\. Dice showing ([\d, and]+) count ([\d, and]+), so the total is (\d+)/.exec(text);
      if (!sentence) throw new Error('the recipe works no roll out');
      const [, name, value, rolled, shown, counted, total] = sentence;
      expect([name, value]).toEqual(['Ward', '5']);
      expect(rollFilled(roll, () => Number(value))).toBe(rolled);
      const numbers = (list: string) => list.split(/, | and /).map(Number);
      expect(numbers(shown)).toEqual([2, 6, 3, 4, 6]);
      expect(numbers(counted)).toEqual([1, 2, 0, 1, 2]);
      expect(totalShowing(rolled, numbers(shown))).toBe(Number(total));
      for (const face of [1, 2, 3, 4, 5, 6]) expect([face, totalShowing('1d6=2,4,6x2', [face])]).toEqual([face, [0, 1, 0, 1, 0, 2][face - 1]]);
      expect(text).toContain('With Ward at 0 the button rolls no dice, and the total is 0.');
      expect(rollFilled(roll, () => 0)).toBe('0d6=2,4,6x2');
      expect(rollDice('0d6=2,4,6x2').total).toBe(0);

      expect(text).toContain('A range such as `=4-6` is refused: a game that counts 4, 5 and 6 writes `{pool}d6=4,5,6`.');
      expect(readSystemPackage(firstWith(withRowRoll(heading, { dice: '{pool}d6=4-6' })))).toMatchObject({ ok: false });
      expect(() => parseDiceExpression('5d6=4-6')).toThrow();
      expect(readSystemPackage(firstWith(withRowRoll(heading, { dice: '{pool}d6=4,5,6' })))).toMatchObject({ ok: true });
      expect(text).toContain('still lists faces that come from the sheet and a face that takes a success away');

      // Extra dice as the pool read by its highest die has them, on this table.
      const line = /an \*\*Extra dice\*\* field with `"afterRoll": "reset"`, the `pool` column renamed `rating`, and a `computed` column `pool` with the formula `([^`]+)`, so the roll stays `([^`]+)` and Extra dice goes back to 0 after it\./.exec(text);
      if (!line) throw new Error('the recipe adds no extra dice');
      expect(line[2]).toBe(roll.dice);
      const [extraGroup] = recipeSections('A pool read by its highest die');
      const [charms] = recipeSections(heading);
      if (charms === null || typeof charms !== 'object' || Array.isArray(charms) || !Array.isArray(charms.columns)) throw new Error('not a table');
      const columns: JsonValue[] = [
        ...charms.columns.map((column) => (column !== null && typeof column === 'object' && !Array.isArray(column) && column.id === 'pool' ? { ...column, id: 'rating' } : column)),
        { id: 'pool', label: 'Pool', type: 'computed', formula: line[1] },
      ];
      const withExtra = readSystemPackage(firstWith([extraGroup, { ...charms, columns }]));
      if (!withExtra.ok) throw new Error(`refused: ${JSON.stringify(withExtra.issues)}`);
      const extraFormulas = checkFormulas(withExtra.definition);
      if (!extraFormulas.ok) throw new Error('refused');
      const values = extraFormulas.sheet.over({ added_dice: 1, charms: { ward: { rating: 4 } } });
      expect(rollFilled(roll, (placeholder) => values.placeholder(placeholder, { table: 'charms', row: 'ward' }))).toBe('5d6=2,4,6x2');
      expect(extraFormulas.sheet.resets('charms')).toEqual([{ field: 'added_dice', value: 0 }]);
    });

    it('takes dice from the sheet as it says', () => {
      const text = section('## What a package cannot do yet');
      expect(text).toContain('Keep the number of dice and the size of the die in two `number` fields or columns and write the roll as `{dice}d{die}`');
      const pool: JsonValue = {
        id: 'pool', type: 'group', title: 'Pool', fields: [
          { id: 'dice', label: 'Dice', type: 'number', min: 0, max: 10, roll: { dice: '{dice}d{die}' } },
          { id: 'die', label: 'Die', type: 'number', min: 1, max: 1000 },
        ],
      };
      expect(readSystemPackage(firstWith([pool]))).toMatchObject({ ok: true });
    });
  });

  describe('on dice from the sheet', () => {
    const PLACED = 'A placeholder stands for a whole number: it has an operator or nothing on each side, or stands beside the d of a dice term.';
    const NOT_ROLLED = 'The dice roller does not take this roll with each number of dice at 0 or at 1, each die size at 1 and every other placeholder at 0.';

    /** The guide's first package with `dice` as Pluck's roll, every placeholder in it naming Pluck. */
    const readWith = (dice: string) => {
      const printed = /```json\n([\s\S]*?)\n```/.exec(section('## A first look'));
      if (!printed) throw new Error('the guide prints no first package');
      const roll = '"dice": "1d20 + {pluck}"';
      expect(printed[1]).toContain(roll);
      return readSystemPackage(Buffer.from(printed[1].replace(roll, `"dice": "${dice.replace(/\{\w+\}/g, '{pluck}')}"`), 'utf8'));
    };
    const reasons = (dice: string) => {
      const read = readWith(dice);
      return read.ok ? [] : read.issues.map((issue) => issue.reason);
    };

    it('says where a placeholder may stand, with an example of each that stands there', () => {
      const places = rows('## Rolls').filter((cells) => cells.length === 3 && /^(With an operator|Straight)/.test(cells[0]));
      expect(places.map((cells) => [cells[1], dicePlaceholderUses(cells[1].slice(1, -1))?.map((each) => each.use)])).toEqual([
        ['`1d20 + {grit}`', ['number']], ['`{rating}d6kh1`', ['count']], ['`1d{die}`', ['size']],
      ]);
      for (const cells of places) expect([cells[1], reasons(cells[1].slice(1, -1))]).toEqual([cells[1], []]);
    });

    it('takes both from the sheet in one dice term, and refuses what it says touches a placeholder', () => {
      const sentence = /One dice term may take both from the sheet: `([^`]+)`\. Nothing else may touch a placeholder, so (.+) are not allowed\./.exec(section('## Rolls'));
      if (!sentence) throw new Error('the guide does not say what may touch a placeholder');
      expect(dicePlaceholderUses(sentence[1])?.map((each) => each.use)).toEqual(['count', 'size']);
      expect(reasons(sentence[1])).toEqual([]);
      const refused = [...sentence[2].matchAll(/`([^`]+)`/g)].map((match) => match[1]);
      expect(refused).toEqual(['2{grit}d6', '{a}{b}d6', '1d6{grit}', '4d6kh{grit}']);
      for (const dice of refused) {
        expect([dice, dicePlaceholderUses(dice)]).toEqual([dice, null]);
        expect([dice, reasons(dice)]).toEqual([dice, [PLACED]]);
      }
    });

    it('rolls what its table says for each number the sheet holds', () => {
      const pool = rows('## Rolls').filter((cells) => cells.length === 3 && /^(A number of dice|The size of a die)$/.test(cells[0]));
      expect(pool.map((cells) => cells[1])).toEqual([
        '1 or more', '0 or below', 'So many that the whole roll has more than 100 dice', '1 to 1,000', 'Below 1, or more than 1,000',
      ]);
      const examples = pool.flatMap((cells) => [...cells[2].matchAll(/With `(\w+)` at (-?\d+)(?: or at (-?\d+))?, `([^`]+)` rolls `([^`]+)`/g)]);
      expect(examples.map((match) => match[4])).toEqual(['{rating}d6kh1', '{rating}d6kh1', '1d{die}']);
      for (const [, name, first, second, dice, rolled] of examples) {
        for (const value of [first, second].filter((each) => each !== undefined)) {
          expect([dice, value, diceFilled(dice, (placeholder) => (placeholder === name ? Number(value) : null))]).toEqual([dice, value, rolled]);
          expect(parseDiceExpression(rolled)).toBe(true);
        }
      }
      expect(pool[1][2]).toContain('which shows 0');
      expect(rollDice('0d6kh1').total).toBe(0);
      // No button: a roll past 100 dice, or a die below 1 or past 1,000, which the roller refuses or the sheet cannot fill.
      expect(pool[2][2]).toBe('The roll has no button');
      expect(() => parseDiceExpression(diceFilled('{rating}d6kh1', () => 101) ?? '')).toThrow();
      expect(() => parseDiceExpression(diceFilled('2d6 + {rating}d6kh1', () => 99) ?? '')).toThrow();
      expect(parseDiceExpression(diceFilled('1d{die}', () => 1000) ?? '')).toBe(true);
      expect(pool[4][2]).toBe('The roll has no button');
      expect(diceFilled('1d{die}', () => 0)).toBeNull();
      expect(() => parseDiceExpression(diceFilled('1d{die}', () => 1001) ?? '')).toThrow();
    });

    it('gives no button, and initiative a plain d20, where the sheet makes the total too large for the roller, as its table says', () => {
      const row = rows('## Rolls').find((cells) => cells.length === 3 && cells[0] === 'A number of dice or the size of a die');
      if (row === undefined) throw new Error('the guide does not say what a total too large does');
      expect(row[2]).toBe('The roll has no button, and initiative rolls a plain d20');
      const example = /as `([^`]+)` is with `(\w+)` past (\d+)$/.exec(row[1]);
      if (!example) throw new Error('the row gives no example');
      const [, dice, name, past] = example;
      const last = Number(past);
      // The reader asks the roller with each die size at 1, so it takes the roll.
      expect(reasons(dice)).toEqual([]);
      const filled = (value: number) => diceFilled(dice, (placeholder) => (placeholder === name ? value : null)) ?? '';
      expect(parseDiceExpression(filled(last))).toBe(true);
      expect(() => parseDiceExpression(filled(last + 1))).toThrow();

      const printed = /```json\n([\s\S]*?)\n```/.exec(section('## A first look'));
      if (!printed) throw new Error('the guide prints no first package');
      const pkg = JSON.parse(printed[1]) as JsonValue;
      put(pkg, 'sheet.sections.0.fields.1.max', 1000);
      put(pkg, 'table', { initiative: { kind: 'roll', expression: dice.replace(`{${name}}`, '{pluck}') } });
      const read = readSystemPackage(Buffer.from(JSON.stringify(pkg), 'utf8'));
      if (!read.ok) throw new Error('refused');
      const made = packageEntry(read.definition);
      if (!made.ok) throw new Error('no entry');
      expect(made.entry.rules.characterInitiative({ pluck: last })).toMatchObject({ kind: 'roll', expression: filled(last) });
      expect(made.entry.rules.characterInitiative({ pluck: last + 1 })).toBeNull();
    });

    it('never takes a number of dice away, as it says', () => {
      expect(section('## Rolls')).toContain('with `extra` at -2, `1d20 + {extra}d6` rolls `1d20 + 0d6`');
      expect(diceFilled('1d20 + {extra}d6', () => -2)).toBe('1d20 + 0d6');
    });

    it('marks dice from the sheet with the version that reads them, and quotes what an older server says', () => {
      expect(section('## Rolls')).toContain('**Dice from the sheet** *(CozyVTT 1.9.0 and later)*');
      expect(section('## Rolls')).toContain('with this reason: "A placeholder stands for a whole number, with an operator or nothing on each side."');
      expect(reasons('{rating}d6kh1')).toEqual([]);
    });

    it('refuses the rolls it says could divide by zero, as the roller is asked them', () => {
      const sentence = /So (`[^`]+`(?: and `[^`]+`)*) are not allowed, because each could divide by zero\./.exec(section('## Rolls'));
      if (!sentence) throw new Error('the guide gives no roll that could divide by zero');
      const refused = [...sentence[1].matchAll(/`([^`]+)`/g)].map((match) => match[1]);
      expect(refused).toEqual(['1d20 / {grit}', '1d20 / {rating}d6']);
      for (const dice of refused) expect([dice, reasons(dice)]).toEqual([dice, [NOT_ROLLED]]);
      expect(section('## Rolls')).toContain('with each number of dice at 0 and at 1, each die size at 1 and every other placeholder at 0');
    });
  });

  describe('on a pool with no dice', () => {
    const heading = '### A pool with no dice';
    const BELONGS = 'zeroPool belongs to a roll whose every dice term takes its number of dice from the sheet, as {rating}d6 does.';
    const BESIDE_D = 'A zeroPool cannot have a placeholder beside a d.';

    /** The guide's first package with a group of the numbers the section's examples read, and `fields` after them. */
    const withPools = (fields: JsonValue[], initiative?: JsonValue): Buffer => {
      const printed = /```json\n([\s\S]*?)\n```/.exec(section('## A first look'));
      if (!printed) throw new Error('the guide prints no first package');
      const pkg = JSON.parse(printed[1]) as { sheet: { sections: JsonValue[] }; table?: JsonValue };
      const numbers = ['rating', 'grit', 'edge', 'helpers'].map((id) => ({ id, label: id, type: 'number', min: -5, max: 10 }));
      pkg.sheet.sections.push({ id: 'pools', type: 'group', title: 'Pools', fields: [...numbers, ...fields] });
      if (initiative !== undefined) pkg.table = { initiative };
      return Buffer.from(JSON.stringify(pkg), 'utf8');
    };
    const reasonsFor = (roll: JsonValue) => {
      const read = readSystemPackage(withPools([{ id: 'pool', label: 'Pool', type: 'number', roll }]));
      return read.ok ? [] : read.issues.map((issue) => issue.reason);
    };
    /** The section's printed field: JSON, with the roll a zeroPool beside its dice. */
    type Example = { [key: string]: JsonValue; roll: { dice: string; zeroPool: string } };
    const example = (): Example => {
      const printed = /```json\n([\s\S]*?)\n```/.exec(section(heading));
      if (!printed) throw new Error('the guide prints no zeroPool');
      return JSON.parse(printed[1]) as Example;
    };
    /** The rows of the section's table whose heading row starts with `first`. */
    const rowsOf = (first: string): string[][] => {
      const text = section(heading);
      const start = text.indexOf(`| ${first} |`);
      if (start === -1) throw new Error(`the guide has no table headed ${first}`);
      // The rows under the heading row and its rule.
      return text.slice(start).split('\n\n')[0].split('\n').slice(2).map((line) => line.slice(2, -2).split(' | '));
    };

    it('marks the key with the version that reads it, and quotes what an older server says', () => {
      expect(section(heading)).toMatch(/^\n\*\(CozyVTT 1\.9\.0 and later\)\*/);
      expect(section(heading)).toContain('at **Preview**, with this reason: "The format has no key of this name."');
    });

    it('prints a field the reader accepts', () => {
      expect(readSystemPackage(withPools([example()]))).toMatchObject({ ok: true });
      expect(example().roll).toEqual({ dice: '{tinker}d6kh1', zeroPool: '2d6kl1' });
    });

    it('rolls what its first table says for each number on the sheet', () => {
      const table = rowsOf('`tinker` on the sheet');
      expect(table.map((cells) => cells[0])).toEqual(['2', '0, or below 0']);
      const { roll } = example();
      for (const [values, rolled] of [[[2], table[0][1]], [[0, -1], table[1][1]]] as const) {
        for (const value of values) expect([value, rollFilled(roll, () => value)]).toEqual([value, rolled.slice(1, -1)]);
      }
    });

    it('rolls it only when every pool is empty, as it says', () => {
      const sentence = /as `([^`]+)` does, it is rolled only when both are empty; with `(\w+)` at (\d+) and `(\w+)` at (\d+) the roll is `([^`]+)`\./.exec(section(heading));
      if (!sentence) throw new Error('the guide does not say when two pools roll the zeroPool');
      const [, dice, first, firstValue, second, secondValue, rolled] = sentence;
      const roll = { dice, zeroPool: '2d6kl1' };
      const valueOf = (values: Record<string, number>) => (placeholder: string) => values[placeholder] ?? null;
      expect(rollFilled(roll, valueOf({ [first]: Number(firstValue), [second]: Number(secondValue) }))).toBe(rolled);
      expect(rollFilled(roll, valueOf({ [first]: 0, [second]: 0 }))).toBe('2d6kl1');
      expect(section(heading)).toContain('The `zeroPool` is rolled when every number of dice in `dice` comes to 0 or less.');
    });

    it('holds each row of its second table', () => {
      const table = new Map(rowsOf('A `zeroPool`').map((cells) => [cells[0], cells[1]] as const));
      expect([...table.keys()]).toEqual(['Belongs to', 'May hold', 'May not hold', 'Is checked as']);

      const belongs = table.get('Belongs to') ?? '';
      const [may, ...mayNot] = [...belongs.matchAll(/`([^`]*\{[^`]*)`/g)].map((match) => match[1]);
      expect([may, mayNot]).toEqual(['{rating}d6kh1', ['1d20 + {grit}', '2d6 + {rating}d6']]);
      expect(reasonsFor({ dice: may, zeroPool: '2d6kl1' })).toEqual([]);
      for (const dice of mayNot) expect([dice, reasonsFor({ dice, zeroPool: '2d6kl1' })]).toEqual([dice, [BELONGS]]);
      expect(belongs).toContain('Initiative has none');
      const initiative = readSystemPackage(withPools([], { kind: 'roll', expression: '{rating}d6', zeroPool: '2d6kl1' }));
      expect(initiative).toMatchObject({ ok: false, issues: [{ path: 'table.initiative.zeroPool', reason: 'The format has no key of this name.' }] });

      const holds = table.get('May hold') ?? '';
      expect(holds).toContain(`up to ${limits.PACKAGE_DICE_MAX} characters`);
      const added = /as in `([^`]+)`/.exec(holds)?.[1] ?? '';
      expect(dicePlaceholderUses(added)?.map((each) => each.use)).toEqual(['number']);
      expect(reasonsFor({ dice: '{rating}d6kh1', zeroPool: added })).toEqual([]);
      expect(reasonsFor({ dice: '{rating}d6kh1', zeroPool: `2d6${'+1'.repeat(Math.floor((limits.PACKAGE_DICE_MAX - 3) / 2))}` })).toEqual([]);

      expect(table.get('May not hold')).toBe('A placeholder beside a `d`: its dice are written out');
      for (const zeroPool of ['{grit}d6', '1d{edge}']) expect([zeroPool, reasonsFor({ dice: '{rating}d6kh1', zeroPool })]).toEqual([zeroPool, [BESIDE_D]]);

      expect(table.get('Is checked as')).toBe('`dice` is: each placeholder names a number the sheet has, nothing for the GM alone unless the roll is, and a roll the dice roller takes with every placeholder at 0');
      expect(reasonsFor({ dice: '{rating}d6kh1', zeroPool: '2d6kl1 + {pluckiness}' })).toEqual(['{pluckiness} names no number or computed field and no part of a resource.']);
      expect(reasonsFor({ dice: '{rating}d6kh1', zeroPool: '2d6kl1 / {grit}' })).toEqual([
        'The dice roller does not take this roll with each number of dice at 0 or at 1, each die size at 1 and every other placeholder at 0.',
      ]);
      const secret = readSystemPackage(withPools([
        { id: 'luck', label: 'Luck', type: 'number', gmOnly: true },
        { id: 'pool', label: 'Pool', type: 'number', roll: { dice: '{rating}d6kh1', zeroPool: '2d6kl1 + {luck}' } },
      ]));
      expect(secret.ok ? [] : secret.issues.map((issue) => issue.reason)).toEqual(['{luck} reads a part that is for the GM only, in a roll that is not.']);
    });

    it('says a roll with no zeroPool rolls no dice at 0, and shows 0', () => {
      expect(section(heading)).toContain('A roll with no `zeroPool` rolls no dice when its pool is empty, and shows 0.');
      const rolled = rollFilled({ dice: '{rating}d6kh1' }, () => 0);
      expect(rolled).toBe('0d6kh1');
      expect(rollDice(rolled ?? '').total).toBe(0);
    });
  });

  describe('on counting successes', () => {
    const heading = '### Counting successes';
    const PLACED = 'A placeholder stands for a whole number: it has an operator or nothing on each side, or stands beside the d of a dice term.';
    const NOT_ROLLED = 'The dice roller does not take this roll with each number of dice at 0 or at 1, each die size at 1 and every other placeholder at 0.';

    /** The guide's first package with a group of the numbers the section's examples read, and `fields` after them. */
    const withCounts = (fields: JsonValue[]): Buffer => {
      const printed = /```json\n([\s\S]*?)\n```/.exec(section('## A first look'));
      if (!printed) throw new Error('the guide prints no first package');
      const pkg = JSON.parse(printed[1]) as { sheet: { sections: JsonValue[] } };
      const numbers = ['grit', 'face', 'twice', 'die'].map((id) => ({ id, label: id, type: 'number', min: 0, max: 10 }));
      pkg.sheet.sections.push({ id: 'counts', type: 'group', title: 'Counts', fields: [...numbers, ...fields] });
      return Buffer.from(JSON.stringify(pkg), 'utf8');
    };
    const hammer = (roll: JsonValue): JsonValue => ({ id: 'hammer', label: 'Hammer', type: 'number', min: 0, max: 10, roll });
    const reasonsFor = (roll: JsonValue) => {
      const read = readSystemPackage(withCounts([hammer(roll)]));
      return read.ok ? [] : read.issues.map((issue) => issue.reason);
    };
    /** The rows of the section's table whose heading row starts with `first`. */
    const rowsOf = (first: string): string[][] => {
      const text = section(heading);
      const start = text.indexOf(`| ${first} |`);
      if (start === -1) throw new Error(`the guide has no table headed ${first}`);
      return text.slice(start).split('\n\n')[0].split('\n').slice(2).map((line) => line.slice(2, -2).split(' | '));
    };
    /** How many successes `dice` counts on one die showing each face from 1 to 6. */
    const countsOnEachFace = (dice: string): number[] => [1, 2, 3, 4, 5, 6].map((face) => {
      const random = jest.spyOn(Math, 'random').mockReturnValueOnce((face - 0.5) / 6);
      try {
        return rollDice(dice.replace(/^\d+d6/, '1d6')).total;
      } finally {
        random.mockRestore();
      }
    });

    it('marks the form with the version that reads it, and quotes what an older server says', () => {
      expect(section(heading)).toMatch(/^\n\*\(CozyVTT 1\.9\.0 and later\)\*/);
      expect(section(heading)).toContain('with this reason: "The dice roller does not take this roll, with 0 in place of each placeholder."');
      expect(section('## Rolls')).toContain('with this reason: "A placeholder stands for a whole number, with an operator or nothing on each side."');
    });

    it('counts what its first table says, each written roll taken in a package', () => {
      const table = rowsOf('Written');
      expect(table.map((cells) => cells[0])).toEqual(['`6d6>=5`', '`6d6<=2`', '`6d6=6`', '`10d6=2,4,6x2`']);
      expect(table.map((cells) => countsOnEachFace(cells[0].slice(1, -1)))).toEqual([
        [0, 0, 0, 0, 1, 1], [1, 1, 0, 0, 0, 0], [0, 0, 0, 0, 0, 1], [0, 1, 0, 1, 0, 2],
      ]);
      for (const [written] of table) expect([written, reasonsFor({ dice: written.slice(1, -1) })]).toEqual([written, []]);
    });

    it('holds what it says of the number and the faces', () => {
      const text = section(heading);
      expect(text).toContain('The number after `>=` or `<=` is a whole number from 1 to the size of the die.');
      expect(text).toContain('each is a whole number from 1 to the size of the die and is written once, and there are at most 20');
      expect(text).toContain('`x2` after a face counts it twice; no other number may follow the `x`.');
      expect(text).toContain('`>` and `<` on their own are not taken: write `>=6` for "more than 5".');
      for (const dice of ['6d6>=0', '6d6>=7', '6d6=7', '6d6=6,6', '6d6=6x3', '6d6>5', `d100=${Array.from({ length: 21 }, (_, i) => i + 1).join(',')}`]) {
        expect(() => parseDiceExpression(dice)).toThrow();
      }
      expect(parseDiceExpression(`d100=${Array.from({ length: 20 }, (_, i) => i + 1).join(',')}`)).toBe(true);
      expect(parseDiceExpression('6d6>=6')).toBe(true);
    });

    it('prints a field the reader accepts, and rolls what its second table says', () => {
      const printed = /```json\n([\s\S]*?)\n```/.exec(section(heading));
      if (!printed) throw new Error('the guide prints no count');
      const field: JsonValue = JSON.parse(printed[1]);
      const roll = typeof field === 'object' && field !== null && !Array.isArray(field) ? field.roll : undefined;
      expect(roll).toEqual({ dice: '{hammer}d6>=5', label: 'Mend' });
      if (typeof roll !== 'object' || roll === null || Array.isArray(roll) || typeof roll.dice !== 'string') throw new Error('the printed field has no roll');
      const { dice } = roll;
      expect(readSystemPackage(withCounts([field]))).toMatchObject({ ok: true });
      const table = rowsOf('`hammer` on the sheet');
      expect(table.map((cells) => [cells[0], /^`([^`]+)`/.exec(cells[1])?.[1]])).toEqual([['4', '4d6>=5'], ['0', '0d6>=5']]);
      for (const [value, rolled] of table) expect(rollFilled({ dice }, () => Number(value))).toBe(/^`([^`]+)`/.exec(rolled)?.[1]);
      expect(rollDice('0d6>=5').total).toBe(0);
    });

    it('takes a count beside a number, listed faces from the sheet\'s pool, and a zeroPool, as it says', () => {
      const text = section(heading);
      expect(text).toContain('so `{hammer}d6>=5 + 1` adds a success that was not rolled, and `{hammer}d6=4,5,6x2` counts a 4 or a 5 once and a 6 twice');
      expect(reasonsFor({ dice: '{hammer}d6>=5 + 1' })).toEqual([]);
      expect(reasonsFor({ dice: '{hammer}d6=4,5,6x2' })).toEqual([]);
      expect(countsOnEachFace('1d6=4,5,6x2')).toEqual([0, 0, 0, 1, 1, 2]);
      const pooled = /`(\{ "dice": "\{hammer\}d6>=5", "zeroPool": "1d6>=6" \})` rolls one die, and counts it only on a 6, when Hammer is 0\./.exec(text);
      if (!pooled) throw new Error('the guide gives no zeroPool beside a count');
      const roll = JSON.parse(pooled[1]) as { dice: string; zeroPool: string };
      expect(reasonsFor(roll)).toEqual([]);
      expect(rollFilled(roll, () => 0)).toBe('1d6>=6');
      expect(countsOnEachFace('1d6>=6')).toEqual([0, 0, 0, 0, 0, 1]);
    });

    it('refuses what its third table says, with the reasons it gives', () => {
      const table = rowsOf('Refused');
      const examples = table.map((cells) => [...cells[1].matchAll(/`([^`]+)`/g)].map((match) => match[1]));
      expect(examples).toEqual([
        ['{hammer}d6>={grit}', '{hammer}d6=2,{face}', '{hammer}d6=6x{twice}'], ['{hammer}d{die}>=5'], ['{hammer}d6kh3>=5'], ['1d20 / {hammer}d6>=5'],
      ]);
      const reasonOf = [PLACED, PLACED, NOT_ROLLED, NOT_ROLLED];
      examples.forEach((dice, row) => {
        for (const each of dice) expect([each, reasonsFor({ dice: each })]).toEqual([each, [reasonOf[row]]]);
      });
      for (const cells of table) {
        const instead = /`([^`]+)`/.exec(cells[2]);
        if (instead) expect([instead[1], reasonsFor({ dice: instead[1] })]).toEqual([instead[1], []]);
      }
      expect(section(heading)).toContain(`The first two are refused with the reason "${PLACED}"; the last two with "${NOT_ROLLED}"`);
    });

    it('says a count takes no roll mode, and the roll it names counts', () => {
      expect(section(heading)).toContain('A roll that counts is rolled as written whatever the **Roll mode**, even where it has a d20 beside the count, as `1d20 + {hammer}d6>=5` does.');
      expect(countsSuccesses('1d20 + {hammer}d6>=5')).toBe(true);
      expect(reasonsFor({ dice: '1d20 + {hammer}d6>=5' })).toEqual([]);
    });
  });

  it('says a key written twice in one object is refused, an escape read as the key it spells, as they are', () => {
    const row = /^\| No object writes the same key twice \| `(.+?)` in one object\. .+ `"(.+?)"` beside `"label"` is the same key twice \|$/m.exec(section('## The file'));
    if (!row) throw new Error('the guide has no rule for a key written twice');
    const [, twice, escaped] = row;
    expect(escaped).toBe('\\u006cabel');
    const example = exampleBytes.toString('utf8');
    const repeated = { ok: false, issues: [{ path: 'sheet.sections.0.fields.0.label', reason: 'This key is written more than once in its object.' }] };
    for (const written of [twice, `"label": "Name", "${escaped}": "Might"`]) {
      const text = example.replace('"label": "Name"', written);
      expect(text).not.toBe(example);
      expect(readSystemPackage(Buffer.from(text, 'utf8'))).toEqual(repeated);
    }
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
      'Rolls in one table\'s `rowRolls`': n(limits.PACKAGE_MAX_ROW_ROLLS),
      'Formulas': n(limits.PACKAGE_MAX_FORMULAS),
      'A number the package writes': `${n(limits.PACKAGE_NUMBER_MAX)} either side of zero`,
      'A roll\'s dice text, and its `zeroPool`': `${n(limits.PACKAGE_DICE_MAX)} characters each`,
      'Conditions': n(limits.PACKAGE_MAX_CONDITIONS),
      'A condition\'s name': `${n(TOKEN_LIMITS.maxConditionLength)} characters, counting a symbol outside the common ranges, such as an emoji, as two`,
      'A condition\'s abbreviation': `${n(limits.PACKAGE_CONDITION_ABBREVIATION_MAX)} characters`,
      'Lookup tables': n(limits.PACKAGE_MAX_LOOKUPS),
      'Rows of one lookup table': n(limits.PACKAGE_MAX_LOOKUP_ROWS),
      'Presets': n(limits.PACKAGE_MAX_PRESETS),
      'A creature\'s sections': n(limits.PACKAGE_MAX_CREATURE_SECTIONS),
      'A creature\'s fields, over all its groups': n(limits.PACKAGE_MAX_CREATURE_FIELDS),
      'Columns of one table of a creature': n(limits.PACKAGE_MAX_CREATURE_COLUMNS),
      'Fixed rows of one table of a creature': n(limits.PACKAGE_MAX_CREATURE_FIXED_ROWS),
      'Rows a creature keeps in a table whose rows the GM adds': n(limits.PACKAGE_MAX_CREATURE_ROWS),
      'Lists of names and descriptions a creature uses': n(limits.PACKAGE_MAX_CREATURE_TEXTS),
      'A creature\'s maximum hit points': n(STAT_BLOCK_LIMITS.maxHitPoints),
    });
  });

  it('names every key a package has at the top', () => {
    const named = [...section('## The keys of a package').matchAll(/^\| `(\w+)` \|/gm)].map((row) => row[1]);
    expect(named.sort()).toEqual(Object.keys(SystemPackageSchema.shape).sort());
  });

  it('lists every word a package cannot take for its own id', () => {
    const row = /^\| `id` \| required \| (.+) \|$/m.exec(section('## The keys of a package'));
    if (!row) throw new Error('the guide has no row for a package\'s id');
    const words = /(\w+) words CozyVTT uses for other things are also refused: (.+)\.$/.exec(row[1]);
    if (!words) throw new Error('the guide lists no words a package id cannot be');
    expect([...words[2].matchAll(/`([a-z]+)`/g)].map((match) => match[1])).toEqual([...PACKAGE_RESERVED_PACKAGE_IDS]);
    expect(words[1]).toBe(['Seven', 'Eight', 'Nine', 'Ten'][PACKAGE_RESERVED_PACKAGE_IDS.length - 7]);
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

  describe('on a column worked out', () => {
    const heading = '### A column worked out';

    it('prints a column the reader accepts in the example\'s Trades table, which comes to what it says', () => {
      const printed = /```json\n(\{[^\n]*\})\n```/.exec(section(heading));
      if (!printed) throw new Error('the guide prints no column');
      const column = JSON.parse(printed[1]) as JsonValue;
      const read = readSystemPackage(exampleBytes);
      if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
      const trades = read.definition.sheet.sections.find((each) => each.id === 'trades');
      expect(trades?.type === 'table' && trades.columns.find((each) => each.id === 'total')).toEqual(column);
      const formulas = checkFormulas(read.definition);
      if (!formulas.ok) throw new Error('refused');
      expect(section(heading)).toContain('This is the Total column of the example\'s Trades table. It gives the row Caulk, with a Value of 30, Practised ticked and a Grit of 41, a Total of 34.');
      expect(formulas.sheet.over({ grit: 41, trades: { caulk: { value: 30, practised: true } } }).cell('trades', 'caulk', 'total')).toBe(34);
    });

    it('quotes what an older server answers, which is this one\'s reason without the new type', () => {
      const quoted = /with this reason: "(This must be one of: [a-z, ]+\.)"/.exec(section(heading));
      if (!quoted) throw new Error('the guide quotes no older reason');
      expect(SCHEMA_REASONS.columnType).toBe(quoted[1].replace(/\.$/, ', computed.'));
      expect(section(heading)).toContain('Say in your package\'s description that it needs CozyVTT 1.9.0.');
    });
  });

  describe('on several rolls on a row', () => {
    const heading = '### Several rolls on a row';

    /** The rolls the guide prints, on a weapons table with the columns they read, pasted into the first package. */
    const printedRolls = (): JsonValue => {
      const printed = /```json\n("rowRolls": \[[\s\S]*?\])\n```/.exec(section(heading));
      if (!printed) throw new Error('the guide prints no rowRolls');
      const parsed = parseJsonExactly(`{${printed[1]}}`);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      return parsed.rowRolls;
    };
    const weapons = (rolls: JsonValue, more: { [key: string]: JsonValue } = {}): JsonValue => ({
      id: 'weapons', type: 'table', title: 'Weapons', rows: 'free',
      columns: ['weapon', 'skill', 'dice', 'die', 'bonus'].map((id): JsonValue => (id === 'weapon' ? { id, label: 'Weapon', type: 'text' } : { id, label: id, type: 'number', min: id === 'die' ? 1 : 0 })),
      rowRolls: rolls,
      ...more,
    });
    const readWith = (section_: JsonValue) => {
      const printed = /```json\n([\s\S]*?)\n```/.exec(section('## A first look'));
      if (!printed) throw new Error('the guide prints no first package');
      const pkg = JSON.parse(printed[1]) as { sheet: { sections: JsonValue[] } };
      pkg.sheet.sections.push(section_);
      return readSystemPackage(Buffer.from(JSON.stringify(pkg), 'utf8'));
    };
    const reasons = (section_: JsonValue): string[] => {
      const read = readWith(section_);
      return read.ok ? [] : read.issues.map((issue) => issue.reason);
    };

    it('prints a list the reader accepts on a table of weapons, of the limit the code has', () => {
      expect(readWith(weapons(printedRolls()))).toMatchObject({ ok: true });
      expect(section(heading)).toContain(`| Holds | 1 to ${limits.PACKAGE_MAX_ROW_ROLLS} rolls |`);
      expect(section('## Tables')).toContain(`Several roll buttons for each row, 1 to ${limits.PACKAGE_MAX_ROW_ROLLS} of them, in place of \`rowRoll\` *(CozyVTT 1.9.0 and later)*`);
    });

    it('names the example\'s table that has two, by the labels it has', () => {
      const sentence = /The example's (\w+) table has two, \*\*(\w+)\*\* and \*\*(\w+)\*\*\./.exec(section(heading));
      if (!sentence) throw new Error('the guide names no table of the example');
      const read = readSystemPackage(exampleBytes);
      if (!read.ok) throw new Error('refused');
      const table = read.definition.sheet.sections.find((each) => each.title === sentence[1]);
      expect(table?.type === 'table' && table.rowRolls?.map((roll) => roll.label)).toEqual([sentence[2], sentence[3]]);
    });

    it('refuses what its table says, with the reasons it quotes', () => {
      const rolls = printedRolls();
      if (!Array.isArray(rolls)) throw new Error('not a list');
      const quoted = new Map([...section(heading).matchAll(/^\| (.+?) \| "(.+?)"(?: or "(.+?)")? \|$/gm)].map((row) => [row[1], [row[2], row[3]].filter(Boolean)] as const));
      expect([...quoted.keys()]).toEqual([
        'A table with both `rowRoll` and `rowRolls`', 'Two rolls of one table with the same `label`', 'A roll of the list with no `label`', 'An empty list, or more than 6 rolls',
      ]);
      const [attack, damage] = rolls;
      if (attack === null || typeof attack !== 'object' || Array.isArray(attack)) throw new Error('not a roll');
      expect(reasons(weapons(rolls, { rowRoll: { dice: '1d20' } }))).toEqual(quoted.get('A table with both `rowRoll` and `rowRolls`'));
      expect(reasons(weapons([attack, { ...attack, dice: '2d20' }]))).toEqual(quoted.get('Two rolls of one table with the same `label`'));
      expect(reasons(weapons([attack, { dice: '1d6' }]))).toEqual(quoted.get('A roll of the list with no `label`'));
      expect([...reasons(weapons([])), ...reasons(weapons(Array.from({ length: 7 }, (_, i) => ({ dice: '1d6', label: `Roll ${i}` }))))])
        .toEqual(quoted.get('An empty list, or more than 6 rolls'));
      expect(damage).toMatchObject({ label: 'Damage' });
    });

    it('names each roll by its label and the row, and gives the place a refusal names', () => {
      const text = section(heading);
      expect(text).toContain('"Roll Attack: Adze"');
      expect(text).toContain('"Attack: Adze" and "Damage: Adze"');
      expect(text).toContain('`sheet.sections.5.rowRolls.1.dice`');
      expect(section('## Rolls')).toContain('a `rowRoll`\'s is its `label` and the row, such as "Strike: Adze", or the row alone');
    });

    it('quotes what an older server answers, and asks for the version in the description', () => {
      expect(section(heading)).toContain(`with this reason: "${SHAPE_REASONS.unknownKey}" Say in your package's description that it needs CozyVTT 1.9.0.`);
    });
  });

  describe('on a number that goes back after a roll', () => {
    const heading = '### A number that goes back after a roll';

    /** The field the guide prints, beside a table of ratings whose pool reads it, in the first package. */
    const printedField = (): JsonValue => {
      const printed = /```json\n(\{[^\n]*\})\n```/.exec(section(heading));
      if (!printed) throw new Error('the guide prints no field');
      return JSON.parse(printed[1]) as JsonValue;
    };
    const ratings: JsonValue = {
      id: 'ratings', type: 'table', title: 'Ratings', rows: 'fixed',
      fixedRows: [{ id: 'sneak', labels: { skill: 'Sneak' } }],
      columns: [
        { id: 'skill', label: 'Skill', type: 'label' },
        { id: 'rating', label: 'Rating', type: 'number', min: 0, max: 5 },
        { id: 'pool', label: 'Pool', type: 'computed', formula: 'rating + extra_dice' },
      ],
      rowRoll: { dice: '{pool}d6kh1' },
    };
    const readWith = (field: JsonValue) => {
      const printed = /```json\n([\s\S]*?)\n```/.exec(section('## A first look'));
      if (!printed) throw new Error('the guide prints no first package');
      const pkg = JSON.parse(printed[1]) as { sheet: { sections: [{ fields: JsonValue[] }] } };
      const [basics] = pkg.sheet.sections;
      const sections: JsonValue[] = [{ ...basics, fields: [...basics.fields, field] }, ratings];
      return readSystemPackage(Buffer.from(JSON.stringify({ ...pkg, sheet: { ...pkg.sheet, sections } }), 'utf8'));
    };
    const reasons = (field: JsonValue): string[] => {
      const read = readWith(field);
      return read.ok ? [] : read.issues.map((issue) => issue.reason);
    };

    it('prints a field the reader accepts, which a pool reads and Sneak rolls as it says, then sets back', () => {
      const read = readWith(printedField());
      if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
      const formulas = checkFormulas(read.definition);
      if (!formulas.ok) throw new Error('refused');
      expect(section(heading)).toContain('a player with Sneak at 2 presses Extra dice\'s plus button once, so it shows 1, and presses Sneak\'s button: it rolls `3d6kh1`, and Extra dice is back at 0 for the next roll.');
      const values = formulas.sheet.over({ extra_dice: 1, ratings: { sneak: { rating: 2 } } });
      const row = { table: 'ratings', row: 'sneak' };
      expect(rollFilled({ dice: '{pool}d6kh1' }, (placeholder) => values.placeholder(placeholder, row))).toBe('3d6kh1');
      expect(formulas.sheet.resets('ratings')).toEqual([{ field: 'extra_dice', value: 0 }]);
    });

    it('refuses what its table says, with the reasons it quotes', () => {
      const quoted = new Map([...section(heading).matchAll(/^\| (.+?) \| "(.+?)" \|$/gm)].map((row) => [row[1], row[2]] as const));
      expect([...quoted.keys()]).toEqual([
        '`afterRoll` with any value but `"reset"`',
        '`afterRoll` on anything but a `number` field, of the sheet or of `creatures`: a `computed` field, a resource, a table or its column, a text, checkbox or choice field',
        'A field with `afterRoll` and no `default`, whose `min` is above 0 or whose `max` is below 0',
      ]);
      const field = printedField();
      if (field === null || typeof field !== 'object' || Array.isArray(field)) throw new Error('not a field');
      expect(reasons({ ...field, afterRoll: 'later' })).toEqual([quoted.get('`afterRoll` with any value but `"reset"`')]);
      expect(reasons({ id: 'extra_dice', label: 'Extra dice', type: 'computed', formula: '1', afterRoll: 'reset' }))
        .toEqual([quoted.get('`afterRoll` on anything but a `number` field, of the sheet or of `creatures`: a `computed` field, a resource, a table or its column, a text, checkbox or choice field')]);
      const { default: _default, ...noDefault } = field;
      expect(_default).toBe(0);
      expect([...reasons({ ...noDefault, min: 1 }), ...reasons({ ...noDefault, min: -5, max: -1 })])
        .toEqual(Array.from({ length: 2 }, () => quoted.get('A field with `afterRoll` and no `default`, whose `min` is above 0 or whose `max` is below 0')));
      expect(reasons({ ...noDefault, min: -5, max: 0 })).toEqual([]);
    });

    it('is a key of a number field alone, a creature\'s as well as the sheet\'s, which an older server refuses as it quotes', () => {
      expect(typesWith(PACKAGE_PIECES.field.options, 'afterRoll')).toEqual(['number']);
      expect(typesWith(PACKAGE_PIECES.creatureField.options, 'afterRoll')).toEqual(['number']);
      expect(typesWith(PACKAGE_PIECES.column.options, 'afterRoll')).toEqual([]);
      expect(section('## Creatures')).toContain('| `afterRoll` stands only on a creature\'s `number` fields, as on the sheet\'s *(CozyVTT 1.9.0 and later)* |');
      expect(section(heading)).toContain('| On a creature | Changed where the creature\'s roll is made, for that roll alone: the stat block and the token are never written.');
      expect(section(heading)).not.toContain('| A creature\'s roll |');
      expect(section(heading)).toContain(`with this reason: "${SHAPE_REASONS.unknownKey}" Say in your package's description that it needs CozyVTT 1.9.0.`);
    });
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
    // An optional key's row leaves its second cell empty, so its description is its last cell.
    const dice = top.get('dice') ?? [];
    expect(keysNamed(dice[dice.length - 1] ?? '')).toEqual(Object.keys(shape.dice.unwrap().shape).sort());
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

  describe('on creatures', () => {
    const heading = '## Creatures';

    it('prints a creatures block the reader accepts in the example\'s place', () => {
      const printed = /```json\n"creatures": ([\s\S]*?)\n```/.exec(section(heading));
      if (!printed) throw new Error('the guide prints no creatures block');
      const pkg = exampleCopy();
      put(pkg, 'creatures', JSON.parse(printed[1]) as JsonValue);
      expect(readSystemPackage(bytesOf(pkg))).toMatchObject({ ok: true });
    });

    it('names the keys of the block, of its hit points and of a list of names, and the lists there are', () => {
      const named = rowsByName(heading);
      expect([...named.keys()].sort()).toEqual(Object.keys(PACKAGE_PIECES.creatures.shape).sort());
      expect(keysNamed(named.get('hitPoints')?.at(-1) ?? '').filter((key) => key !== 'formula')).toEqual(Object.keys(PACKAGE_SHAPES.creatureHitPoints.shape).sort());
      const texts = named.get('texts')?.at(-1) ?? '';
      for (const key of Object.keys(PACKAGE_PIECES.creatureText.shape)) expect(texts).toContain(`\`${key}\``);
      for (const list of PACKAGE_CREATURE_LISTS) expect(texts).toContain(`\`${list}\``);
    });

    it('lists the field and section types a creature may have, as the schema has them', () => {
      const rule = /^\| A creature's fields are (.+) fields \|/m.exec(section(heading));
      if (!rule) throw new Error('the guide does not say which fields a creature may have');
      expect(keysNamed(rule[1])).toEqual(PACKAGE_PIECES.creatureField.options.map((option) => option.shape.type.value).sort());
      expect(section('## Creatures')).toContain('Each is a `group` or a `table`');
      expect(PACKAGE_PIECES.creatureSection.options.map((option) => option.shape.type.value).sort()).toEqual(['group', 'table']);
      // No part of a creature may be for the GM alone.
      for (const option of [...PACKAGE_PIECES.creatureField.options, ...PACKAGE_PIECES.creatureSection.options]) expect('gmOnly' in option.shape).toBe(false);
    });
  });

  describe('on formulas', () => {
    const FORMULA = 'sheet.sections.1.fields.3';

    /** What a formula comes to on the guide's sheet, as the computed field Grit, hard going of the example. */
    function worked(formula: string): FormulaValue | undefined {
      const pkg = JSON.parse(exampleBytes.toString('utf8')) as JsonValue;
      put(pkg, `${FORMULA}.formula`, formula);
      put(pkg, `${FORMULA}.roll.target`, 'grit');
      const read = readSystemPackage(Buffer.from(JSON.stringify(pkg)));
      if (!read.ok) throw new Error(`${formula} is refused: ${JSON.stringify(read.issues)}`);
      const formulas = checkFormulas(read.definition);
      if (!formulas.ok) throw new Error(`${formula} is refused`);
      return formulas.sheet.compute({ grit: 41, knack: 65, veteran: true, strain: { current: 5 } }).get('grit_half');
    }

    it('gives the limits of one formula as the formula language has them', () => {
      const n = (value: number) => value.toLocaleString('en-US');
      expect(section('## Formulas')).toContain(
        `One formula is at most ${n(FORMULA_LIMITS.length)} characters long, holds at most ${n(FORMULA_LIMITS.tokens)} numbers, names and signs, `
        + `and nests brackets, functions, \`not\` and leading minus signs at most ${n(FORMULA_LIMITS.depth)} deep.`,
      );
    });

    it('lists the words a formula keeps, as ids nothing can have', () => {
      const row = rows('## Ids').find((cells) => cells[0].includes('words of its own'));
      expect(row?.[1]).toBe(FORMULA_WORDS.map((word) => `\`${word}\``).join(', '));
    });

    it('lists the functions a formula can call, each one the formula language takes', () => {
      const named = [...new Set(rows('### What a formula can do').flatMap((cells) => [...cells[0].matchAll(/`([a-z]+)\(/g)].map((match) => match[1])))].sort();
      expect(named).toEqual(['abs', 'ceil', 'clamp', 'floor', 'if', 'lookup', 'max', 'min', 'round']);
      for (const name of named) expect(parseFormula(`${name}(`)).toMatchObject({ ok: false, reason: expect.not.stringContaining('not a function') });
      // A name with a bracket after it that the table does not list is no function.
      for (const name of ['sqrt', 'pow', 'sum', 'avg', 'mod', 'sign', 'trunc', 'random', 'not', 'and', 'or']) {
        expect(parseFormula(`${name}(1)`).ok).toBe(name === 'not');
      }
    });

    it('works each of its examples out to what it prints', () => {
      const examples = rows('### What a formula can do').filter((cells) => cells.length === 2 && /^`[^`]+`$/.test(cells[0]) && /^(-?\d+|[A-Z][a-z]+)$/.test(cells[1]));
      expect(examples.length).toBeGreaterThanOrEqual(8);
      for (const [formula, result] of examples) expect([formula, String(worked(formula.slice(1, -1)))]).toEqual([formula, result]);
    });

    it('works the examples in its sentences out to what they say', () => {
      expect(worked('7 % 3')).toBe(1);
      expect(worked('-7 % 3')).toBe(-1);
      expect(worked('round(2.5)')).toBe(3);
      expect(worked('round(-2.5)')).toBe(-3);
      expect(section('### What a formula can do')).toContain('`7 % 3` is 1');
      expect(section('### What a formula can do')).toContain('`-7 % 3` is -1');
      expect(section('### What a formula can do')).toContain('`round(2.5)` is 3 and `round(-2.5)` is -3');
    });

    it('refuses what its rules say is refused, and takes what they say to write', () => {
      const text = section('### What a formula can do');
      const refused = [...text.matchAll(/`([^`]+)` is refused/g)].map((match) => match[1]);
      expect(refused).toEqual(['1 < grit < 10', 'Grit', '"high"', 'grit = 5']);
      for (const formula of refused) expect([formula, parseFormula(formula).ok]).toEqual([formula, false]);
      const written = [...text.matchAll(/Write `([^`]+)`/g)].map((match) => match[1]);
      expect(written).toEqual(['1 < grit and grit < 10']);
      for (const formula of written) expect(worked(formula)).toBe(false);
    });

    it('gives no answer for each example it says has none', () => {
      const examples = rows('### When a formula has no answer').filter((cells) => /^`[^`]+`$/.test(cells[1] ?? ''));
      expect(examples.map((cells) => cells[1])).toEqual(['`grit / 0`', '`clamp(grit, 10, 1)`', '`veteran + 1`']);
      for (const cells of examples) expect([cells[1], worked(cells[1].slice(1, -1))]).toEqual([cells[1], null]);
    });

    it('says a formula is held to the GM-only rule, as the reader holds it', () => {
      expect(guide).not.toContain('is not held to it');
      expect(section('### For the GM alone')).toContain('A [formula](#formulas) on a part that is not GM-only names no GM-only field, resource or table');
      const pkg = JSON.parse(exampleBytes.toString('utf8')) as JsonValue;
      put(pkg, 'sheet.sections.2.fields.2.gmOnly', true);
      put(pkg, `${FORMULA}.formula`, 'grit + luck');
      expect(readSystemPackage(Buffer.from(JSON.stringify(pkg)))).toMatchObject({ ok: false, issues: [{ path: `${FORMULA}.formula` }] });
    });

    it('names the parts of a resource a formula reads as a placeholder reads them', () => {
      for (const part of PACKAGE_RESOURCE_PARTS) expect(section('### What a formula can name')).toContain(`\`${part}\``);
    });
  });

  describe('on what a preset holds', () => {
    const heading = '### What a preset\'s `data` holds';
    const table = () => rows(heading).filter((cells) => cells.length >= 2);

    it('has a row for each type of field, and for a list and both kinds of table', () => {
      const typed = table().map((cells) => [...cells[0].matchAll(/`([a-z]+)`/g)].map((match) => match[1]));
      const fieldTypes = PACKAGE_PIECES.field.options.map((option) => option.shape.type.value).sort();
      expect([...new Set(typed.map((names) => names[0]))].sort()).toEqual([...new Set([...fieldTypes, 'list', 'table'])].sort());
      expect(typed.filter((names) => names[0] === 'table').map((names) => names[1]).sort()).toEqual(['fixed', 'free']);
    });

    it('gives each limit as the sheet limits have it', () => {
      const n = (value: number) => value.toLocaleString('en-US');
      const row = (type: string, also = '') => table().find((cells) => cells[0].startsWith(`\`${type}\``) && cells[0].includes(also))?.[1] ?? '';
      expect(row('text')).toContain(`Text of up to ${n(limits.SHEET_SHORT_TEXT_MAX)} characters; 1 to ${n(limits.SHEET_NAME_MAX)} for the field`);
      expect(row('longtext')).toContain(`Text of up to ${n(limits.SHEET_LONG_TEXT_MAX)} characters`);
      expect(row('list')).toContain(`A list of up to ${n(limits.SHEET_LIST_MAX)} entries`);
      expect(row('list')).toContain(`a \`text\` of up to ${n(limits.SHEET_SHORT_TEXT_MAX)} characters`);
      expect(row('table', 'free')).toContain(`A list of up to ${n(limits.FLEXIBLE_MAX_ROWS)} rows`);
      expect(section(heading)).toContain(`text of up to ${n(limits.SHEET_SHORT_TEXT_MAX)} characters in a \`text\` column`);
      expect(section(heading)).toContain(`is text of 1 to ${n(limits.SHEET_ID_MAX)} characters`);
    });

    it('gives examples that, put together, are a preset the reader accepts and a sheet stores unchanged', () => {
      const examples = table().map((cells) => cells[2] ?? '').filter((cell) => cell !== '');
      expect(examples).toHaveLength(table().length - 1);
      const data = JSON.parse(`{${examples.map((cell) => cell.slice(1, -1)).join(',')}}`) as { [key: string]: JsonValue };
      expect(Object.keys(data).sort()).toEqual(['calling', 'cargo', 'grit', 'motto', 'story', 'strain', 'tools', 'trades', 'veteran']);
      data.themeColor = /written like `(#[0-9a-f]{6})`/.exec(section(heading))?.[1] ?? '';
      const pkg = JSON.parse(exampleBytes.toString('utf8')) as JsonValue;
      put(pkg, 'presets.1.data', data);
      const read = readSystemPackage(Buffer.from(JSON.stringify(pkg)));
      if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
      expect(sheetSchemaOf(read.definition).schema.parse(data)).toEqual(data);
    });

    it('refuses each thing it says a preset cannot hold', () => {
      const refusedWith = (data: JsonValue) => {
        const pkg = JSON.parse(exampleBytes.toString('utf8')) as JsonValue;
        put(pkg, 'presets.1.data', data);
        return readSystemPackage(Buffer.from(JSON.stringify(pkg))).ok;
      };
      expect(refusedWith({ grit: 40 })).toBe(true);
      for (const data of [
        { heft: 1 }, { grit: '40' }, { grit: 100 }, { grit_half: 20 }, { trades: { sail: {} } }, { trades: { caulk: { worth: 1 } } },
        { trades: { caulk: { trade: 'Caulk' } } }, { strain: { maximum: 5 } }, { stamina: { temporary: 1 } },
      ] as JsonValue[]) {
        expect([JSON.stringify(data), refusedWith(data)]).toEqual([JSON.stringify(data), false]);
      }
    });
  });

  describe('on what the registry makes of a package', () => {
    const entry = () => {
      const read = readSystemPackage(exampleBytes);
      if (!read.ok) throw new Error('the example is refused');
      const made = packageEntry(read.definition);
      if (!made.ok) throw new Error('the example has no entry');
      return made.entry;
    };

    it('says a starting sheet begins with the defaults, as the starting sheets do', () => {
      expect(section('## Presets')).toContain('A starting sheet begins with the `default` of every `number` field that has one, and then takes the values of the preset\'s `data`');
      expect(entry().templates.get('blank').data).toEqual({ grit: 50, knack: 50, nerve: 50, tinker: 0, hammer: 0, extra_dice: 0 });
      expect(entry().templates.get('pilot').data).toEqual({ calling: 'pilot', grit: 40, knack: 65, nerve: 55, tinker: 0, hammer: 0, extra_dice: 0 });
    });

    it('says a package with no preset named blank still has a blank starting sheet, as it does', () => {
      expect(section('## Presets')).toContain('A package with no preset named `blank` still has a blank starting sheet');
      const pkg = JSON.parse(exampleBytes.toString('utf8')) as JsonValue;
      put(pkg, 'presets', []);
      const read = readSystemPackage(Buffer.from(JSON.stringify(pkg)));
      if (!read.ok) throw new Error('refused');
      const made = packageEntry(read.definition);
      expect(made.ok && made.entry.templates.all().map((template) => [template.key, template.data])).toEqual([['blank', { grit: 50, knack: 50, nerve: 50, tinker: 0, hammer: 0, extra_dice: 0 }]]);
    });

    it('says a resource\'s numbers are whole and a formula\'s maximum is rounded down, as they are', () => {
      expect(section('## Fields')).toContain('what a `max` formula comes to is rounded down, and if that is less than 0 or more than 999,999,999 there is no maximum');
      expect(limits.PACKAGE_NUMBER_MAX).toBe(999_999_999);
      // A tenth of grit 47 and nerve 52 is 9.9.
      const pkg = JSON.parse(exampleBytes.toString('utf8')) as JsonValue;
      put(pkg, 'sheet.sections.3.max.formula', '(grit + nerve) / 10');
      const read = readSystemPackage(Buffer.from(JSON.stringify(pkg)));
      if (!read.ok) throw new Error('refused');
      const made = packageEntry(read.definition);
      expect(made.ok && made.entry.rules.hitPointMaximum({ grit: 47, nerve: 52 })).toBe(9);
      expect(made.ok && made.entry.sheetSchema.safeParse({ stamina: { current: 2.5 } }).success).toBe(false);
    });

    it('says a maximum the player types can be read, and initiative from a field is a whole number, as they are', () => {
      expect(section('## Rolls')).toContain('`maximum`, whether the package gives it or the player types it');
      expect(section('### What a formula can name')).toContain('`maximum`, whether the package gives it or the player types it');
      expect(section('## What the table needs: `table`')).toContain('which settles a character\'s turn only when it is a whole number');
      const pkg = JSON.parse(exampleBytes.toString('utf8')) as JsonValue;
      put(pkg, 'table.initiative', { kind: 'field', field: 'nerve' });
      const read = readSystemPackage(Buffer.from(JSON.stringify(pkg)));
      if (!read.ok) throw new Error('refused');
      const made = packageEntry(read.definition);
      expect(made.ok && made.entry.rules.characterInitiative({ nerve: 55 })).toMatchObject({ kind: 'fixed', value: 55 });
      expect(made.ok && made.entry.rules.characterInitiative({ nerve: 55.5 })).toBeNull();
    });

    it('says a placeholder is rounded down, and one with no number rolls a plain d20, in the initiative roll, as it does', () => {
      expect(section('## What the table needs: `table`')).toContain('In the roll, each placeholder\'s number is rounded down, and a placeholder with no number on a character\'s sheet makes the character roll a plain d20.');
      expect(section('## Rolls')).toContain('A number with a fraction is rounded down, as `floor` does, on the sheet\'s roll button and in initiative alike');
      expect(entry().rules.characterInitiative({})).toBeNull();
      expect(entry().rules.characterInitiative({ knack: 65 })).toMatchObject({ kind: 'roll', expression: '1d10 + 6' });
    });

    it('says a number below zero after a sign is written as a subtraction or an addition, as it is', () => {
      expect(section('## Rolls')).toContain('with `grit` at -3, `1d20 + {grit}` rolls `1d20 - 3`, and `1d20 - {grit}` rolls `1d20 + 3`');
      const pkg = JSON.parse(exampleBytes.toString('utf8')) as JsonValue;
      put(pkg, 'table.initiative.expression', '1d20 + {knack_tens} - {knack_tens}');
      put(pkg, 'sheet.sections.1.fields.4.formula', 'floor(knack / 10) - 9');
      const read = readSystemPackage(Buffer.from(JSON.stringify(pkg)));
      if (!read.ok) throw new Error('refused');
      const made = packageEntry(read.definition);
      // The tens of knack 65, less 9, is -3.
      expect(made.ok && made.entry.rules.characterInitiative({ knack: 65 })).toMatchObject({ kind: 'roll', expression: '1d20 - 3 + 3' });
    });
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

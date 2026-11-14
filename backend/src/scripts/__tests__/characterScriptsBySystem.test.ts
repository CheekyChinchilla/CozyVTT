/**
 * What the validate:characters, migrate:characters and migrate:sheet-fields
 * scripts answer for each game system and for none: the guess a sheet's shape
 * gives and its reason, word for word; the help and the refusals
 * validate:characters prints; and the report each script gives of a run over
 * sheets of every system.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import type { Prisma } from '@prisma/client';
import { prisma, createTestUser, cleanupUsers } from '../../__tests__/helpers/db';
import { getBlankTemplate } from '../../utils/character-templates';
import { LEGACY_GAME_SYSTEMS } from '../../legacy/gameSystemAliases';
import { validateCharacters, parseValidateArgs } from '../validate-characters';
import { inferGameSystem, migrateCharacters } from '../migrate-characters';
import { migrateSheetFields } from '../migrate-sheet-fields';
import { installPackage, uninstallPackage } from '../../__tests__/helpers/installedPackage';

type Sheet = Record<string, unknown>;

let userId: string;
const mine = (): Prisma.CharacterWhereInput => ({ userId });

beforeAll(async () => {
  userId = (await createTestUser({ displayName: 'Scripts by system' })).id;
});

afterAll(async () => {
  await cleanupUsers([userId]);
  await prisma.$disconnect();
});

beforeEach(async () => {
  await prisma.character.deleteMany({ where: { userId } });
});

afterEach(() => {
  jest.restoreAllMocks();
});

async function character(name: string, gameSystem: string | null, data: Sheet) {
  return prisma.character.create({ data: { userId, name, gameSystem, data: data as Prisma.InputJsonValue } });
}

/** A Horror d100 sheet in the shape before 1.7.0, from the server's fixtures of that shape. */
function oldHorrorD100(name: string): Sheet {
  const parsed: unknown = JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../legacy/__fixtures__/horror-d100-sheets/${name}.json`), 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error(`${name}.json holds no sheet`);
  return { ...parsed };
}

const stored = async (id: string) => prisma.character.findUniqueOrThrow({ where: { id }, select: { gameSystem: true, data: true } });

/** Run a script the way `npm run` does, and return how it ended. */
function runScript(file: string, args: string[]) {
  const result = spawnSync(
    path.resolve(__dirname, '../../../node_modules/.bin/ts-node'),
    ['--transpile-only', path.resolve(__dirname, '..', file), ...args],
    { env: process.env, encoding: 'utf8', timeout: 60_000 }
  );
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

// ── migrate:characters ──────────────────────────────────────────────────────

/** The shapes the script looks for, in the order it looks, each with the guess it gives. */
const SHAPES: { name: string; shape: Sheet; guess: ReturnType<typeof inferGameSystem> }[] = [
  {
    name: 'the 5E signature',
    shape: { stats: { strength: { score: 10 }, dexterity: { score: 12 } }, proficiencyBonus: 2 },
    guess: {
      system: 'FIFTH_EDITION',
      confidence: 'high',
      reason: 'Has stats.strength.score, stats.dexterity, and proficiencyBonus (5E signature)',
    },
  },
  {
    name: 'the Fantasy d20 signature',
    shape: { attributes: { strength: { score: 10 }, dexterity: { score: 12 } }, skills: { acrobatics: { proficiencyRank: 1 } } },
    guess: {
      system: 'FANTASY_D20',
      confidence: 'high',
      reason: 'Has attributes.strength.score and proficiencyRank fields (Fantasy d20 signature)',
    },
  },
  {
    name: 'the Horror d100 signature',
    shape: { characteristics: { STR: { regular: 50, half: 25, fifth: 10 } } },
    guess: {
      system: 'HORROR_D100',
      confidence: 'high',
      reason: 'Has STR stored as a value with its half and fifth (the Horror d100 sheet before 1.7.0)',
    },
  },
  {
    name: 'the look of a 5E sheet',
    shape: { class: 'Wizard', level: 3, race: 'Elf', stats: {} },
    guess: { system: 'FIFTH_EDITION', confidence: 'medium', reason: 'Has class, level, race, and stats (likely 5E)' },
  },
  {
    name: 'the look of a Fantasy d20 sheet',
    shape: { ancestry: 'Elf', heritage: 'Woodland', attributes: {} },
    guess: { system: 'FANTASY_D20', confidence: 'medium', reason: 'Has ancestry, heritage, and attributes (likely Fantasy d20)' },
  },
  {
    name: 'the look of a Horror d100 sheet',
    shape: { profession: 'Sailor', era: '1920s', characteristics: {} },
    guess: { system: 'HORROR_D100', confidence: 'medium', reason: 'Has profession, era, and characteristics (likely Horror d100)' },
  },
  {
    name: 'the look of a Horror d100 sheet before 1.7.0',
    // The older sheet's profession and era, from a fixture of it, without its characteristics' numbers.
    shape: { ...oldHorrorD100('v1.6.0-example-minimal'), characteristics: {} },
    guess: {
      system: 'HORROR_D100',
      confidence: 'medium',
      reason: 'Has a profession, an era and characteristics as the sheet before 1.7.0 named them (likely Horror d100)',
    },
  },
];

const NO_GUESS = { system: null, confidence: 'low', reason: 'Insufficient data to infer game system' };

/** Two shapes in one sheet: the keys of both, and the keys inside a key both have. */
function together(shapes: Sheet[]): Sheet {
  const sheet: Sheet = {};
  for (const shape of shapes) {
    for (const [key, value] of Object.entries(shape)) {
      const held = sheet[key];
      sheet[key] = typeof held === 'object' && held !== null && typeof value === 'object' && value !== null ? { ...held, ...value } : value;
    }
  }
  return sheet;
}

describe('migrate:characters guesses a system from a sheet\'s shape', () => {
  it.each(SHAPES)('$name alone', ({ shape, guess }) => {
    expect(inferGameSystem(shape)).toEqual(guess);
  });

  it('a sheet in the shape of two systems is the first confident one in the order the systems are listed', () => {
    const [fifthEdition, fantasyD20, horrorD100, looksFifthEdition, looksFantasyD20, looksHorrorD100, looksOldHorrorD100] = SHAPES;
    expect(inferGameSystem(together([fantasyD20.shape, fifthEdition.shape]))).toEqual(fifthEdition.guess);
    expect(inferGameSystem(together([horrorD100.shape, fantasyD20.shape]))).toEqual(fantasyD20.guess);
    expect(inferGameSystem(together([horrorD100.shape, fifthEdition.shape]))).toEqual(fifthEdition.guess);
    // A confident guess for a later system comes before a loose one for an earlier.
    expect(inferGameSystem(together([looksFifthEdition.shape, fantasyD20.shape]))).toEqual(fantasyD20.guess);
    expect(inferGameSystem(together([looksFifthEdition.shape, looksFantasyD20.shape, horrorD100.shape]))).toEqual(horrorD100.guess);
    // Loose guesses, in the same order.
    expect(inferGameSystem(together([looksFantasyD20.shape, looksFifthEdition.shape]))).toEqual(looksFifthEdition.guess);
    expect(inferGameSystem(together([looksHorrorD100.shape, looksFantasyD20.shape]))).toEqual(looksFantasyD20.guess);
    expect(inferGameSystem(together([looksOldHorrorD100.shape, looksHorrorD100.shape]))).toEqual(looksHorrorD100.guess);
  });

  it('every mix of the shapes gives the guess of the first of them in the order it looks', () => {
    for (let mix = 0; mix < 2 ** SHAPES.length; mix += 1) {
      const mixed = SHAPES.filter((_, i) => mix & (1 << i));
      // Shapes are laid in from the last, so no order of keys helps the first.
      const sheet = together(mixed.map(({ shape }) => shape).reverse());
      expect({ mix: mixed.map(({ name }) => name), guess: inferGameSystem(sheet) }).toEqual({
        mix: mixed.map(({ name }) => name),
        guess: mixed.length > 0 ? mixed[0].guess : NO_GUESS,
      });
    }
  });

  it('nothing that is not a sheet, and nothing in a sheet that only half has a shape', () => {
    const invalid = { system: null, confidence: 'low', reason: 'Invalid or empty data' };
    for (const value of [null, undefined, '', 'sheet', 0, 7, false, true]) expect(inferGameSystem(value)).toEqual(invalid);
    expect(inferGameSystem({})).toEqual(NO_GUESS);
    expect(inferGameSystem([])).toEqual(NO_GUESS);
    expect(inferGameSystem([{ class: 'Wizard', level: 3, race: 'Elf', stats: {} }])).toEqual(NO_GUESS);
    expect(inferGameSystem({ stats: { strength: { score: 10 }, dexterity: { score: 12 } } })).toEqual(NO_GUESS);
    expect(inferGameSystem({ stats: { strength: { score: 10 }, dexterity: {} }, proficiencyBonus: 2 })).toEqual(NO_GUESS);
    expect(inferGameSystem({ attributes: { strength: { score: 10 }, dexterity: { score: 12 } } })).toEqual(NO_GUESS);
    expect(inferGameSystem({ characteristics: { STR: { regular: 50, half: 25 } } })).toEqual(NO_GUESS);
    expect(inferGameSystem({ class: 'Wizard', level: 0, race: 'Elf', stats: {} })).toEqual(NO_GUESS);
    expect(inferGameSystem({ ancestry: 'Elf', heritage: '', attributes: {} })).toEqual(NO_GUESS);
    expect(inferGameSystem({ profession: 'Sailor', era: '1920s' })).toEqual(NO_GUESS);
    const { era: _era, ...olderWithoutEra } = SHAPES[6].shape;
    expect(inferGameSystem(olderWithoutEra)).toEqual(NO_GUESS);
  });

  it('reads the Fantasy d20 signature from Perception as from a skill, and a value stored as null as there', () => {
    const [fifthEdition, fantasyD20] = SHAPES;
    expect(inferGameSystem({ attributes: { strength: { score: 10 }, dexterity: { score: 12 } }, perception: { proficiencyRank: 0 } }))
      .toEqual(fantasyD20.guess);
    expect(inferGameSystem({ stats: { strength: { score: null }, dexterity: { score: null } }, proficiencyBonus: null }))
      .toEqual(fifthEdition.guess);
  });

  it('writes the system alone on a sheet it has no conversion for, and reports what it guessed of each', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const [fifthEdition, fantasyD20, , looksFifthEdition] = SHAPES;
    const sure = await character('Sure', null, fifthEdition.shape);
    const other = await character('Other', null, fantasyD20.shape);
    const loose = await character('Loose', null, looksFifthEdition.shape);
    const nothing = await character('Nothing', null, { notes: 'x' });
    const already = await character('Already', 'HORROR_D100', fifthEdition.shape);

    const report = await migrateCharacters(prisma, { dryRun: false, where: mine() });

    expect(await stored(sure.id)).toEqual({ gameSystem: 'FIFTH_EDITION', data: fifthEdition.shape });
    expect(await stored(other.id)).toEqual({ gameSystem: 'FANTASY_D20', data: fantasyD20.shape });
    expect(await stored(loose.id)).toEqual({ gameSystem: null, data: looksFifthEdition.shape });
    expect(await stored(nothing.id)).toEqual({ gameSystem: null, data: { notes: 'x' } });
    expect(await stored(already.id)).toEqual({ gameSystem: 'HORROR_D100', data: fifthEdition.shape });
    expect({ ...report, changes: [...report.changes].sort((a, b) => a.characterName.localeCompare(b.characterName)) }).toEqual({
      totalCharacters: 5,
      charactersAnalyzed: 5,
      systemsInferred: { FIFTH_EDITION: 2, FANTASY_D20: 1 },
      alreadyAssigned: 1,
      unableToInfer: 1,
      changes: [
        {
          characterId: loose.id, characterName: 'Loose', inferredSystem: 'FIFTH_EDITION', confidence: 'medium',
          reason: 'Has class, level, race, and stats (likely 5E)', applied: false, heldBack: 'medium-confidence guess, never applied',
        },
        {
          characterId: other.id, characterName: 'Other', inferredSystem: 'FANTASY_D20', confidence: 'high',
          reason: 'Has attributes.strength.score and proficiencyRank fields (Fantasy d20 signature)', applied: true,
        },
        {
          characterId: sure.id, characterName: 'Sure', inferredSystem: 'FIFTH_EDITION', confidence: 'high',
          reason: 'Has stats.strength.score, stats.dexterity, and proficiencyBonus (5E signature)', applied: true,
        },
      ],
    });
  });
});

// ── validate:characters ─────────────────────────────────────────────────────

const HELP = `
Character Validation Script

Usage:
  npm run validate:characters                      # Validate all characters
  npm run validate:characters -- --verbose         # Show full error details
  npm run validate:characters -- --system FIFTH_EDITION   # Validate one game system
  npm run validate:characters -- --export          # Export issues to JSON

Options:
  --system <system>   Only this game system: FIFTH_EDITION, FANTASY_D20 or HORROR_D100,
                      in any case, with or without the underscores; the
                      names older versions used work too
  --verbose           Show detailed error messages for each character
  --export            Export validation issues to validation-report.json
  --help              Show this help message

Exits 0 when every character passes, and 1 when one does not or the check
could not run.

Examples:
  npm run validate:characters
  npm run validate:characters -- --system fifthedition --verbose
  npm run validate:characters -- --export --verbose
`;

describe('validate:characters names the game systems', () => {
  it('in its help, word for word, and exits 0', () => {
    for (const flag of ['--help', '-h']) {
      expect(runScript('validate-characters.ts', [flag])).toEqual({ status: 0, stdout: `${HELP}\n`, stderr: '' });
    }
  });

  it('in what it says of a --system it cannot read', () => {
    const missing = { error: '--system needs a game system after it, for example --system FIFTH_EDITION' };
    expect(parseValidateArgs(['--system'])).toEqual(missing);
    expect(parseValidateArgs(['--system', '--verbose'])).toEqual(missing);
    expect(parseValidateArgs(['--system', 'not_a_system'])).toEqual({
      error: 'Unknown game system "not_a_system". Use one of: FIFTH_EDITION, FANTASY_D20, HORROR_D100',
    });
    expect(parseValidateArgs(['--system', ''])).toEqual({
      error: 'Unknown game system "". Use one of: FIFTH_EDITION, FANTASY_D20, HORROR_D100',
    });
    expect(parseValidateArgs(['--verbos'])).toEqual({ error: 'Unknown option "--verbos". Run with --help to see the options.' });
  });

  it('and reads each one in any case, with or without its underscores', () => {
    const read = (value: string) => parseValidateArgs(['--system', value]);
    const only = (gameSystem: string) => ({ gameSystem, verbose: false, export: false, help: false });
    expect(read('FIFTH_EDITION')).toEqual(only('FIFTH_EDITION'));
    expect(read('fifth_edition')).toEqual(only('FIFTH_EDITION'));
    expect(read('Fifth-Edition')).toEqual(only('FIFTH_EDITION'));
    expect(read('fifthedition')).toEqual(only('FIFTH_EDITION'));
    expect(read('FANTASY_D20')).toEqual(only('FANTASY_D20'));
    expect(read('fantasyd20')).toEqual(only('FANTASY_D20'));
    expect(read('fantasy d20')).toEqual(only('FANTASY_D20'));
    expect(read('HORROR_D100')).toEqual(only('HORROR_D100'));
    expect(read('horror_d100')).toEqual(only('HORROR_D100'));
    expect(read('HorrorD100')).toEqual(only('HORROR_D100'));
    expect(read('FIFTH')).toHaveProperty('error');
    expect(read('NONE')).toHaveProperty('error');
  });

  it('and reads the name an older version gave each, written the same ways', () => {
    const old = Object.entries(LEGACY_GAME_SYSTEMS);
    expect(old.map(([, system]) => system).sort()).toEqual(['FANTASY_D20', 'FIFTH_EDITION', 'HORROR_D100']);
    for (const [name, system] of old) {
      for (const written of [name, name.toLowerCase(), name.replace(/_/g, ''), name.toLowerCase().replace(/_/g, '-')]) {
        expect(parseValidateArgs(['--system', written])).toEqual({ gameSystem: system, verbose: false, export: false, help: false });
      }
    }
  });

  it('counts the characters of each system, and those of none apart', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const blank = (system: 'FIFTH_EDITION' | 'FANTASY_D20' | 'HORROR_D100'): Sheet => ({ ...(getBlankTemplate(system).data as Sheet) });
    await character('A', 'FIFTH_EDITION', blank('FIFTH_EDITION'));
    const refused = await character('B', 'FIFTH_EDITION', { ...blank('FIFTH_EDITION'), level: 25 });
    await character('C', 'FANTASY_D20', blank('FANTASY_D20'));
    await character('D', 'HORROR_D100', blank('HORROR_D100'));
    await character('E', null, { level: 25, anything: true });

    const report = await validateCharacters(prisma, { where: mine() });

    expect({ ...report, issues: report.issues.map((issue) => ({ ...issue, errors: issue.errors.map((error) => error.path) })) }).toEqual({
      totalCharacters: 5,
      validCharacters: 3,
      invalidCharacters: 1,
      noGameSystem: 1,
      systemBreakdown: {
        FIFTH_EDITION: { total: 2, valid: 1, invalid: 1 },
        FANTASY_D20: { total: 1, valid: 1, invalid: 0 },
        HORROR_D100: { total: 1, valid: 1, invalid: 0 },
      },
      issues: [{ characterId: refused.id, characterName: 'B', gameSystem: 'FIFTH_EDITION', errors: ['level'] }],
    });

    const one = await validateCharacters(prisma, { gameSystem: 'FANTASY_D20', where: mine() });
    expect(one.totalCharacters).toBe(1);
    expect(one.systemBreakdown).toEqual({ FANTASY_D20: { total: 1, valid: 1, invalid: 0 } });
  });

  it('judges a character of an installed package by the package, under an id that is the name of a member every object has', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const PACKAGE = 'constructor';
    await uninstallPackage(PACKAGE);
    await installPackage(PACKAGE);
    try {
      await character('F', PACKAGE, { name: 'Maren Tolk', grit: 40 });
      const refused = await character('G', PACKAGE, { name: 'Bram Oake', grit: 'forty' });

      const report = await validateCharacters(prisma, { where: mine() });

      expect(report.totalCharacters).toBe(2);
      expect(report.validCharacters).toBe(1);
      expect(report.invalidCharacters).toBe(1);
      expect(Object.keys(report.systemBreakdown)).toEqual([PACKAGE]);
      expect(report.systemBreakdown[PACKAGE]).toEqual({ total: 2, valid: 1, invalid: 1 });
      expect(report.issues.map((issue) => [issue.characterId, issue.errors.map((error) => error.path)])).toEqual([[refused.id, ['grit']]]);
      expect(JSON.parse(JSON.stringify(report)).systemBreakdown).toEqual({ [PACKAGE]: { total: 2, valid: 1, invalid: 1 } });
    } finally {
      await prisma.character.deleteMany({ where: { userId } });
      await uninstallPackage(PACKAGE);
    }
  });

  it('loads the installed packages before it judges, when it is run as a command', () => {
    const source = fs.readFileSync(path.join(__dirname, '../validate-characters.ts'), 'utf8');
    const main = source.slice(source.indexOf('async function main('));
    const loaded = main.indexOf('await loadInstalledSystems(prisma)');
    expect(loaded).toBeGreaterThan(-1);
    expect(main.indexOf('await validateCharacters(prisma')).toBeGreaterThan(loaded);
  });
});

// ── migrate:sheet-fields ────────────────────────────────────────────────────

describe('migrate:sheet-fields over sheets of every system and of none', () => {
  it('moves the older fields of each system, converts a Horror d100 sheet in the older shape, and leaves a Flexible sheet', async () => {
    const fifthEdition = await character('A fifth', 'FIFTH_EDITION', { personalityTraits: 'Brave.', player: 'Old' });
    const fantasyD20 = await character('B fantasy', 'FANTASY_D20', { attacks: [{ name: 'Warhammer', range: 'melee' }] });
    const horrorD100 = await character('C horror', 'HORROR_D100', { playerName: 'Current', player: 'Old' });
    // A sheet in the older shape, given a second player name to keep.
    const older = await character('D old horror', 'HORROR_D100', { ...oldHorrorD100('pre-1.3.0-player'), playerName: 'First' });
    // A Flexible sheet keeps any key, the older sheet's among them.
    const flexibleSheet = { personalityTraits: 'Brave.', attacks: [{ name: 'Warhammer', range: 'melee' }], ...oldHorrorD100('v1.6.0-example-minimal') };
    const flexible = await character('E flexible', null, flexibleSheet);
    const settled = await character('F settled', 'FIFTH_EDITION', { characterName: 'Aldra' });

    const preview = await migrateSheetFields(prisma, { dryRun: true, where: mine() });
    const report = await migrateSheetFields(prisma, { dryRun: false, where: mine() });

    const expected = {
      examined: 6,
      changed: [
        { id: fifthEdition.id, character: 'A fifth', system: 'FIFTH_EDITION', notes: ['moved 1 personality field(s)'] },
        { id: fantasyD20.id, character: 'B fantasy', system: 'FANTASY_D20', notes: ['moved 1 attack(s) to strikes'] },
        { id: older.id, character: 'D old horror', system: 'HORROR_D100', notes: ['converted to the rebuilt Horror d100 sheet', 'kept player: "  Sam Okafor "'] },
      ],
      kept: [
        { id: horrorD100.id, character: 'C horror', system: 'HORROR_D100', notes: ["kept 'player' (\"Old\"): playerName already holds \"Current\""] },
      ],
      unchanged: 2,
      busy: [],
    };
    expect(preview).toEqual(expected);
    expect(report).toEqual(expected);

    expect((await stored(fifthEdition.id)).data).toEqual({ personality: { traits: 'Brave.' }, player: 'Old' });
    expect((await stored(fantasyD20.id)).data).toEqual({ strikes: [{ name: 'Warhammer', type: 'melee' }] });
    expect((await stored(horrorD100.id)).data).toEqual({ playerName: 'Current', player: 'Old' });
    expect((await stored(older.id)).data).toMatchObject({
      characterName: 'Nell Ashby', profession: 'Nurse', playerName: 'First', characteristics: { STR: 8 },
      converted: { from: 1, characteristics: { STR: 40 }, kept: ['player: "  Sam Okafor "'] },
    });
    expect((await stored(flexible.id)).data).toEqual(flexibleSheet);
    expect((await stored(settled.id)).data).toEqual({ characterName: 'Aldra' });

    expect(await migrateSheetFields(prisma, { dryRun: false, where: mine() })).toEqual({ ...expected, changed: [], unchanged: 5 });
  });
});

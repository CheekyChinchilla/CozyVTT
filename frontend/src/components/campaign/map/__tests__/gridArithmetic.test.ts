/**
 * Grid arithmetic is written in coords.ts and nowhere else in the map's code.
 *
 * This refuses, in every file of the map folder, in MapCanvas and in
 * useMapControls, a multiplication or a division by a cell's size
 * (`x * gridSize`, `Math.floor(px / grid.cellPx)`), under that name or one it
 * is given in the file (`const g = map.gridSize`), and a row turned over by
 * hand (`mapHeight - 1 - y`). Ask coords.ts instead: `gridSquaresToPx` for a
 * length, `positionAt`, `tokenRectPx`, `snapPx` and the rest for a place.
 *
 * A file with a reason to do its own is in ALLOWED with how many it has, so
 * one more there fails too. A cell's size passed to a function under another
 * name is not followed.
 *
 * Nor is a grid's kind written by hand, there or in coords.ts: it is the
 * map's own `gridType`, or a map with no grid would be treated as squares.
 *
 * Nor is a kind of hexes compared with by name outside the few files whose
 * matter it is, or the geometry of hexes taken from any file but the few that
 * need it: the rest ask coords.ts, which answers for every kind of map.
 *
 * And a map's scale is read in the whole app by `mapScale` alone, which knows
 * which of its two numbers counts, and no unit is written by hand in the
 * campaign's screens: `distanceText` writes a distance in the map's own.
 */

import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import { GRID_TYPES, HEX_GRID_TYPES } from '@/utils/rules/mapGrid';

const ALLOWED: Record<string, { count: number; why: string }> = {
  'map/gridUnits.ts': { count: 2, why: 'the two lengths coords.ts and hexGrid.ts share' },
  'map/fogSelection.ts': { count: 10, why: 'the fog is a raster with a cell size of its own' },
  'map/layers/drawFog.ts': { count: 6, why: 'the fog is a raster with a cell size of its own' },
  'map/layers/drawOverlays.ts': { count: 2, why: "the fog box's square is a cell of the fog's raster" },
  'map/picturePlacement.ts': { count: 4, why: "turns a picture's own pixels into the map's, and is held to the server's copy of the same sums" },
};

const MAP_CODE = Object.entries(
  import.meta.glob(
    [
      '/src/components/campaign/map/**/*.ts',
      '/src/components/campaign/map/**/*.tsx',
      '/src/components/campaign/MapCanvas.tsx',
      '/src/hooks/useMapControls.ts',
    ],
    { query: '?raw', import: 'default', eager: true }
  ) as Record<string, string>
)
  .filter(([file]) => !file.includes('/__tests__/'))
  .map(([file, text]) => [file.replace(/^\/src\/(components\/campaign\/)?/, ''), text] as const);
const SOURCES = MAP_CODE.filter(([file]) => file !== 'map/coords.ts');

const CELL_SIZE = new Set(['gridSize', 'cellPx']);
const MAP_ROWS = new Set(['mapHeight', 'rows', 'height']);

/** The expression inside any brackets, `!` or fallback (`x ?? 50`). */
function bare(node: ts.Expression): ts.Expression {
  if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) return bare(node.expression);
  const fallback = ts.isBinaryExpression(node)
    && (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || node.operatorToken.kind === ts.SyntaxKind.BarBarToken);
  return fallback ? bare(node.left) : node;
}

/** The last name of `a`, `a.b` or `a?.b`. */
function nameOf(node: ts.Expression): string | null {
  const at = bare(node);
  if (ts.isIdentifier(at)) return at.text;
  return ts.isPropertyAccessExpression(at) ? at.name.text : null;
}

function named(node: ts.Expression, names: ReadonlySet<string>): boolean {
  const name = nameOf(node);
  return name !== null && names.has(name);
}

/** Each piece of grid arithmetic in a file, with its line. */
function gridArithmetic(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const cellSize = new Set(CELL_SIZE);
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && named(node.initializer, cellSize)) cellSize.add(node.name.text);
    if (ts.isBindingElement(node) && node.propertyName && ts.isIdentifier(node.propertyName) && ts.isIdentifier(node.name)
      && cellSize.has(node.propertyName.text)) cellSize.add(node.name.text);
    ts.forEachChild(node, collect);
  };
  collect(source);

  const found: string[] = [];
  const scan = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node)) {
      const { left, right, operatorToken: { kind } } = node;
      const scales = kind === ts.SyntaxKind.AsteriskToken || kind === ts.SyntaxKind.SlashToken
        || kind === ts.SyntaxKind.AsteriskEqualsToken || kind === ts.SyntaxKind.SlashEqualsToken;
      const from = bare(left);
      const turnsRow = kind === ts.SyntaxKind.MinusToken && ts.isBinaryExpression(from)
        && from.operatorToken.kind === ts.SyntaxKind.MinusToken && from.right.getText(source) === '1' && named(from.left, MAP_ROWS);
      if (turnsRow || (scales && (named(left, cellSize) || named(right, cellSize)))) {
        found.push(`${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${node.getText(source)}`);
      }
    }
    ts.forEachChild(node, scan);
  };
  scan(source);
  return found;
}

/** The files a file imports from or exports on from, types included, as they are written. */
function importsOf(text: string): string[] {
  const source = ts.createSourceFile('read.ts', text, ts.ScriptTarget.Latest, true);
  return source.statements.flatMap((node) =>
    (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)
      ? [node.moduleSpecifier.text]
      : []);
}

/** Which of some files import a module by its file's name. One without that name in its text imports it nowhere, and is not parsed. */
function importersOf(name: string, files: readonly (readonly [file: string, text: string])[]): string[] {
  return files
    .filter(([, text]) => text.includes(name) && importsOf(text).some((from) => from === name || from.endsWith(`/${name}`)))
    .map(([file]) => file);
}

describe('the files coords.ts is built on', () => {
  const read = (name: string): string => MAP_CODE.find(([file]) => file === `map/${name}.ts`)?.[1] ?? '';

  it('do not import it back, so each is whole before it is read', () => {
    expect(importsOf(read('coords'))).toContain('./gridUnits');
    expect(importsOf(read('hexGrid'))).toContain('./gridUnits');
    expect(importsOf(read('hexGrid'))).not.toContain('./coords');
    expect(read('gridUnits')).not.toBe('');
    expect(importsOf(read('gridUnits'))).toEqual([]);
  });

  it.each([
    ["import { a } from './coords';", ['./coords']],
    ["import type { A } from './coords';", ['./coords']],
    ["export { a } from './coords';", ['./coords']],
    ["const a = './coords';", []],
  ])('are read from %s', (code, files) => {
    expect(importsOf(code)).toEqual(files);
  });
});

const GRID_KINDS: ReadonlySet<string> = new Set(GRID_TYPES);

/** Each grid whose kind is written in the file as a word (`type: 'square'`), with its line. */
function kindsByHand(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const scan = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && ['type', 'gridType'].includes(node.name.getText(source))
      && ts.isStringLiteral(node.initializer) && GRID_KINDS.has(node.initializer.text)) {
      found.push(`${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${node.getText(source)}`);
    }
    ts.forEachChild(node, scan);
  };
  scan(source);
  return found;
}

describe("a grid's kind", () => {
  it('is looked for in the module itself too', () => {
    expect(MAP_CODE.map(([file]) => file)).toContain('map/coords.ts');
  });

  it.each(MAP_CODE)('is not written by hand in %s', (file, text) => {
    expect(kindsByHand(file, text)).toEqual([]);
  });

  it.each([
    ["const grid = { type: 'square', cellPx: 50 };", 1],
    ["const view = { ...at, gridType: 'none' };", 1],
    ['const grid = { type: map.gridType, cellPx: map.gridSize };', 0],
    ["const token = { type: 'npc' };", 0],
  ])('is found in %s: %i', (code, count) => {
    expect(kindsByHand('made.ts', code)).toHaveLength(count);
  });
});

const APP = Object.entries(
  import.meta.glob(['/src/**/*.ts', '/src/**/*.tsx', '!/src/**/*.test.*', '!/src/**/__tests__/**'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
).map(([file, text]) => [file.replace(/^\/src\//, ''), text] as const);

const HEX_KINDS: ReadonlySet<string> = new Set(HEX_GRID_TYPES);

/** Each place a file asks whether something is one of the two kinds of hexes by its name, with its line. */
function hexesByName(file: string, text: string): string[] {
  if (!HEX_GRID_TYPES.some((type) => text.includes(type))) return [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const names = (node: ts.Node): boolean => ts.isStringLiteralLike(node) && HEX_KINDS.has(node.text);
  const compares: ReadonlySet<ts.SyntaxKind> = new Set([
    ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken,
  ]);
  const found: string[] = [];
  const scan = (node: ts.Node): void => {
    const compared = ts.isBinaryExpression(node) && compares.has(node.operatorToken.kind) && (names(node.left) || names(node.right));
    if (compared || (ts.isCaseClause(node) && names(node.expression))) {
      found.push(`${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${node.getText(source)}`);
    }
    ts.forEachChild(node, scan);
  };
  scan(source);
  return found;
}

/** The files that may ask which of the two kinds of hexes a map has: where the hexes are, and nothing else. What differs between the two elsewhere is looked up by the kind. */
const MAY_NAME_HEXES = ['components/campaign/map/hexGrid.ts', 'utils/rules/hexPlaces.ts'];
/** The files that may take the geometry of hexes itself, each for what coords.ts does not answer. */
const MAY_TAKE_HEXES: Record<string, string> = {
  'components/campaign/map/aoeGeometry.ts': 'says where a cone or a line leaves one',
  'components/campaign/map/coords.ts': 'answers for hexes to the rest of the map',
  'components/campaign/map/layers/drawHexGrid.ts': 'draws their sides',
  'components/campaign/map/standing.ts': 'says which one a token is on',
  'utils/geometry.ts': 'counts them between two points',
};

describe('hexes', () => {
  it('are named by the files whose matter they are, and no other', () => {
    expect(APP.filter(([file, text]) => hexesByName(file, text).length > 0).map(([file]) => file).sort()).toEqual([...MAY_NAME_HEXES].sort());
  });

  it('are taken from the file both projects hold by hexGrid.ts alone, for the page', () => {
    expect(importersOf('hexPlaces', APP)).toEqual(['components/campaign/map/hexGrid.ts']);
  });

  it('are worked out by hexGrid.ts for the files listed, and no other', () => {
    expect(importersOf('hexGrid', APP).sort()).toEqual(Object.keys(MAY_TAKE_HEXES).sort());
  });

  it.each([
    ["import { hexAt } from './hexGrid';", true],
    ["import type { Hex } from '@/components/campaign/map/hexGrid';", true],
    ["export * from '../hexGrid';", true],
    ["import { drawHexGrid } from './layers/drawHexGrid';", false],
    ["// './hexGrid' has them\nconst file = './hexGrid';", false],
  ])('are found taken in %s: %s', (code, taken) => {
    expect(importersOf('hexGrid', [['made.ts', code]])).toEqual(taken ? ['made.ts'] : []);
  });

  it.each([
    ["const rows = grid.type === 'hex-rows';", 1],
    ["if ('hex-columns' !== map.gridType) return;", 1],
    ["switch (type) { case 'hex-rows': return 1; }", 1],
    ["const words = { 'hex-rows': 'Hexes in rows' };", 0],
    ["const other = type === 'square';", 0],
  ])('are found by name in %s: %i', (code, count) => {
    expect(hexesByName('made.ts', code)).toHaveLength(count);
  });
});

const SCALE_FIELDS: ReadonlySet<string> = new Set(['feetPerSquare', 'distancePerCell', 'distanceUnit']);

/** Each place a file reads one field of a map's scale, with its line. Setting one, as a request does, is no reading. */
function scaleReads(file: string, text: string): string[] {
  if (![...SCALE_FIELDS].some((field) => text.includes(field))) return [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const scan = (node: ts.Node): void => {
    const field = ts.isPropertyAccessExpression(node) ? node.name.text
      : ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression) ? node.argumentExpression.text
        : ts.isBindingElement(node) ? (node.propertyName ?? node.name).getText(source)
          : null;
    const set = ts.isBinaryExpression(node.parent) && node.parent.left === node && node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
    if (field !== null && SCALE_FIELDS.has(field) && !set) {
      found.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${node.getText(source)}`);
    }
    ts.forEachChild(node, scan);
  };
  ts.forEachChild(source, scan);
  return found;
}

/** Each text in a file that names feet, with its line. */
function feetByHand(file: string, text: string): string[] {
  if (!/\b(ft|feet)\b/i.test(text)) return [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const scan = (node: ts.Node): void => {
    const words = ts.isStringLiteralLike(node) || ts.isJsxText(node)
      || node.kind === ts.SyntaxKind.TemplateHead || node.kind === ts.SyntaxKind.TemplateMiddle || node.kind === ts.SyntaxKind.TemplateTail;
    if (words && /\b(ft|feet)\b/i.test(node.getText(source))) {
      found.push(`${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${node.getText(source).trim()}`);
    }
    ts.forEachChild(node, scan);
  };
  scan(source);
  return found;
}

/** A creature's speed and senses are its rules' own words, in feet on any map. */
const FEET_ALLOWED: Record<string, { count: number; why: string }> = {
  'components/campaign/CreatureLibrary.tsx': { count: 2, why: "a creature's speed and senses" },
  'components/campaign/npc-stat-blocks/StatBlockEditor.tsx': { count: 1, why: "a creature's speed" },
  'components/campaign/npc-stat-blocks/creatureModel.ts': { count: 1, why: "a creature's speed" },
  'components/campaign/map/aoeSize.ts': { count: 1, why: "asks whether the map's unit is feet, whose smallest area and line are 5 ft" },
};
const CAMPAIGN_CODE = APP.filter(([file]) => file.startsWith('components/campaign/'));

describe("a map's scale", () => {
  it("is read in utils/rules/mapGrid.ts and nowhere else", () => {
    expect(APP.map(([file]) => file)).toEqual(expect.arrayContaining(['utils/rules/mapGrid.ts', 'components/campaign/EditMapModal.tsx', 'pages/CampaignPage.tsx']));
    const read = APP.flatMap(([file, text]) => scaleReads(file, text));
    expect(read.filter((at) => !at.startsWith('utils/rules/mapGrid.ts:'))).toEqual([]);
    expect(read).toHaveLength(5);
  });

  it.each([
    ['const feet = map.feetPerSquare ?? 5;', 1],
    ['const unit = currentMap?.distanceUnit;', 1],
    ["const cell = map['distancePerCell'];", 1],
    ['const { distanceUnit: unit, feetPerSquare } = map;', 2],
    ['const sent = { distanceUnit: scale.unit, distancePerCell: scale.perCell };', 0],
    ['data.distancePerCell = scale.perCell;', 0],
  ])('is found read in %s: %i', (code, count) => {
    expect(scaleReads('made.ts', code)).toHaveLength(count);
  });

  it('is written in its own unit in every campaign screen', () => {
    expect(CAMPAIGN_CODE.map(([file]) => file)).toEqual(expect.arrayContaining(Object.keys(FEET_ALLOWED)));
    const byHand = CAMPAIGN_CODE.map(([file, text]) => ({ file, found: feetByHand(file, text) }))
      .filter(({ file, found }) => found.length !== (FEET_ALLOWED[file]?.count ?? 0));
    expect(byHand).toEqual([]);
  });

  it.each([
    ['const label = `${n} ft`;', 1],
    ['const label = `${n} ft of ${m}`;', 1],
    ["const hint = 'How many feet';", 1],
    ['const at = <p>{n} ft diagonals</p>;', 1],
    ['// 12 squares is 60 ft\nconst left = "left";', 0],
  ])('is found in feet by hand in %s: %i', (code, count) => {
    expect(feetByHand('made.tsx', code)).toHaveLength(count);
  });
});

describe('grid arithmetic outside coords.ts', () => {
  it('is looked for in the files that would hold it', () => {
    const files = SOURCES.map(([file]) => file);
    expect(files).toEqual(expect.arrayContaining(['MapCanvas.tsx', 'hooks/useMapControls.ts', 'map/tokenHold.ts', ...Object.keys(ALLOWED)]));
  });

  it.each(SOURCES)('is none in %s, or what is allowed there', (file, text) => {
    const found = gridArithmetic(file, text);
    expect(found.length === (ALLOWED[file]?.count ?? 0) ? [] : found).toEqual([]);
  });
});

describe('what counts as grid arithmetic', () => {
  it.each([
    'const px = squares * gridSize;',
    'const px = viewport.gridSize * 2;',
    'const col = Math.floor(x / gridSize);',
    'const col = Math.floor(x / (map.gridSize ?? 50));',
    'const px = 3 * grid.cellPx;',
    'const gs = map.gridSize; const px = x * gs;',
    'const { zoom, gridSize: gs } = viewport; const px = gs / 2;',
    'const top = (mapHeight - 1 - y);',
    'const row = map.height - 1 - y;',
  ])('%s', (code) => {
    expect(gridArithmetic('made.ts', code)).toHaveLength(1);
  });

  it.each([
    'const px = gridSquaresToPx(2, viewport.gridSize);',
    'const last = rows - 1;',
    '// x * gridSize',
    'const area = width * height;',
  ])('and not %s', (code) => {
    expect(gridArithmetic('made.ts', code)).toEqual([]);
  });
});

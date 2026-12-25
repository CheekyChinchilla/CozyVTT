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
 */

import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import { GRID_TYPES } from '@/utils/rules/mapGrid';

const ALLOWED: Record<string, { count: number; why: string }> = {
  'map/fogSelection.ts': { count: 10, why: 'the fog is a raster with a cell size of its own' },
  'map/layers/drawFog.ts': { count: 6, why: 'the fog is a raster with a cell size of its own' },
  'map/layers/drawOverlays.ts': { count: 2, why: "the fog box's square is a cell of the fog's raster" },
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

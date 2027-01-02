/**
 * The map's grid arithmetic, pinned on a square map: the square under a
 * pointer, the square a carried token lands on, an arrow key's step, the fog
 * cell a token is judged by, and the pixels a token, the ruler and the lights
 * are drawn at. Token positions count y from the bottom row; pixels count
 * from the top left.
 */

import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useMapControls } from '@/hooks/useMapControls';
import { TokenLayer, TokenType, type Position, type Size, type Token } from '@/types';
import type { LightSource } from '@/types/walls';
import { recordDrawing, recordingContext } from '@/test/recordingCanvas';
import { drawTokens, type TokenDrawState } from '../layers/drawTokens';
import { drawDynamicLighting, drawLightIcons } from '../layers/drawLights';
import { drawGrid } from '../layers/drawGrid';
import { drawAoEOverlay, drawRuler, type AoEConfig } from '../layers/drawOverlays';
import { mapSizePx, type Viewport } from '../layers/types';
import { carriedSquare } from '../tokenHold';
import { isTokenVisibleTo, pickTokenAt } from '../tokenHitTest';
import { squareFromArrow, type ArrowKey } from '../selection';
import { autoPlacement, forgetViewCentre, publishViewCentre } from '../viewCentre';
import { computeVisionState } from '../vision';

const { recorded } = recordDrawing();

const sized = (n: number): Size => ({ width: n, height: n });

function token(position: Position, size: Size, extra: Partial<Token> = {}): Token {
  return {
    id: 't1', name: 'Heron', characterId: null, imageUrl: '/heron.png', position, size,
    layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
    type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, initiative: null, displayMode: 'full-art',
    ...extra,
  };
}

/** 20 squares by 15, 50 pixels each: 1000 by 750 pixels. */
const MAP = { gridSize: 50, mapWidth: 20, mapHeight: 15, gridType: 'square' as const };
const viewport: Viewport = { zoom: 1, panOffset: { x: 0, y: 0 }, ...MAP };
/** An odd square, whose middle is half a pixel. */
const odd: Viewport = { zoom: 1, panOffset: { x: 0, y: 0 }, gridSize: 57, mapWidth: 10, mapHeight: 8, gridType: 'square' };

describe('the square under a pointer', () => {
  const at = (x: number, y: number) => renderHook(() => useMapControls(MAP)).result.current.screenToGrid({ x, y });

  it.each([
    ['the top left corner of the map', [0, 0], [0, 14]],
    ['just short of a square\'s right edge', [49.999, 10], [0, 14]],
    ['on a square\'s right edge', [50, 10], [1, 14]],
    ['just short of a square\'s bottom edge', [10, 49.999], [0, 14]],
    ['on a square\'s bottom edge', [10, 50], [0, 13]],
    ['on the corner four squares share', [50, 50], [1, 13]],
    ['just up and left of that corner', [49.999, 49.999], [0, 14]],
    ['a square\'s middle', [175, 125], [3, 12]],
    ['just inside the bottom right corner of the map', [999.999, 749.999], [19, 0]],
    ['on the bottom right corner of the map', [1000, 750], [20, -1]],
    ['just past the top left corner of the map', [-0.001, -0.001], [-1, 15]],
  ])('for %s', (_where, [x, y], [col, row]) => {
    expect(at(x, y)).toEqual({ x: col, y: row });
  });

  it('is the same square for the same map point, zoomed and panned', () => {
    const { result, rerender } = renderHook(() => useMapControls(MAP));
    result.current.fitToScreen(500, 500);
    rerender();
    const { zoom, panOffset, screenToGrid } = result.current;
    expect(zoom).not.toBe(1);
    expect(screenToGrid({ x: 175 * zoom + panOffset.x, y: 125 * zoom + panOffset.y })).toEqual({ x: 3, y: 12 });
  });

  it('is fitted to the screen by the size of the map in pixels', () => {
    const { result, rerender } = renderHook(() => useMapControls(MAP));
    result.current.fitToScreen(800, 800);
    rerender();
    // 1000 by 750 in nine tenths of 800: the width decides.
    expect(result.current.zoom).toBeCloseTo(0.72);
    expect(result.current.panOffset.x).toBeCloseTo(40);
    expect(result.current.panOffset.y).toBeCloseTo(130);
  });
});

describe('the square a carried token lands on', () => {
  const map = { width: 10, height: 8, gridType: 'square' as const };
  const none = { x: 0, y: 0 };

  it.each([
    [1, 'left', { x: -4, y: 3 }, { x: 0, y: 3 }],
    [1, 'right', { x: 14, y: 3 }, { x: 9, y: 3 }],
    [1, 'bottom', { x: 4, y: -5 }, { x: 4, y: 0 }],
    [1, 'top', { x: 4, y: 20 }, { x: 4, y: 7 }],
    [2, 'left', { x: -4, y: 3 }, { x: 0, y: 3 }],
    [2, 'right', { x: 9, y: 3 }, { x: 8, y: 3 }],
    [2, 'bottom', { x: 4, y: -1 }, { x: 4, y: 0 }],
    [2, 'top', { x: 4, y: 7 }, { x: 4, y: 6 }],
    [3, 'left', { x: -1, y: 3 }, { x: 0, y: 3 }],
    [3, 'right', { x: 8, y: 3 }, { x: 7, y: 3 }],
    [3, 'bottom', { x: 4, y: -1 }, { x: 4, y: 0 }],
    [3, 'top', { x: 4, y: 6 }, { x: 4, y: 5 }],
  ])('keeps a token of size %i whole at the %s edge', (size, _edge, square, lands) => {
    expect(carriedSquare({ square, offset: none }, sized(size), map)).toEqual(lands);
  });

  it.each([1, 2, 3])('puts a token of size %i on the last square it fits, and no further in', (size) => {
    const far = { x: map.width - size, y: map.height - size };
    expect(carriedSquare({ square: far, offset: none }, sized(size), map)).toEqual(far);
  });

  it('keeps the square it was taken by under the pointer', () => {
    expect(carriedSquare({ square: { x: 6, y: 5 }, offset: { x: 2, y: 1 } }, sized(3), map)).toEqual({ x: 4, y: 4 });
    expect(carriedSquare({ square: { x: 1, y: 0 }, offset: { x: 2, y: 2 } }, sized(3), map)).toEqual({ x: 0, y: 0 });
  });

  it('fits a token wider and higher than its map to the bottom left corner', () => {
    expect(carriedSquare({ square: { x: 5, y: 5 }, offset: none }, sized(12), map)).toEqual({ x: 0, y: 0 });
  });

  it('is a whole square, whatever fraction it is given', () => {
    expect(carriedSquare({ square: { x: 3, y: 4.75 }, offset: { x: 0.5, y: 0 } }, sized(1), map)).toEqual({ x: 2, y: 4 });
  });
});

describe("an arrow key's step", () => {
  const map = { width: 10, height: 8, gridType: 'square' as const };
  const last = (size: number) => ({ x: 10 - size, y: 8 - size });

  it.each([1, 2, 3])('stops a token of size %i at each edge', (size) => {
    const end = last(size);
    const step = (from: Position, key: ArrowKey, squares: number) => squareFromArrow(from, sized(size), key, squares, map);
    expect(step({ x: 0, y: 2 }, 'ArrowLeft', 1)).toEqual({ x: 0, y: 2 });
    expect(step({ x: 2, y: 0 }, 'ArrowDown', 1)).toEqual({ x: 2, y: 0 });
    expect(step({ x: end.x, y: 2 }, 'ArrowRight', 1)).toEqual({ x: end.x, y: 2 });
    expect(step({ x: 2, y: end.y }, 'ArrowUp', 1)).toEqual({ x: 2, y: end.y });
    // One short of the edge, five squares go one.
    expect(step({ x: 1, y: 2 }, 'ArrowLeft', 5)).toEqual({ x: 0, y: 2 });
    expect(step({ x: 2, y: 1 }, 'ArrowDown', 5)).toEqual({ x: 2, y: 0 });
    expect(step({ x: end.x - 1, y: 2 }, 'ArrowRight', 5)).toEqual({ x: end.x, y: 2 });
    expect(step({ x: 2, y: end.y - 1 }, 'ArrowUp', 5)).toEqual({ x: 2, y: end.y });
  });

  it('puts a token wider and higher than its map in the bottom left corner', () => {
    expect(squareFromArrow({ x: 3, y: 3 }, sized(12), 'ArrowRight', 1, map)).toEqual({ x: 0, y: 0 });
  });

  it('brings a token that stands between squares onto a whole one', () => {
    expect(squareFromArrow({ x: 2.5, y: 3.25 }, sized(1), 'ArrowRight', 1, map)).toEqual({ x: 4, y: 3 });
  });
});

describe('the square a token with no drop position starts from', () => {
  it.each([
    ['past the bottom left corner', { x: -3, y: -1 }, { x: 0, y: 0 }],
    ['past the top right corner', { x: 25, y: 15 }, { x: 19, y: 14 }],
    ['on the last square', { x: 19, y: 14 }, { x: 19, y: 14 }],
  ])('is kept on the map for a view centred %s', (_where, seen, starts) => {
    publishViewCentre('map-p', seen);
    expect(autoPlacement({ id: 'map-p', width: 20, height: 15, gridType: 'square' }, { size: sized(1) }).position).toEqual(starts);
    forgetViewCentre('map-p');
  });

  it('is the whole square at the middle of a map an odd number of squares across', () => {
    expect(autoPlacement({ id: 'map-q', width: 21, height: 15, gridType: 'square' }, { size: sized(1) }).position).toEqual({ x: 10, y: 7 });
  });
});

describe('the token under a square', () => {
  it.each([1, 2, 3])('is found on every square a token of size %i covers, and on none beside it', (size) => {
    const heron = token({ x: 4, y: 3 }, sized(size));
    const found: string[] = [];
    for (let x = 2; x < 9; x++) for (let y = 1; y < 8; y++) if (pickTokenAt([heron], { position: { x, y }, point: { x: x + 0.5, y: y + 0.5 }, images: new Map() }, { width: 20, height: 15, gridType: 'square' })) found.push(`${x},${y}`);
    const covered: string[] = [];
    for (let x = 4; x < 4 + size; x++) for (let y = 3; y < 3 + size; y++) covered.push(`${x},${y}`);
    expect(found).toEqual(covered);
  });
});

describe('the fog cell a token is judged by', () => {
  /** Every cell, row by row from the top, that alone shows the token to a player. */
  const showing = (position: Position, size: Size): number[] => {
    const cells: number[] = [];
    for (let cell = 0; cell < 80; cell++) {
      const view = {
        isGM: false, revealedCells: new Set([cell]), isOwnToken: () => false, gmShowSpiritTokens: false, mapWidth: 10, mapHeight: 8,
      };
      if (isTokenVisibleTo(token(position, size), view)) cells.push(cell);
    }
    return cells;
  };

  it.each([
    [1, { x: 0, y: 0 }, 0, 7],
    [1, { x: 9, y: 7 }, 9, 0],
    [2, { x: 4, y: 3 }, 4, 4],
    [3, { x: 4, y: 3 }, 5, 3],
    [3, { x: 7, y: 5 }, 8, 1],
  ])('for size %i at %j is column %i, row %i from the top', (size, position, col, row) => {
    expect(showing(position, sized(size))).toEqual([row * 10 + col]);
  });
});

describe('the size of a map in pixels', () => {
  it('is its squares times their size', () => {
    expect(mapSizePx(viewport)).toEqual({ w: 1000, h: 750 });
    expect(mapSizePx(odd)).toEqual({ w: 570, h: 456 });
  });

  it('has a grid line at each square and at both edges', () => {
    const { ctx, calls } = recordingContext(document.createElement('canvas'));
    drawGrid(ctx, { gridColor: 'black', view: null }, { ...odd, mapWidth: 2, mapHeight: 1 });
    const lines = calls.filter((c) => c.method === 'moveTo' || c.method === 'lineTo').map((c) => c.args);
    expect(lines).toEqual([
      [0, 0], [0, 57], [57, 0], [57, 57], [114, 0], [114, 57],
      [0, 0], [114, 0], [0, 57], [114, 57],
    ]);
  });
});

describe("a token's rectangle in pixels", () => {
  const art = new Image();
  const state = (tokens: Token[], extra: Partial<TokenDrawState> = {}): TokenDrawState => ({
    tokens, tokenImages: new Map([['t1', art]]), animatingTokens: new Map(), heldAt: {}, now: 0,
    draggedToken: null, heldDrawnAt: null, hoverTokenId: null, revealedCells: null,
    isGM: true, gmShowSpiritTokens: true, gmViewBothPlanes: false, spiritAccentColor: '#000000',
    characterHpCache: {}, isOwnToken: () => false, currentTurnTokenId: null, pulsePhase: 0.5, peekTokenId: null, selectedTokenId: null,
    ...extra,
  });
  /** Where the token's picture is drawn: x, y, width, height. */
  const drawnAt = (s: TokenDrawState, view: Viewport): unknown[][] => {
    const { ctx, calls } = recordingContext(document.createElement('canvas'));
    drawTokens(ctx, s, view);
    return calls.filter((c) => c.method === 'drawImage').map((c) => c.args.slice(1));
  };

  it.each([
    [1, { x: 0, y: 0 }, [0, 700, 50, 50]],
    [1, { x: 19, y: 14 }, [950, 0, 50, 50]],
    [2, { x: 0, y: 0 }, [0, 650, 100, 100]],
    [2, { x: 18, y: 13 }, [900, 0, 100, 100]],
    [3, { x: 4, y: 5 }, [200, 350, 150, 150]],
  ])('for size %i at %j', (size, position, rect) => {
    expect(drawnAt(state([token(position, sized(size))]), viewport)).toEqual([rect]);
  });

  it('is as wide and as high as the token on a map of odd squares', () => {
    expect(drawnAt(state([token({ x: 2, y: 1 }, { width: 3, height: 1 })]), odd)).toEqual([[114, 342, 171, 57]]);
  });

  it('is where someone else is carrying it, and part way along a move', () => {
    const heron = token({ x: 0, y: 0 }, sized(1));
    expect(drawnAt(state([heron], { heldAt: { t1: { x: 3, y: 4 } } }), viewport)).toEqual([[150, 500, 50, 50]]);
    const moving = new Map([['t1', { fromX: 0, fromY: 0, toX: 8, toY: 8, startTime: 0, duration: 100 }]]);
    // Halfway through its time a move is seven eighths done.
    expect(drawnAt(state([heron], { animatingTokens: moving, now: 50 }), viewport)).toEqual([[350, 350, 50, 50]]);
  });

  it('is the carrying pointer\'s for the token this page holds', () => {
    const heron = token({ x: 0, y: 0 }, sized(2));
    expect(drawnAt(state([heron], { draggedToken: heron, heldDrawnAt: { x: 5, y: 6 } }), viewport)).toEqual([[250, 350, 100, 100]]);
  });
});

describe('the ruler', () => {
  it.each([
    [viewport, { x: 0, y: 0 }, { x: 19, y: 14 }, [25, 725], [975, 25]],
    [odd, { x: 2, y: 1 }, { x: 2, y: 7 }, [142.5, 370.5], [142.5, 28.5]],
  ])('runs from the middle of one square to the middle of the other', (view, origin, target, from, to) => {
    const { ctx, calls } = recordingContext(document.createElement('canvas'));
    drawRuler(ctx, { origin, target, color: 'amber', map: { gridType: 'square', feetPerSquare: 5, distancePerCell: null, distanceUnit: 'ft', diagonalRule: 'flat' } }, view);
    expect(calls.find((c) => c.method === 'moveTo')?.args).toEqual(from);
    expect(calls.find((c) => c.method === 'lineTo')?.args).toEqual(to);
  });
});

describe('a spell area', () => {
  const draw = (config: AoEConfig, exact: boolean, view: Viewport) => {
    const { ctx, calls } = recordingContext(document.createElement('canvas'));
    drawAoEOverlay(ctx, {
      config, anchor: { point: { x: 130, y: 260 }, exact }, hoverMapPx: null, aimMapPx: null, hoverExact: false,
      scale: { perCell: 5, unit: 'ft' }, coneRule: 'width-equals-distance',
    }, view);
    return calls;
  };

  it('is centred on the square it is placed in, its radius in squares', () => {
    const calls = draw({ shape: 'sphere', size: 20 }, false, viewport);
    expect(calls.find((c) => c.method === 'arc')?.args.slice(0, 3)).toEqual([125, 275, 200]);
  });

  it('sits on the exact point where it is placed freely', () => {
    const calls = draw({ shape: 'cube', size: 10 }, true, viewport);
    expect(calls.find((c) => c.method === 'rect')?.args).toEqual([80, 210, 100, 100]);
  });

  it('sits on the exact point, its size in squares of the scale, on a map with no grid however it was placed', () => {
    const free: Viewport = { ...viewport, gridType: 'none' };
    expect(draw({ shape: 'sphere', size: 20 }, false, free).find((c) => c.method === 'arc')?.args.slice(0, 3)).toEqual([130, 260, 200]);
    expect(draw({ shape: 'cube', size: 10 }, false, free).find((c) => c.method === 'rect')?.args).toEqual([80, 210, 100, 100]);
    // A cone or a line starts at the point itself.
    expect(draw({ shape: 'cone', size: 10 }, false, free).find((c) => c.method === 'moveTo')?.args).toEqual([130, 260]);
  });

  it('leaves its square by the middle of the side it is aimed at, as wide as its squares', () => {
    const calls = draw({ shape: 'line', size: 30, width: 10 }, false, viewport);
    const corners = calls.filter((c) => c.method === 'moveTo' || c.method === 'lineTo').map((c) => c.args.map(Number));
    [[150, 325], [450, 325], [450, 225], [150, 225]].forEach(([x, y], i) => {
      expect(corners[i][0]).toBeCloseTo(x);
      expect(corners[i][1]).toBeCloseTo(y);
    });
  });
});

describe('the lights', () => {
  const lamp: LightSource = { id: 'l1', x: 100, y: 100, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true };

  it('are ringed at their radii, in squares, for the GM', () => {
    const { ctx, calls } = recordingContext(document.createElement('canvas'));
    drawLightIcons(ctx, { lights: [lamp], selectedLightId: 'l1', lightMode: null, isGM: true }, odd);
    expect(calls.filter((c) => c.method === 'arc').slice(0, 2).map((c) => c.args.slice(0, 3))).toEqual([[100, 100, 228], [100, 100, 114]]);
  });

  /** The lighting layer for one token, with the calls its own canvas and its coverage canvas had. */
  const light = (viewer: Token, view: Viewport) => {
    const vision = computeVisionState([viewer], [lamp], [], view);
    const { ctx, calls } = recordingContext(document.createElement('canvas'));
    const coverage: { current: HTMLCanvasElement | null } = { current: null };
    drawDynamicLighting(ctx, {
      myTokens: [viewer], enabledLights: [lamp], ...vision, globalIllumination: false,
      lightingCanvas: { current: null }, coverageCanvas: coverage, lightCanvas: { current: null },
      explored: null, terrainCanvas: null, memoryMaskCanvas: { current: null }, memoryCanvas: { current: null },
      dpr: 1, compositeCache: { current: null },
    }, view);
    const covered = coverage.current ? recorded.get(coverage.current) ?? [] : [];
    return { vision, calls, covered };
  };

  it.each([
    [viewport, { x: 0, y: 0 }, 1, [25, 725]],
    [viewport, { x: 18, y: 13 }, 2, [950, 50]],
    [odd, { x: 4, y: 3 }, 3, [313.5, 199.5]],
  ])('and a viewer\'s own glow and own ground are centred on its token', (view, position, size, [cx, cy]) => {
    const { vision, calls, covered } = light(token(position, sized(size), { sightRadius: 12 }), view);
    const cell = view.gridSize;
    expect([vision.tokenSight[0].cx, vision.tokenSight[0].cy]).toEqual([cx, cy]);
    // Its glow reaches a quarter of its sight, and never under two squares.
    expect(calls.find((c) => c.method === 'createRadialGradient')?.args).toEqual([cx, cy, 0, cx, cy, 3 * cell]);
    // The ground it always sees is the circle its own box holds.
    expect(covered.find((c) => c.method === 'arc')?.args.slice(0, 3)).toEqual([cx, cy, (size / 2) * cell]);
  });

  it('leave out a viewer with no place on the map, whose glow a canvas would refuse', () => {
    const { calls, covered } = light(token(JSON.parse('{"x":null,"y":"2"}'), sized(1), { sightRadius: 12 }), viewport);
    const drawn = calls.filter((c) => c.method === 'createRadialGradient').map((c) => c.args);
    expect(drawn).toEqual([[100, 100, 0, 100, 100, 100], [100, 100, 80, 100, 100, 200]]);
    expect(covered.filter((c) => c.method === 'arc')).toEqual([]);
  });

  it('are drawn where a stored colour cannot be read', () => {
    const { color: _color, ...uncoloured } = lamp;
    for (const odd_ of [uncoloured, { ...lamp, color: 'red' }, { ...lamp, color: 5 }]) {
      const lights = JSON.parse(JSON.stringify([odd_])) as LightSource[];
      const viewer = token({ x: 0, y: 0 }, sized(1));
      const { ctx, calls } = recordingContext(document.createElement('canvas'));
      drawDynamicLighting(ctx, {
        myTokens: [viewer], enabledLights: lights, ...computeVisionState([viewer], lights, [], viewport), globalIllumination: false,
        lightingCanvas: { current: null }, coverageCanvas: { current: null }, lightCanvas: { current: null },
        explored: null, terrainCanvas: null, memoryMaskCanvas: { current: null }, memoryCanvas: { current: null },
        dpr: 1, compositeCache: { current: null },
      }, viewport);
      expect(calls.filter((c) => c.method === 'createRadialGradient')).toHaveLength(3);
    }
  });

  it('glow out to their bright and dim radii', () => {
    const { calls } = light(token({ x: 0, y: 0 }, sized(1)), viewport);
    const glows = calls.filter((c) => c.method === 'createRadialGradient').map((c) => c.args);
    expect(glows).toEqual([
      [25, 725, 0, 25, 725, 100],
      [100, 100, 0, 100, 100, 100],
      [100, 100, 80, 100, 100, 200],
    ]);
  });
});

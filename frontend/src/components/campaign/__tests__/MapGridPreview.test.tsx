/**
 * The grid preview in Create Map and Edit Map, at the screen's pixel ratio.
 *
 * Its canvas held one pixel per CSS pixel, so on a phone or a high-density
 * screen the picture and the grid lines were drawn soft, at a third of the
 * pixels on a phone. It now holds the preview's 280 CSS pixels times the
 * ratio the map's own canvases use (`effectiveDpr`), and draws through one
 * transform, so what it draws is placed as before.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import MapGridPreview from '../MapGridPreview';
import MapPreviewPanel from '../MapPreviewPanel';
import type { GridDetection } from '../useGridDetection';
import type { MapPicture } from '../useMapPicture';
import { recordDrawing } from '@/test/recordingCanvas';
import type { PicturePlacement } from '../map/picturePlacement';
import type { PreviewPart } from '../MapGridPreview';
import { drawHexGrid } from '../map/layers/drawHexGrid';
import { recordingContext } from '@/test/recordingCanvas';
import { GRID_TYPES, HEX_GRID_TYPES } from '@/utils/rules/mapGrid';
import createSource from '../CreateMapModal.tsx?raw';
import editSource from '../EditMapModal.tsx?raw';

const drawing = recordDrawing();

function atRatio(ratio: number) {
  Object.defineProperty(window, 'devicePixelRatio', { value: ratio, configurable: true });
}

afterEach(() => atRatio(1));

const picture: MapPicture = { state: 'ready', image: document.createElement('img'), width: 1000, height: 1000 };

describe('the grid preview', () => {
  it('holds 280 CSS pixels times the screen\'s ratio and draws through that scale', () => {
    atRatio(3);
    render(<MapGridPreview picture={picture} width={10} height={10} gridType="square" placement={null} zoom={1} />);
    const canvas = screen.getByLabelText('Grid alignment preview') as HTMLCanvasElement;
    expect(canvas.width).toBe(840);
    expect(canvas.height).toBe(840);
    const calls = drawing.take(canvas);
    const scaled = calls.filter((c) => c.method === 'setTransform').slice(-1)[0];
    expect(scaled?.args).toEqual([3, 0, 0, 3, 0, 0]);
    // The map fills the 280 by 280 preview, placed in CSS pixels as before.
    expect(calls.find((c) => c.method === 'drawImage')?.args.slice(1)).toEqual([0, 0, 280, 280]);
  });

  it('holds 280 pixels on a screen of ratio 1', () => {
    render(<MapGridPreview picture={{ state: 'none' }} width={10} height={10} gridType="square" placement={null} zoom={1} />);
    const canvas = screen.getByLabelText('Grid alignment preview') as HTMLCanvasElement;
    expect(canvas.width).toBe(280);
    expect(drawing.take(canvas).some((c) => c.method === 'fillText' && c.args[0] === 'Select a map image')).toBe(true);
  });

  it('is one component both map dialogs draw', () => {
    for (const source of [createSource, editSource]) {
      expect(source).toContain("import MapPreviewPanel from './MapPreviewPanel';");
      expect(source).not.toMatch(/function MapPreviewCanvas|<canvas/);
    }
  });
});

/** The picture's draw, and the first and last of the grid's upright lines. */
function drawn(at: { width: number; height: number; placement: PicturePlacement; zoom?: number; part?: PreviewPart; pixels?: [number, number] }) {
  const [w, h] = at.pixels ?? [1464, 845];
  const image = document.createElement('img');
  Object.defineProperty(image, 'naturalWidth', { value: w });
  Object.defineProperty(image, 'naturalHeight', { value: h });
  const { unmount } = render(
    <MapGridPreview picture={{ state: 'ready', image, width: w, height: h }} width={at.width} height={at.height} gridType="square"
      placement={at.placement} zoom={at.zoom ?? 1} part={at.part} />,
  );
  const calls = drawing.take(screen.getByLabelText<HTMLCanvasElement>('Grid alignment preview'));
  unmount();
  const numbers = (args: unknown[]) => args.filter((a): a is number => typeof a === 'number');
  const pictureDrawn = calls.filter((c) => c.method === 'drawImage').map((c) => numbers(c.args));
  const upright = calls.filter((c) => c.method === 'moveTo').map((c) => numbers(c.args)[0]).slice(0, at.width + 1);
  return { pictureDrawn, upright, lines: calls.filter((c) => c.method === 'lineTo').length };
}

describe('the preview of a lined-up picture', () => {
  const placement = { cellSize: 70.4, offsetX: 26, offsetY: 0 };

  it('has the first whole square of the picture on a line of the grid', () => {
    const { pictureDrawn, upright } = drawn({ width: 22, height: 12, placement });
    const cell = 280 / 22;
    const [x, y, w, h] = pictureDrawn[0].slice(-4);
    // 26 pixels into the picture is the grid's second line.
    expect(x + (26 / 70.4) * cell).toBeCloseTo(upright[1], 6);
    expect(w).toBeCloseTo((1464 / 70.4) * cell, 6);
    // It keeps its shape, but for the fifth of a pixel past the map's edge.
    expect(h).toBeCloseTo(12 * cell, 6);
    expect(y).toBeCloseTo((280 - 12 * cell) / 2, 6);
  });

  it('is cut at the edge of a map too small for it, as the map itself cuts it', () => {
    const { pictureDrawn } = drawn({ width: 10, height: 10, placement: { cellSize: 70.4, offsetX: 0, offsetY: 0 } });
    const [sx, sy, sw, sh, ...to] = pictureDrawn[0];
    expect([sx, sy]).toEqual([0, 0]);
    expect(sw).toBeCloseTo(704, 6);
    expect(sh).toBeCloseTo(704, 6);
    expect(to).toEqual([0, 0, 280, 280]);
  });

  it.each([
    [{ x: 'left', y: 'top' }, 0, 0],
    [{ x: 'right', y: 'top' }, 280 - 2800, 0],
    [{ x: 'left', y: 'bottom' }, 0, 280 - 1400],
    [{ x: 'right', y: 'bottom' }, 280 - 2800, 280 - 1400],
    [{ x: 'middle', y: 'middle' }, (280 - 2800) / 2, (280 - 1400) / 2],
  ] as [PreviewPart, number, number][])('goes to the part asked for: %o', (part, left, top) => {
    // 20 by 10 squares at 10 times the size that fits: 2800 by 1400 pixels.
    const { pictureDrawn, upright } = drawn({ width: 20, height: 10, placement: { cellSize: 70, offsetX: 0, offsetY: 0 }, zoom: 10, part, pixels: [1400, 700] });
    expect(upright[0]).toBeCloseTo(left, 6);
    // Only what the preview shows is drawn, from its own place in the picture.
    const [sx, sy, sw, sh, ...to] = pictureDrawn[0];
    expect(to).toEqual([0, 0, 280, 280]);
    expect(sx).toBeCloseTo(-left / 2, 6);
    expect(sy).toBeCloseTo(-top / 2, 6);
    expect([sw, sh]).toEqual([140, 140]);
  });

  it('stays in the middle of the preview where it is smaller than it, whichever part is asked for', () => {
    const { upright } = drawn({ width: 10, height: 20, placement: { cellSize: 70, offsetX: 0, offsetY: 0 }, part: { x: 'left', y: 'top' }, pixels: [700, 1400] });
    expect(upright[0]).toBeCloseTo(70, 6);
  });

  it('draws no more lines than the largest map has, for a square size on its way to being typed', () => {
    const { lines } = drawn({ width: 4096, height: 4096, placement: { cellSize: 4, offsetX: 0, offsetY: 0 }, zoom: 8, pixels: [16384, 16384] });
    expect(lines).toBe(1002);
  });
});

// As on the map itself: closer than 4 pixels the lines run together into a tint over the picture.
describe('the lines of a large map of squares', () => {
  const lines = (side: number, zoom?: number) => drawn({ width: side, height: side, placement: null, zoom }).lines;

  it('are drawn while a square is 4 pixels across in the preview, and left out below that', () => {
    expect(lines(70)).toBe(142);
    expect(lines(71)).toBe(0);
    expect(lines(100)).toBe(0);
    expect(lines(100, 2)).toBe(202);
    expect(drawn({ width: 100, height: 100, placement: null }).pictureDrawn).toHaveLength(1);
  });
});

describe.each(GRID_TYPES)('the preview panel of a map of the type %s', (gridType) => {
  const WHY = 'The grid\'s lines are too close together to draw here. Zoom in to see them.';
  const nothing = () => undefined;
  function panel(side: number, liningUp = false, state: GridDetection['state'] = 'none') {
    const { container } = render(<MapPreviewPanel title="Preview" picture={picture} width={side} height={side} gridType={gridType} placement={null} liningUp={liningUp}
      detection={{ state, grid: null, settled: false, settle: nothing, dismiss: nothing, reset: nothing }} onApply={nothing} />);
    const slider = screen.getByLabelText<HTMLInputElement>('Preview zoom level');
    const canvas = screen.getByLabelText<HTMLCanvasElement>(/preview$/i);
    drawing.take(canvas);
    return {
      container,
      why: () => screen.queryByText(WHY),
      /** How many lines the preview has at a zoom, by the slider's own steps. */
      linesAt: (step: string) => {
        fireEvent.change(slider, { target: { value: step } });
        return drawing.take(canvas).filter(({ method }) => method === 'lineTo').length;
      },
      closest: slider.max,
    };
  }

  it.each([[false], [true]])('says why there are no lines, and has some on the largest map at its closest (lined up: %s)', (liningUp) => {
    const { why, linesAt, closest } = panel(500, liningUp);
    expect(linesAt('0.1')).toBe(0);
    expect(why() !== null).toBe(gridType !== 'none');
    expect(linesAt(closest) > 0).toBe(gridType !== 'none');
    expect(why()).toBeNull();
  });

  it('says nothing of it where they are drawn', () => {
    expect(panel(40).why()).toBeNull();
  });

  // A screen reader reads a change of a place that was there before it.
  it('has a place for it from the start, which a screen reader reads as it fills', () => {
    const { linesAt, closest } = panel(500);
    const place = screen.getByRole('status');
    const said = gridType === 'none' ? '' : WHY;
    expect(place.textContent).toBe(said);
    linesAt(closest);
    expect(place.textContent).toBe('');
    linesAt('0');
    expect(place.textContent).toBe(said);
    expect(screen.getByRole('status')).toBe(place);
  });

  it.each([
    ['nothing found yet', false, 'off'], ['a grid found', false, 'found'], ['none found', false, 'none'], ['the grid lined up', true, 'found'],
  ] as const)('gives one reason to zoom in at a time, with %s', (_case, liningUp, state) => {
    const { linesAt, closest } = panel(500, liningUp, state);
    const reasons = () => screen.queryAllByText(/Zoom in/).map(({ textContent }) => textContent);
    expect(reasons()).toEqual(gridType === 'none' ? [] : [WHY]);
    linesAt(closest);
    expect(reasons()).not.toContain(WHY);
    if (gridType !== 'none' && liningUp) expect(reasons()).toEqual([expect.stringMatching(/^Zoom in and look at each corner/)]);
    if (gridType !== 'none' && state === 'off') expect(reasons()).toEqual([expect.stringMatching(/^Zoom in to verify the grid aligns/)]);
    if (gridType === 'square' && !liningUp && state === 'found') expect(reasons()).toHaveLength(1);
  });

  it.each([
    [false, 'off'], [false, 'looking'], [false, 'found'], [false, 'none'], [true, 'found'], [true, 'none'],
  ] as const)('has no faint words (lined up: %s, %s)', (liningUp, state) => {
    const { container, linesAt, closest } = panel(500, liningUp, state);
    const faint = () => container.querySelectorAll('[class*="text-stone-gray/"]').length;
    expect(faint()).toBe(0);
    linesAt(closest);
    expect(faint()).toBe(0);
  });
});

describe.each(HEX_GRID_TYPES)('the preview of a map of hexes (%s)', (gridType) => {
  function lines(width: number, height: number, zoom: number, part?: PreviewPart) {
    const { unmount } = render(<MapGridPreview picture={picture} width={width} height={height} gridType={gridType} placement={null} zoom={zoom} part={part} />);
    const calls = drawing.take(screen.getByLabelText<HTMLCanvasElement>('Grid alignment preview'));
    unmount();
    return calls;
  }

  it('has the lines the map itself draws, from where the map starts in it', () => {
    // 14 pixels a cell, and 28 pixels bare above and below it.
    const calls = lines(20, 16, 1);
    const at = calls.findIndex(({ method }) => method === 'translate');
    expect(calls[at].args).toEqual([0, 28]);
    const own = recordingContext(document.createElement('canvas'));
    drawHexGrid(own.ctx, { type: gridType, cols: 20, rows: 16, cellPx: 14 }, { x: 0, y: -28, w: 280, h: 280 }, 1);
    expect(own.calls.length).toBeGreaterThan(300);
    expect(calls.slice(at + 1, at + 1 + own.calls.length)).toEqual(own.calls);
  });

  it('has none on a map so large that they would be a tint, until it is zoomed into', () => {
    const drawnLines = (zoom: number) => lines(200, 200, zoom, { x: 'left', y: 'top' }).filter(({ method }) => method === 'lineTo').length;
    expect(drawnLines(1)).toBe(0);
    expect(drawnLines(10)).toBeGreaterThan(300);
  });
});

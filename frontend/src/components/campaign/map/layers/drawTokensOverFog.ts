// ============================================
// Tokens over a player's fog. A token is seen by the square its centre is
// in, and a player's fog, drawn over the tokens, covers the squares beside
// it: a token between two squares, or on more than one, was cut where the
// fog begins. Here the tokens whose centre is on clear ground are drawn once
// more, on the hidden squares alone, over the fog. The fog keeps every
// square it had: no map, door or wall shows with the token.
//
// Which tokens a player is shown is `drawTokens`'s to say, by the state the
// token layer is drawn from, so nothing is drawn here that is not drawn
// there. A token is read where it is drawn this frame: one carried or on its
// way through the fog stays under it.
//
// Pure: no React, no component closures.
// ============================================

import type { Token } from '@/types';
import { cellsUnder, gridSquaresToPx, pxToGridSquares, tokenFogCell, tokenRectPx } from '../coords';
import { applyViewport, clearLayer, drawSaved } from '../layerCanvas';
import { isTokenVisibleTo } from '../tokenHitTest';
import { ensureCanvas, type CanvasHolder } from './drawLights';
import { drawTokens, tokenDrawnAt, type TokenDrawState } from './drawTokens';
import type { FogDrawState } from './drawFog';
import { mapSizePx, viewportGrid, type Viewport } from './types';

export interface TokensOverFogState extends Required<Pick<FogDrawState, 'exemptCells' | 'revealOpacity'>> {
  /** What the token layer is drawn from this frame. */
  tokens: TokenDrawState;
  /**
   * How well the viewer sees each part of a lit map (drawDynamicLighting's
   * coverage), drawn this frame; null on a map without lighting. What it
   * leaves dark is the fog's own colour.
   */
  coverage: HTMLCanvasElement | null;
  /** A canvas the size of the screen's, allocated on first use. */
  scratch: CanvasHolder;
  /** The ratio the visible canvases are drawn at (map/layerCanvas.ts). */
  dpr: number;
}

const ONE_CELL = { width: 1, height: 1 };

/** How far a token's rings, bar and badges reach past its edge, in screen pixels. */
const DECORATION_REACH_PX = 56;
/**
 * The most squares looked at about a token, each way. Far out, where a square
 * is under 7 screen pixels, its decorations reach over more, and every square
 * is a rectangle to clip to: past this they stay under the fog.
 */
const MAX_REACH_CELLS = 8;

/** Draws them, and gives their ids. Throws, with the overlay as it was, when the browser gives no canvas to draw them on. */
export function drawTokensOverFog(
  ctx: CanvasRenderingContext2D,
  state: TokensOverFogState,
  viewport: Viewport
): ReadonlySet<string> {
  const ids = new Set<string>();
  const { revealedCells, isGM } = state.tokens;
  if (isGM || !revealedCells) return ids;

  const grid = viewportGrid(viewport);
  const isHidden = (cell: number) => !revealedCells.has(cell) && !state.exemptCells.has(cell);
  const view = { ...state.tokens, mapWidth: viewport.mapWidth, mapHeight: viewport.mapHeight };
  const reach = Math.min(MAX_REACH_CELLS, Math.max(1, pxToGridSquares(DECORATION_REACH_PX / viewport.zoom, viewport.gridSize)));

  const shown: Token[] = [];
  /** The hidden cells about them, by index, at their positions. */
  const kept = new Map<number, { x: number; y: number }>();
  /** The tokens whose own cell is still coming out of the fog, and how much of it is left. */
  const fading: { at: { x: number; y: number }; token: Token; fog: number }[] = [];
  for (const token of state.tokens.tokens) {
    if (!isTokenVisibleTo(token, view)) continue;
    const at = tokenDrawnAt(token, state.tokens);
    if (!at) continue;
    const own = tokenFogCell(grid, at, token.size);
    if (isHidden(own)) continue;
    if (!cellsUnder(grid, at, token.size).some((cell) => isHidden(cell.index))) continue;
    shown.push(token);
    ids.add(token.id);
    for (const cell of cellsUnder(grid, at, token.size, reach)) {
      if (isHidden(cell.index)) kept.set(cell.index, cell.position);
    }
    const fog = state.revealOpacity.get(own);
    if (fog !== undefined) fading.push({ at, token, fog });
  }
  if (shown.length === 0) return ids;

  const scratch = ensureCanvas(state.scratch, ctx.canvas.width, ctx.canvas.height);
  const scratchCtx = scratch.getContext('2d');
  if (!scratchCtx) throw new Error('no canvas to draw the tokens over the fog on');
  clearLayer(scratchCtx);
  drawSaved(scratchCtx, () => {
    applyViewport(scratchCtx, viewport, state.dpr);
    // One canvas pixel past each square: where a square's edge falls inside a
    // pixel, the fog and the token would each cover part of it, and the fog
    // would show through as a line across the token.
    const edge = 1 / (viewport.zoom * state.dpr);
    scratchCtx.beginPath();
    for (const position of kept.values()) {
      const { x, y, w, h } = tokenRectPx(grid, position, ONE_CELL);
      scratchCtx.rect(x - edge, y - edge, w + 2 * edge, h + 2 * edge);
    }
    scratchCtx.clip();

    const { draggedToken } = state.tokens;
    drawTokens(scratchCtx, {
      ...state.tokens,
      tokens: shown,
      draggedToken: draggedToken && ids.has(draggedToken.id) ? draggedToken : null,
    }, viewport);

    // The fog left over a cell just revealed, on the token alone.
    scratchCtx.globalCompositeOperation = 'source-atop';
    for (const { at, token, fog } of fading) {
      const { x, y, w, h } = tokenRectPx(grid, at, token.size);
      const past = gridSquaresToPx(reach, viewport.gridSize);
      scratchCtx.fillStyle = `rgba(15, 12, 25, ${fog})`;
      scratchCtx.fillRect(x - past, y - past, w + 2 * past, h + 2 * past);
    }

    // On a lit map the token is as dark here as it is beside the fog.
    if (state.coverage) {
      const { w, h } = mapSizePx(viewport);
      scratchCtx.globalCompositeOperation = 'destination-in';
      scratchCtx.drawImage(state.coverage, 0, 0, w, h);
    }
  });

  drawSaved(ctx, () => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(scratch, 0, 0);
  });
  return ids;
}

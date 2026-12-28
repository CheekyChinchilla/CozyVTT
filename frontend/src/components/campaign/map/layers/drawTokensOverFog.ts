// ============================================
// Tokens over a player's fog. A token is seen by the square its centre is
// in, and a player's fog, drawn over the tokens, covers the squares beside
// it: a token between two squares, or on more than one, was cut where the
// fog begins. Here the tokens whose centre is on clear ground are drawn once
// more, on the hidden squares alone, over the fog. The fog keeps every
// square it had: no map, door or wall shows with the token.
//
// While the fog is leaving a square just revealed, the tokens whose centre is
// in it come out with it, and they alone: one on ground already clear is
// drawn over what is left of that fog too.
//
// Which tokens a player is shown is `drawTokens`'s to say, by the state the
// token layer is drawn from, so nothing is drawn here that is not drawn
// there. A token is read where it is drawn this frame: one carried or on its
// way through the fog stays under it.
//
// Pure: no React, no component closures.
// ============================================

import type { Token } from '@/types';
import { cellsUnder, pxToGridSquares, tokenFogCell, tokenRectPx } from '../coords';
import { applyViewport, clearLayer, drawSaved, pixelsUnder } from '../layerCanvas';
import { isTokenVisibleTo } from '../tokenHitTest';
import { ensureCanvas, type CanvasHolder } from './drawLights';
import { drawnBox } from '../tokenPicture';
import { drawTokens, tokenDrawnAt, tokensCoveredNow, type TokenDrawState } from './drawTokens';
import { fogColour, type FogDrawState } from './drawFog';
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

/** The fog on a cell not revealed. No cell has more, so a token with its centre in one is drawn nowhere here. */
const HIDDEN = Infinity;

/** Tokens next to each other in their order with as much fog left on each, drawn on the scratch canvas together. */
interface Picture {
  tokens: Token[];
  /** The fog left on the square each has its centre in: 0 on clear ground. */
  fog: number;
  /** The cells about them with more fog than that, by index, at their positions. */
  kept: Map<number, { x: number; y: number }>;
}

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
  /** The fog drawFog has on a cell: from 1 to 0 as it leaves one just revealed, and HIDDEN, more than any of those. */
  const fogOn = (cell: number): number => {
    if (state.exemptCells.has(cell)) return 0;
    return revealedCells.has(cell) ? state.revealOpacity.get(cell) ?? 0 : HIDDEN;
  };
  const view = { ...state.tokens, mapWidth: viewport.mapWidth, mapHeight: viewport.mapHeight };
  const reach = Math.min(MAX_REACH_CELLS, Math.max(1, pxToGridSquares(DECORATION_REACH_PX / viewport.zoom, viewport.gridSize)));

  // Worked out from every token: a picture on clear ground hides one this layer draws.
  const covered = tokensCoveredNow(state.tokens, viewport);

  const pictures: Picture[] = [];
  for (const token of state.tokens.tokens) {
    if (!isTokenVisibleTo(token, view) || covered.has(token.id)) continue;
    const at = tokenDrawnAt(token, state.tokens);
    if (!at) continue;
    const centre = tokenFogCell(grid, at, token.size);
    if (centre === null) continue;
    const fog = fogOn(centre);
    // Its turned picture may reach squares its own box does not, and covers
    // there what it covers on the token layer.
    const box = drawnBox(token, at, state.tokens.tokenImages);
    if (!cellsUnder(grid, box.position, box.size).some((cell) => fogOn(cell.index) > fog)) continue;
    ids.add(token.id);
    let picture: Picture | undefined = pictures[pictures.length - 1];
    if (picture?.fog !== fog) {
      picture = { tokens: [], fog, kept: new Map() };
      pictures.push(picture);
    }
    picture.tokens.push(token);
    for (const cell of cellsUnder(grid, box.position, box.size, reach)) {
      if (fogOn(cell.index) > fog) picture.kept.set(cell.index, cell.position);
    }
  }
  if (pictures.length === 0) return ids;

  const scratch = ensureCanvas(state.scratch, ctx.canvas.width, ctx.canvas.height);
  const scratchCtx = scratch.getContext('2d');
  if (!scratchCtx) throw new Error('no canvas to draw the tokens over the fog on');
  const { draggedToken } = state.tokens;
  for (const { tokens, fog, kept } of pictures) {
    clearLayer(scratchCtx);
    drawSaved(scratchCtx, () => {
      // Whole canvas pixels, every one the fog is on any part of. A clip
      // along an edge inside a pixel cuts each shape of a token there apart,
      // and the shape beneath shows through the one on it as a line: the
      // disc through its letter, the track through the hit points.
      scratchCtx.beginPath();
      for (const position of kept.values()) {
        const { x, y, w, h } = pixelsUnder(tokenRectPx(grid, position, ONE_CELL), viewport, state.dpr);
        scratchCtx.rect(x, y, w, h);
      }
      scratchCtx.clip();

      applyViewport(scratchCtx, viewport, state.dpr);
      drawTokens(scratchCtx, {
        ...state.tokens,
        tokens,
        covered,
        draggedToken: draggedToken && tokens.some((token) => token.id === draggedToken.id) ? draggedToken : null,
      }, viewport);

      const { w, h } = mapSizePx(viewport);
      // The fog left over a cell just revealed, on its own tokens: they alone
      // are on the canvas.
      if (fog > 0) {
        scratchCtx.globalCompositeOperation = 'source-atop';
        scratchCtx.fillStyle = fogColour(fog);
        scratchCtx.fillRect(0, 0, w, h);
      }

      // On a lit map the token is as dark here as it is beside the fog.
      if (state.coverage) {
        scratchCtx.globalCompositeOperation = 'destination-in';
        scratchCtx.drawImage(state.coverage, 0, 0, w, h);
      }
    });

    drawSaved(ctx, () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(scratch, 0, 0);
    });
  }
  return ids;
}

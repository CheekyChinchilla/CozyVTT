/**
 * Which way a token faces, in degrees clockwise from the top of its picture.
 *
 * The server stores any number from 0 to 360; the app writes whole degrees
 * from 0 to 359, so a full turn reads as facing up again.
 */

/** One press of Rotate Left or Rotate Right on the map's token menu. */
export const ROTATION_STEP = 45;

/** A stored rotation as whole degrees from 0 to 359; anything unreadable faces up. */
export function facing(degrees: number | null | undefined): number {
  if (typeof degrees !== 'number' || !Number.isFinite(degrees)) return 0;
  return ((Math.round(degrees) % 360) + 360) % 360;
}

/** A turn, as what every point turned by it is worked out from. */
export interface Turn {
  cos: number;
  sin: number;
}

/** The turn that makes a box face `degrees`, clockwise. */
export function turnOf(degrees: number | null | undefined): Turn {
  const angle = (facing(degrees) * Math.PI) / 180;
  return { cos: Math.cos(angle), sin: Math.sin(angle) };
}

/** How far past an edge still counts as on it, in pixels or cells alike: a turn is worked out in fractions. */
const AT_EDGE = 1e-6;

/** Whether a point `across` to the right of and `down` below the middle of a box is on the box once it is turned, its edges included. */
export function isOnTurned({ width, height }: { width: number; height: number }, { cos, sin }: Turn, across: number, down: number): boolean {
  // The point turned back, so the box is upright under it.
  return Math.abs(across * cos + down * sin) <= width / 2 + AT_EDGE && Math.abs(down * cos - across * sin) <= height / 2 + AT_EDGE;
}

/** The width and height of the upright box that holds a box of `size` turned about its middle to face `degrees`. */
export function turnedBox({ width, height }: { width: number; height: number }, degrees: number | null | undefined): { width: number; height: number } {
  const { cos, sin } = turnOf(degrees);
  const across = Math.abs(cos);
  const down = Math.abs(sin);
  return { width: width * across + height * down, height: width * down + height * across };
}

/** The rotation after turning by `step` degrees (negative turns left). */
export function turned(current: number | null | undefined, step: number): number {
  return facing(facing(current) + step);
}

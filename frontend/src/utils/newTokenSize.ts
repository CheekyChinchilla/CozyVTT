import { TOKEN_LIMITS } from '@/constants/tokenLimits';
import type { Size } from '@/types';
import { footprintOf, sizeInCells, type StoredSize } from './tokenCentre';

/**
 * How large a new token or template made after a stored one is. The server
 * takes whole sides of up to TOKEN_LIMITS.maxSideCells, and a token, template
 * or creature it has held since before that limit may be larger: its copy is
 * as near to it as one may be, and newSizeNote says so.
 */
export function sizeOfNew(size: StoredSize): Size {
  const { width, height } = footprintOf(size);
  return { width: Math.min(width, TOKEN_LIMITS.maxSideCells), height: Math.min(height, TOKEN_LIMITS.maxSideCells) };
}

/** What is said once a new one is made smaller, or larger, than the one it was made after; null where it is as large. */
export function newSizeNote(size: StoredSize, made: 'copy' | 'template' | 'token'): string | null {
  const [stored, given] = [sizeInCells(size), sizeOfNew(size)];
  if (stored.width === given.width && stored.height === given.height) return null;
  return `The ${made} is ${given.width}×${given.height}. Each side of a token is a whole number, ${TOKEN_LIMITS.maxSideCells} at most.`;
}

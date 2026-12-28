/**
 * The limits on a token's conditions and on its size.
 *
 * The server refuses a token over them. The token editor's box for a
 * condition of the GM's own stops at them, and so do the boxes and buttons
 * that set a size. This file exists twice, as
 * backend/src/validators/tokenLimits.ts and frontend/src/constants/tokenLimits.ts,
 * and a test keeps the two copies identical, so the editor never allows what
 * the server refuses.
 */
import { WIDEST_SIDE } from '../utils/tokenCentre';

export const TOKEN_LIMITS = {
  /** The most conditions one token may carry. */
  maxConditions: 50,
  /** The longest condition, such as "Frightened 2". */
  maxConditionLength: 60,
  /** The fewest and the most squares a side of a token covers. */
  minSideCells: 1,
  maxSideCells: WIDEST_SIDE,
} as const;

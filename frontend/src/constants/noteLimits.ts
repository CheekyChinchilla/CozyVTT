/**
 * The limits on what a person writes for themselves or for the table: a
 * personal note, and the notes of a session.
 *
 * The server refuses more, and the boxes stop at them. This file exists
 * twice, as backend/src/validators/noteLimits.ts and
 * frontend/src/constants/noteLimits.ts, and a test keeps the two copies
 * identical.
 */

/** The title of a personal note: long enough for a heading that fits a dropdown. */
export const MAX_NOTE_TITLE_LENGTH = 120;

/**
 * A personal note's text: roughly 35,000 words, about fifty printed pages.
 *
 * Generous for the longest thing anyone writes at a table, and still bounded.
 */
export const MAX_NOTE_CONTENT_LENGTH = 100_000;

/** The notes of one session, written when it ends or afterwards. */
export const MAX_SESSION_NOTES_LENGTH = 2000;

/**
 * What an import has in the heap beside the file of the archive it reads, at
 * most. campaignImportWritten.test.ts measures both, and memoryLimits.test.ts
 * counts them beside everything else the server holds.
 */
export const HELD_BY_AN_IMPORT = {
  /** What the checked copy of the fullest map takes past the part of the file it was made from. */
  checkedCopy: 8_000_000,
  /** How the last rows were written, which the database client keeps for its next 25 statements or so. */
  lastRowsWritten: 4_000_000,
};

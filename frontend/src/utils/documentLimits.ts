// ============================================
// Limits on a document typed into the app (not an uploaded file).
//
// The server enforces these in backend/src/validators/documents.ts; a test
// there fails if these numbers drift from it. Kept here so the dialog can
// state the same limits it will be held to.
// ============================================

/** The longest name a document may have. */
export const MAX_DOCUMENT_NAME_LENGTH = 200;

/** The most text a typed document may hold, in bytes of UTF-8. */
export const MAX_TYPED_DOCUMENT_BYTES = 900 * 1024;

/**
 * Why a typed document cannot be saved as long as it is, or null. Its limit is
 * in bytes, which a box cannot stop at, so it is asked before anything is sent.
 */
export function typedDocumentTooLong(text: string): string | null {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes <= MAX_TYPED_DOCUMENT_BYTES) return null;
  const kilobytes = (count: number) => Math.ceil(count / 1024).toLocaleString('en-US');
  return `This is about ${kilobytes(bytes)} KB of text, and a document written here holds up to ${kilobytes(MAX_TYPED_DOCUMENT_BYTES)} KB. Shorten it, or upload it as a file instead.`;
}

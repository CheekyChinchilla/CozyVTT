/**
 * Whether a file's bytes are genuinely text.
 *
 * Plain text and Markdown have no magic bytes, so `file-type` cannot identify
 * them and an upload of either reaches the validator's "could not identify this"
 * branch. Accepting on extension there would let any payload upload as `.md`.
 * This is the positive check instead: the bytes must decode as UTF-8, contain no
 * NUL, and use no control characters beyond the whitespace text files use.
 *
 * It looks at the whole file. A check on a prefix could be defeated by a text
 * preamble followed by anything. It is read a piece at a time, as a document
 * may be tens of megabytes and many may be uploaded at once.
 *
 * An HTML file passes. It is text, and this is not where it is made safe; the
 * serving route sends documents as `text/plain` with sniffing disabled, so the
 * browser never treats one as a page.
 */

import { createReadStream } from 'fs';

/** Tab, line feed, form feed, carriage return. Everything else below 0x20 is refused. */
const TEXT_WHITESPACE = new Set([0x09, 0x0a, 0x0c, 0x0d]);

/** How much of a file is looked at at a time, in bytes. */
const PIECE_BYTES = 64 * 1024;

/** NUL and the C0 controls that never appear in text, plus DEL. */
const isNeverText = (byte: number): boolean => (byte < 0x20 && !TEXT_WHITESPACE.has(byte)) || byte === 0x7f;

/** Bytes that come in pieces, as far as they are text: a character may begin in one piece and end in the next. */
function textSoFar(): { takes: (piece: Uint8Array) => boolean; endsWell: () => boolean } {
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  const decodes = (piece?: Uint8Array): boolean => {
    try {
      utf8.decode(piece, { stream: piece !== undefined });
      return true;
    } catch {
      return false;
    }
  };
  return { takes: (piece) => !piece.some(isNeverText) && decodes(piece), endsWell: () => decodes() };
}

export async function isPlainTextFile(filePath: string): Promise<boolean> {
  const text = textSoFar();
  try {
    for await (const piece of createReadStream(filePath, { highWaterMark: PIECE_BYTES }) as AsyncIterable<Buffer>) {
      if (!text.takes(piece)) return false;
    }
  } catch {
    return false;
  }
  return text.endsWell();
}

/** The same check on bytes already in memory, for tests and for callers that have them. */
export function isPlainTextBuffer(bytes: Uint8Array): boolean {
  const text = textSoFar();
  return text.takes(bytes) && text.endsWell();
}

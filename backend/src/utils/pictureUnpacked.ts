/**
 * What the image library has in memory of a picture it makes a smaller one of.
 *
 * Most pictures are read a few rows at a time, however large they are. Some
 * can only be unpacked whole, and a file of a megabyte may come to a gigabyte:
 * an interlaced PNG, a JPEG whose picture comes in several passes, a GIF, and
 * a WebP that is lossless or has see-through parts. Which one it is, and what
 * it comes to, is read here from its header.
 */

import { withReader, type ReadAt } from './pictureLimits';
import { openPicture } from './sharpInput';

/** The tags of a WebP's chunks: a frame of an animation, the see-through part of a picture, and a lossless picture. */
const ANMF = 0x414e4d46;
const ALPH = 0x414c5048;
const VP8L = 0x5650384c;

/** The screen of a GIF at four bytes a pixel, and the one before it where a frame asks for that back. */
const GIF_BYTES = 8;
/** A lossless WebP's pixels, and those of a see-through part with the plane they are written to. */
const LOSSLESS_BYTES = 4;
const SEE_THROUGH_BYTES = 5;
/** A JPEG's block of 8 by 8, as 64 numbers of two bytes. */
const BLOCK_BYTES = 128;

/**
 * How many bytes a pixel of a WebP comes to, by the chunks it has: a tag, a
 * length and so many bytes, padded to an even length. A frame's own chunks
 * stand inside it, after 16 bytes of its own, and are gone through like the
 * others. Every step moves on by 8 bytes at least.
 */
async function webpBytesAPixel(readAt: ReadAt, length: number): Promise<number> {
  let most = 0;
  for (let offset = 12; offset + 8 <= length;) {
    const read = readAt(offset, 8);
    const chunk = read instanceof Promise ? await read : read;
    if (chunk.length < 8) break;
    const tag = chunk.readUInt32BE(0);
    if (tag === ALPH) return SEE_THROUGH_BYTES;
    if (tag === VP8L) most = LOSSLESS_BYTES;
    const size = chunk.readUInt32LE(4);
    offset += 8 + (tag === ANMF ? 16 : size + (size % 2));
  }
  return most;
}

/**
 * What a JPEG's blocks come to, all of them together, as its frame header
 * states them: each part of its colour has a size of its own. Null where the
 * header is not where it should be, or says another size than the library.
 */
async function jpegBlockBytes(readAt: ReadAt, size: { width: number; height: number }): Promise<number | null> {
  for (let offset = 2; ;) {
    const marker = await readAt(offset, 4);
    if (marker.length < 4 || marker[0] !== 0xff) return null;
    const kind = marker[1];
    if (kind === 0xff) {
      offset += 1;
      continue;
    }
    // Those with no length of their own have no place before the frame's.
    if (kind < 0xc0 || (kind >= 0xd0 && kind <= 0xd9)) return null;
    const isFrame = kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind);
    const length = marker.readUInt16BE(2);
    if (length < 2) return null;
    if (!isFrame) {
      offset += 2 + length;
      continue;
    }
    const frame = await readAt(offset + 4, length - 2);
    const parts = frame[5];
    if (frame.length < 6 || frame.length < 6 + 3 * parts) return null;
    if (frame.readUInt16BE(1) !== size.height || frame.readUInt16BE(3) !== size.width) return null;
    const sampled = Array.from({ length: parts }, (_, i) => ({ across: frame[7 + 3 * i] >> 4, down: frame[7 + 3 * i] & 15 }));
    if (sampled.some(({ across, down }) => across === 0 || down === 0)) return null;
    const most = { across: Math.max(...sampled.map(({ across }) => across)), down: Math.max(...sampled.map(({ down }) => down)) };
    /** So many blocks, up to a whole number of those that go together. */
    const blocks = (pixels: number, its: number, ofMost: number) => Math.ceil(Math.ceil((pixels * its) / (8 * ofMost)) / its) * its;
    return sampled.reduce((sum, { across, down }) =>
      sum + blocks(size.width, across, most.across) * blocks(size.height, down, most.down) * BLOCK_BYTES, 0);
  }
}

/**
 * How many bytes of a picture the library unpacks at once to make a smaller
 * one: all of it, or 0 for one it reads in parts. Never too few. `file` is the
 * path of one nothing rewrites, and one that is no picture throws, as
 * openPicture does.
 */
export async function bytesUnpackedWhole(file: string): Promise<number> {
  const { format, width, height, channels, depth, isProgressive } = await (await openPicture(file, { limitInputPixels: false })).metadata();
  const pixels = width * height;
  switch (format) {
    case 'png':
      return isProgressive ? pixels * channels * (depth === 'uchar' ? 1 : 2) : 0;
    case 'jpeg':
      if (!isProgressive) return 0;
      return await withReader(file, (readAt) => jpegBlockBytes(readAt, { width, height })) ?? pixels * channels * 2;
    case 'webp':
      return pixels * await withReader(file, webpBytesAPixel);
    default:
      return pixels * GIF_BYTES;
  }
}

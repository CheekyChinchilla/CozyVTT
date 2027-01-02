/**
 * How large a map, token or avatar picture may be, in pixels and frames.
 *
 * A browser unpacks every frame of an animated GIF or WebP, so a file of a
 * few megabytes can take gigabytes in each player's browser. The limits are
 * read from the picture's header, which names its size and counts its frames
 * without unpacking any of them, before the picture is stored.
 *
 * They apply to pictures as they arrive (an upload, a campaign import, a
 * Universal VTT import). Pictures already stored are not checked again.
 */

import { promises as fs } from 'fs';
import type { PictureSize } from './picturePlacement';
import { openPicture } from './sharpInput';
import { PICTURE_SIZE_LIMITS } from '../validators/pictureSizeLimits';

export const PICTURE_LIMITS = {
  /** The most pixels a picture, or each frame of one, may be on each side. */
  maxSide: PICTURE_SIZE_LIMITS.maxSide,
  /** The most frames an animated picture may have. */
  maxFrames: 1_000,
  /** The most pixels an animated picture may hold across all its frames: width by height by frames. */
  maxAnimatedPixels: { MAP: 200_000_000, TOKEN: 50_000_000, AVATAR: 50_000_000 },
} as const;

/** The kinds of asset that are pictures. */
export type PictureAssetType = keyof typeof PICTURE_LIMITS.maxAnimatedPixels;

export function isPictureAssetType(type: string): type is PictureAssetType {
  return Object.hasOwn(PICTURE_LIMITS.maxAnimatedPixels, type);
}

const ANIMATION_WORDS: Record<PictureAssetType, string> = {
  MAP: 'An animated map',
  TOKEN: 'An animated token picture',
  AVATAR: 'An animated avatar',
};

export const UNREADABLE_PICTURE_MESSAGE =
  'CozyVTT could not read the size of this picture, so it cannot be checked. Save it again in an image editor and try once more.';

const count = (n: number) => n.toLocaleString('en-US');

/** Millions to one decimal place, rounded up, so a total over a limit never reads as the limit. */
const millions = (n: number) => `${count(Math.ceil(n / 100_000) / 10)} million`;

/**
 * A GIF's logical screen, the canvas a browser draws its frames on. The
 * image library reports the screen, or the first frame's right and bottom
 * edges where they reach past it, but reads a screen wider or taller than
 * 2,048 pixels as a mistake and reports only the first frame, so the
 * screen is read here as well.
 */
async function gifScreen(input: Buffer | string): Promise<{ width: number; height: number }> {
  let head: Buffer;
  if (typeof input === 'string') {
    const file = await fs.open(input, 'r');
    try {
      head = Buffer.alloc(10);
      const { bytesRead } = await file.read(head, 0, 10, 0);
      head = head.subarray(0, bytesRead);
    } finally {
      await file.close();
    }
  } else {
    head = input.subarray(0, 10);
  }
  if (head.length < 10) return { width: 0, height: 0 };
  return { width: head.readUInt16LE(6), height: head.readUInt16LE(8) };
}

/** What the image library says a GIF measures, or its logical screen (gifScreen) where that is larger. */
async function gifSize(input: Buffer | string, stated: PictureSize): Promise<PictureSize> {
  const screen = await gifScreen(input);
  return { width: Math.max(stated.width, screen.width), height: Math.max(stated.height, screen.height) };
}

/**
 * Reads `length` bytes at `offset` of a picture, fewer at its end. It
 * answers at once when the bytes are at hand, so a walk over many small
 * chunks does not wait once per chunk.
 */
export type ReadAt = (offset: number, length: number) => Buffer | Promise<Buffer>;

/**
 * Calls `use` with a way to read `input` (bytes, or the path of a file) and
 * its length. A file is read through a window of 64 KiB.
 */
export async function withReader<T>(input: Buffer | string, use: (readAt: ReadAt, length: number) => Promise<T>): Promise<T> {
  if (typeof input !== 'string') {
    return use((offset, length) => input.subarray(offset, offset + length), input.length);
  }
  const file = await fs.open(input, 'r');
  try {
    const size = (await file.stat()).size;
    let windowStart = 0;
    let window = Buffer.alloc(0);
    const readAt: ReadAt = (offset, length) => {
      if (offset >= windowStart && offset + length <= windowStart + window.length) {
        return window.subarray(offset - windowStart, offset - windowStart + length);
      }
      return (async () => {
        const buffer = Buffer.alloc(Math.max(64 * 1024, length));
        const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
        windowStart = offset;
        window = buffer.subarray(0, bytesRead);
        return window.subarray(0, length);
      })();
    };
    return await use(readAt, size);
  } finally {
    await file.close();
  }
}

/** The tags of a WebP's extended header and of an animation frame, as numbers. */
const VP8X = 0x56503858;
const ANMF = 0x414e4d46;

/** The most pixels a WebP can be on each side. */
const WEBP_MAX_SIDE = 16_383;

/** What a picture's header says, read without the image library. */
type Header =
  | { format: 'png'; width: number; height: number }
  | { format: 'webp'; canvas: { width: number; height: number } | null; frames: number };

/**
 * The size a PNG or WebP header states, and how many frames a WebP holds,
 * counting no further than one past the limit; null for any other picture.
 *
 * The image library cannot read a PNG or a WebP canvas over its own size
 * limits, which a browser may still try to draw, so the size is read here
 * and such a picture is refused as too large. And it takes time that grows
 * with the square of a WebP's frames before it reports how many there are
 * (10 seconds for 100,000), on the threads every upload and thumbnail
 * shares, so the frames are counted here first.
 *
 * A PNG's size is in its first chunk, IHDR. A WebP is a RIFF file: a
 * 12-byte header, then chunks of an 8-byte header (a tag and a length) and
 * that many bytes, padded to an even length. An extended WebP's canvas is
 * in its VP8X chunk, the first, and each frame of an animation is an ANMF
 * chunk. The walk stops at the end of the file or of the RIFF length,
 * whichever comes first, as the image library does, and every step moves
 * on by at least 8 bytes, so it ends whatever the lengths say.
 */
async function readHeader(input: Buffer | string): Promise<Header | null> {
  return withReader(input, async (readAt, length) => {
    const head = await readAt(0, 30);
    if (head.length >= 24 && head.readUInt32BE(0) === 0x89504e47 && head.toString('latin1', 12, 16) === 'IHDR') {
      return { format: 'png', width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
    }
    if (head.length < 12 || head.toString('latin1', 0, 4) !== 'RIFF' || head.toString('latin1', 8, 12) !== 'WEBP') {
      return null;
    }
    const end = Math.min(length, 8 + head.readUInt32LE(4));
    let canvas: { width: number; height: number } | null = null;
    // The canvas is one more than each of two 24-bit numbers, after 4 bytes of flags.
    if (head.length >= 30 && head.readUInt32BE(12) === VP8X) {
      canvas = { width: 1 + head.readUIntLE(24, 3), height: 1 + head.readUIntLE(27, 3) };
    }
    let frames = 0;
    let offset = 12;
    while (offset + 8 <= end && frames <= PICTURE_LIMITS.maxFrames) {
      const read = readAt(offset, 8);
      const chunk = read instanceof Promise ? await read : read;
      if (chunk.length < 8) break;
      if (chunk.readUInt32BE(0) === ANMF) frames += 1;
      const size = chunk.readUInt32LE(4);
      offset += 8 + size + (size % 2);
    }
    return { format: 'webp', canvas, frames };
  });
}

/** What is wrong with a picture `width` by `height` where `what` may be at most `max` on each side, or null. */
function sideProblem(width: number, height: number, max: number, what: string): string | null {
  const side = `${what} can be at most ${count(max)} pixels on each side.`;
  if (width > max) return `This picture is ${count(width)} pixels wide. ${side}`;
  if (height > max) return `This picture is ${count(height)} pixels tall. ${side}`;
  return null;
}

/**
 * What is wrong with the size of a picture of `type`, in words, or null when
 * it is within the limits. `input` is the picture's bytes or the path of a
 * file nothing rewrites, already identified as a PNG, JPEG, WebP or GIF. A
 * picture whose size cannot be read is refused, since it cannot be checked.
 */
export async function pictureLimitProblem(input: Buffer | string, type: PictureAssetType): Promise<string | null> {
  const measured = await measureNewPicture(input, type);
  return 'problem' in measured ? measured.problem : null;
}

/**
 * What pictureLimitProblem says of a picture, or, for one within the limits,
 * the size pictureSize gives it, from one reading of its header.
 */
export async function measureNewPicture(input: Buffer | string, type: PictureAssetType): Promise<{ problem: string } | { size: PictureSize }> {
  const tooManyFrames = `An animated picture can have at most ${count(PICTURE_LIMITS.maxFrames)}.`;
  let width: number;
  let height: number;
  let frames: number;
  let shown: PictureSize;
  try {
    const header = await readHeader(input);
    if (header?.format === 'png') {
      const problem = sideProblem(header.width, header.height, PICTURE_LIMITS.maxSide, 'A picture');
      if (problem) return { problem };
    } else if (header?.format === 'webp') {
      const problem = header.canvas && sideProblem(header.canvas.width, header.canvas.height, WEBP_MAX_SIDE, 'A WebP picture');
      if (problem) return { problem };
      if (header.frames > PICTURE_LIMITS.maxFrames) {
        return { problem: `This animation has more than ${count(PICTURE_LIMITS.maxFrames)} frames. ${tooManyFrames}` };
      }
    }
    // Without `animated`, the height is one frame's and `pages` counts them.
    // Only the header is read, so the image library's default pixel limit
    // (16,383 squared, below 16,384 on each side) is lifted for it.
    const metadata = await (await openPicture(input, { limitInputPixels: false })).metadata();
    width = metadata.width ?? 0;
    height = metadata.height ?? 0;
    frames = metadata.pages ?? 1;
    shown = metadata.autoOrient;
    if (metadata.format === 'gif') {
      ({ width, height } = shown = await gifSize(input, { width, height }));
    }
  } catch {
    return { problem: UNREADABLE_PICTURE_MESSAGE };
  }
  if (!(width > 0 && height > 0 && frames > 0)) return { problem: UNREADABLE_PICTURE_MESSAGE };

  const tooLarge = sideProblem(width, height, PICTURE_LIMITS.maxSide, 'A picture');
  if (tooLarge) return { problem: tooLarge };
  if (frames === 1) return { size: shown };

  if (frames > PICTURE_LIMITS.maxFrames) {
    return { problem: `This animation has ${count(frames)} frames. ${tooManyFrames}` };
  }
  const pixels = width * height * frames;
  const limit = PICTURE_LIMITS.maxAnimatedPixels[type];
  if (pixels > limit) {
    return { problem: `This animation is ${millions(pixels)} pixels across its frames. ${ANIMATION_WORDS[type]} can be at most ${millions(limit)}.` };
  }
  return { size: shown };
}

/**
 * The size of a picture as it is shown, in its own pixels: one frame's, a
 * GIF's whole screen, and a photo stored on its side turned as its
 * orientation says. `input` is as pictureLimitProblem takes it.
 *
 * Read from the header, whatever stored file it is asked of. A file that is
 * no PNG, JPEG, WebP or GIF throws NotAPictureError, and one whose size
 * cannot be read throws too. A WebP with more frames than a picture may have
 * gives the canvas its own header states, since the image library takes time
 * that grows with the square of them (readHeader).
 */
export async function pictureSize(input: Buffer | string): Promise<PictureSize> {
  const header = await readHeader(input);
  if (header?.format === 'webp' && header.canvas && header.frames > PICTURE_LIMITS.maxFrames) return header.canvas;
  // As in pictureLimitProblem, the library's own pixel limit is lifted for the header.
  const { format, autoOrient } = await (await openPicture(input, { limitInputPixels: false })).metadata();
  const { width, height } = format === 'gif' ? await gifSize(input, autoOrient) : autoOrient;
  if (!(width > 0 && height > 0)) throw new Error('The picture states no size');
  return { width, height };
}

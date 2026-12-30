/**
 * A thumbnail is made only from a picture.
 *
 * The image library reads whatever it is given in any format it has a
 * reader for, SVG and PDF among them, and a thumbnail was made from any
 * file handed to it. A thumbnail is now made only from bytes identified as
 * PNG, JPEG, WebP or GIF; anything else gets none, as an unreadable picture
 * always has.
 *
 * Nor from one the library can only read by unpacking all of it, past what
 * there is room for: a file of a megabyte can be a gigabyte of pixels.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { generateThumbnail, THUMBNAILS } from '../thumbnails';
import { FILE_SAVE_LIMITS, thumbnailMayWait } from '../../services/fileSaves';
import { bytesUnpackedWhole } from '../pictureUnpacked';
import logger from '../logger';

let dir: string;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-thumbnails-'));
});

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const blank = () => sharp({ create: { width: 900, height: 600, channels: 3, background: '#557755' } });

async function write(name: string, bytes: Buffer | string): Promise<string> {
  const file = path.join(dir, name);
  fs.writeFileSync(file, bytes);
  return file;
}

describe('generateThumbnail', () => {
  it.each([
    ['PNG', () => blank().png().toBuffer(), 'png'],
    ['JPEG', () => blank().jpeg().toBuffer(), 'jpg'],
    ['WebP', () => blank().webp().toBuffer(), 'webp'],
    ['GIF', () => blank().gif().toBuffer(), 'gif'],
  ])('makes one from a %s picture, at most 512 pixels on its longer side', async (_format, make, ext) => {
    const file = await write(`picture.${ext}`, await make());
    const thumbnail = await generateThumbnail(file, 'someone');
    expect(thumbnail).toBe(path.join(dir, `thumb_picture.${ext}`));
    const meta = await sharp(thumbnail!).metadata();
    expect([meta.width, meta.height]).toEqual([512, 341]);
  });

  it.each([
    ['SVG', '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600"/></svg>', 'svg'],
    ['SVG under a picture\'s name', '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600"/></svg>', 'png'],
    ['plain text', 'Session notes, nothing more.', 'txt'],
    ['a PDF', '%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'pdf'],
  ])('makes none from %s', async (_label, content, ext) => {
    const file = await write(`not-a-picture-${ext}.${ext}`, content);
    expect(await generateThumbnail(file, 'someone')).toBeNull();
    expect(fs.existsSync(path.join(dir, `thumb_not-a-picture-${ext}.${ext}`))).toBe(false);
  });

  it('makes none from SVG after the letters GIF, and never reads it', async () => {
    // file-type calls anything starting with the letters GIF a GIF; the image
    // library's GIF reader wants GIF87a or GIF89a and hands the rest on.
    const warn = jest.spyOn(logger, 'warn');
    const error = jest.spyOn(logger, 'error');
    try {
      const file = await write('gif-svg.png', 'GIF<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600"/></svg>');
      expect(await generateThumbnail(file, 'someone')).toBeNull();
      expect(error).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith('No thumbnail made: the file is not a PNG, JPEG, WebP or GIF picture', expect.anything());
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }
  });
});

/** Whether each is read whole, and how many bytes it then takes, for a picture of 900 by 600. */
const PIXELS = 900 * 600;
const seeThrough = () => blank().ensureAlpha(0.5);
/** A PNG with 16 bits a channel, whose rows are what decides it. */
const deep = () => sharp(new Uint16Array(PIXELS * 3), { raw: { width: 900, height: 600, channels: 3 } }).toColourspace('rgb16');
const READ_WHOLE: Array<[string, () => Promise<Buffer>, string, number]> = [
  ['an interlaced PNG', () => blank().png({ progressive: true }).toBuffer(), 'png', PIXELS * 3],
  ['an interlaced PNG with see-through parts', () => seeThrough().png({ progressive: true }).toBuffer(), 'png', PIXELS * 4],
  ['an interlaced PNG of 16 bits a channel', () => deep().png({ progressive: true }).toBuffer(), 'png', PIXELS * 6],
  ['a lossless WebP', () => blank().webp({ lossless: true }).toBuffer(), 'webp', PIXELS * 4],
  ['a WebP with see-through parts', () => seeThrough().webp().toBuffer(), 'webp', PIXELS * 5],
  // Blocks of 8 by 8, 64 numbers of two bytes each: 114 by 76 of brightness, and of each colour as many or a quarter.
  ['a progressive JPEG', () => blank().jpeg({ progressive: true }).toBuffer(), 'jpg', (114 * 76 + 2 * 57 * 38) * 128],
  ['a progressive JPEG with all of its colour', () => blank().jpeg({ progressive: true, chromaSubsampling: '4:4:4' }).toBuffer(), 'jpg', 3 * 113 * 75 * 128],
  ['a progressive JPEG in grey', () => blank().toColourspace('b-w').jpeg({ progressive: true }).toBuffer(), 'jpg', 113 * 75 * 128],
  ['a GIF', () => blank().gif().toBuffer(), 'gif', PIXELS * 8],
];
const READ_IN_PARTS: Array<[string, () => Promise<Buffer>, string]> = [
  ['a PNG', () => blank().png().toBuffer(), 'png'],
  ['a JPEG', () => blank().jpeg().toBuffer(), 'jpg'],
  ['a WebP', () => blank().webp().toBuffer(), 'webp'],
];

describe('a picture the image library reads only by unpacking all of it', () => {
  const { unpackedAtMost } = THUMBNAILS;
  afterEach(() => { THUMBNAILS.unpackedAtMost = unpackedAtMost; });

  it.each(READ_WHOLE)('is known by its bytes, and how much it comes to: %s', async (label, make, ext, bytes) => {
    const file = await write(`whole-${label}.${ext}`, await make());
    expect(await bytesUnpackedWhole(file)).toBe(bytes);
  });

  it.each(READ_IN_PARTS)('is not %s of the ordinary kind', async (label, make, ext) => {
    const file = await write(`parts-${label}.${ext}`, await make());
    expect(await bytesUnpackedWhole(file)).toBe(0);
  });

  it.each(READ_WHOLE)('gets no thumbnail past what there is room for: %s', async (label, make, ext, bytes) => {
    const file = await write(`large-${label}.${ext}`, await make());
    THUMBNAILS.unpackedAtMost = bytes - 1;
    expect(await generateThumbnail(file, 'someone')).toBeNull();
    expect(fs.existsSync(path.join(dir, `thumb_large-${label}.${ext}`))).toBe(false);
    THUMBNAILS.unpackedAtMost = bytes;
    expect(await generateThumbnail(file, 'someone')).not.toBeNull();
  });

  it.each(READ_IN_PARTS)('leaves %s its thumbnail, however large it is', async (label, make, ext) => {
    const file = await write(`ordinary-${label}.${ext}`, await make());
    THUMBNAILS.unpackedAtMost = 0;
    expect(await generateThumbnail(file, 'someone')).not.toBeNull();
  });

  it('is an animated WebP too, for any frame of it that is', async () => {
    const frames = await Promise.all(['#aa3333', '#33aa33'].map((background) => sharp({ create: { width: 90, height: 60, channels: 3, background } }).png().toBuffer()));
    const moving = (options: sharp.WebpOptions) => sharp(frames, { join: { animated: true } }).webp(options).toBuffer();
    expect(await bytesUnpackedWhole(await write('moving.webp', await moving({})))).toBe(0);
    expect(await bytesUnpackedWhole(await write('moving-lossless.webp', await moving({ lossless: true })))).toBe(90 * 60 * 4);
  });

  it('is counted as the most it can come to where its header cannot be followed', async () => {
    const whole = await blank().jpeg({ progressive: true }).toBuffer();
    // A marker that has no length, which the library passes over: what follows it is not one.
    const odd = Buffer.concat([whole.subarray(0, 2), Buffer.from([0xff, 0x01]), whole.subarray(2)]);
    expect(await bytesUnpackedWhole(await write('odd.jpg', odd))).toBe(PIXELS * 3 * 2);
  });
});

describe('the work of making them', () => {
  it('keeps nothing of a picture once its thumbnail is made', async () => {
    const file = await write('let-go.png', await blank().png({ progressive: true }).toBuffer());
    expect(await generateThumbnail(file, 'someone')).not.toBeNull();
    expect(sharp.cache()).toMatchObject({ memory: { current: 0 }, items: { current: 0, max: 0 } });
  });

  it('is done one at a time, whoever uploads', async () => {
    let atMost = 0;
    const watching = setInterval(() => { atMost = Math.max(atMost, sharp.counters().process + sharp.counters().queue); }, 1);
    try {
      const files = await Promise.all(Array.from({ length: 6 }, async (_, i) => write(`many-${i}.png`, await blank().png().toBuffer())));
      atMost = 0;
      const made = await Promise.all(files.map((file, i) => generateThumbnail(file, `uploader ${i % 3}`)));
      expect(made).not.toContain(null);
      expect(atMost).toBe(1);
    } finally {
      clearInterval(watching);
    }
  });

  it('goes without one that has no turn in the time an upload can wait', async () => {
    const { waitMs } = THUMBNAILS;
    const files = await Promise.all(['first', 'second'].map(async (name) => write(`${name}-in-line.png`, await blank().png().toBuffer())));
    THUMBNAILS.waitMs = 0;
    try {
      const [first, second] = await Promise.all(files.map((file) => generateThumbnail(file, 'someone')));
      expect(first).not.toBeNull();
      expect(second).toBeNull();
    } finally {
      THUMBNAILS.waitMs = waitMs;
    }
  });

  it('is over, one way or the other, in the time a save over a picture gives it', () => {
    const { timeout } = FILE_SAVE_LIMITS;
    const waits = thumbnailMayWait(Date.now() + timeout);
    expect(waits).toBeGreaterThan(10_000);
    expect(waits + THUMBNAILS.makeSeconds * 1000).toBeLessThan(timeout);
  });
});

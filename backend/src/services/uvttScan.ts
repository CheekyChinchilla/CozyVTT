/**
 * uvttScan.ts
 * A Universal VTT file read a piece at a time: its picture decoded as it goes
 * by, and the rest of its text kept to be read as JSON.
 *
 * The picture is base64 inside the JSON and nearly all of the file. Held whole,
 * with the picture decoded beside it, the largest file took more than a hundred
 * megabytes. So no more of it is in memory at once than a piece of the file and
 * the text that is not the picture, and that has a limit.
 */

import { createReadStream, promises as fs } from 'fs';
import { Refused } from '../utils/refused';

/**
 * The most values a UVTT file may hold, where each point, door, light and
 * setting is a few. A map takes at most 5,000 walls and 200 lights, a few tens
 * of thousands of values; Dungeondraft's furniture walls stay in the file even
 * when they are left out, and can add a few hundred thousand more. Reading 2.7
 * million points as JSON took the backend past its memory limit.
 */
export const MAX_UVTT_JSON_VALUES = 1_000_000;

/** The most text a file may hold beside its picture, in bytes. The walls, doors and lights of the largest map come to about a megabyte. */
export const MAX_UVTT_TEXT_BYTES = 8 * 1024 * 1024;

/** Why no map can be made of a file, in words for the GM. */
export class UVTTRefused extends Refused {
  constructor(message: string) { super({ status: 400, error: 'Parse Error', message }); }
}

/** What a file is refused with that holds more text, or more once it is read, than there is room for. */
export const TOO_MUCH_BESIDE_THE_PICTURE =
  'This file holds much more beside its picture than a map can hold. Split it into smaller maps in the tool that made it.';

const [QUOTE, COMMA, SLASH, COLON, PADDING] = [0x22, 0x2c, 0x2f, 0x3a, 0x3d];
const [OPEN_LIST, BACKSLASH, CLOSE_LIST, LETTER_U, OPEN_OBJECT, CLOSE_OBJECT] = [0x5b, 0x5c, 0x5d, 0x75, 0x7b, 0x7d];

/** Base64's characters, the URL-safe two included, as Node's decoder takes them. */
const BASE64_DIGIT = new Uint8Array(256);
for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/-_') BASE64_DIGIT[c.charCodeAt(0)] = 1;

/**
 * The most of the picture turned into a string at once: a multiple of four,
 * and small enough that each short-lived string is collected at once.
 */
const DECODE_PIECE = 64 * 1024;

/** How much of a file is read at a time, in bytes. */
const PIECE_BYTES = 256 * 1024;

/** Where a file's picture goes. One that names two has the last, as JSON would: `begin` starts it again. */
export interface PictureTo {
  begin(): void;
  write(bytes: Buffer): void;
}

/** The text of a picture, in pieces: `take` for each, between the quotes and as written, and `end`. */
interface PictureText {
  take(piece: Buffer): void;
  end(): void;
}

/**
 * Decodes one picture's text. It may begin with a `data:` address, up to its
 * comma, and have its slashes escaped, as some tools write them. What is no
 * base64 is passed over, and what follows the padding too.
 */
function pictureText(to: PictureTo, maxBytes: number): PictureText {
  /** An escape begun, `\` or `\u` and the digits so far. */
  let escape = '';
  /** The first few characters, until they say whether an address comes first. */
  let opening: Buffer | null = Buffer.alloc(0);
  let isInAddress = false;
  let isPadded = false;
  let digits = 0;
  /** Up to three digits, which wait for a fourth. */
  let left = '';

  const decode = (text: Buffer) => {
    digits += text.length;
    if (Math.floor((digits * 3) / 4) > maxBytes) {
      throw new UVTTRefused(`The picture inside this file is too large. Maps must be smaller than ${Math.round(maxBytes / (1024 * 1024))}MB.`);
    }
    for (let at = 0; at < text.length; at += DECODE_PIECE) {
      const next = left + text.toString('latin1', at, at + DECODE_PIECE);
      const whole = next.length - (next.length % 4);
      write(next.slice(0, whole));
      left = next.slice(whole);
    }
  };
  const write = (text: string) => {
    const bytes = Buffer.allocUnsafe(Math.ceil((text.length * 3) / 4));
    const written = bytes.write(text, 'base64');
    if (written > 0) to.write(bytes.subarray(0, written));
  };

  const takeDigits = (text: Buffer) => {
    if (isPadded) return;
    let plain = 0;
    while (plain < text.length && BASE64_DIGIT[text[plain]] === 1) plain += 1;
    if (plain === text.length) {
      decode(text);
      return;
    }
    const padding = text.indexOf(PADDING);
    isPadded = padding !== -1;
    decode(Buffer.from(text.subarray(0, isPadded ? padding : text.length).filter((byte) => BASE64_DIGIT[byte] === 1)));
  };

  const afterAddress = (text: Buffer) => {
    if (!isInAddress) {
      takeDigits(text);
      return;
    }
    const comma = text.indexOf(COMMA);
    if (comma === -1) return;
    isInAddress = false;
    takeDigits(text.subarray(comma + 1));
  };

  const takePlain = (text: Buffer) => {
    if (opening === null) {
      afterAddress(text);
      return;
    }
    opening = Buffer.concat([opening, text]);
    if (opening.length < 'data:'.length) return;
    const all = opening;
    opening = null;
    isInAddress = all.toString('latin1', 0, 'data:'.length) === 'data:';
    afterAddress(all);
  };

  /** The text with its escapes read: a slash, or a character by its number. Any other is of no use to a picture. */
  const unescaped = (piece: Buffer): Buffer => {
    const text = Buffer.allocUnsafe(piece.length);
    let length = 0;
    for (const byte of piece) {
      if (escape === '') {
        if (byte === BACKSLASH) escape = '\\';
        else text[length++] = byte;
      } else if (escape === '\\') {
        if (byte === SLASH) text[length++] = byte;
        escape = byte === LETTER_U ? '\\u' : '';
      } else {
        escape += String.fromCharCode(byte);
        if (escape.length < '\\u0000'.length) continue;
        const code = Number.parseInt(escape.slice(2), 16);
        if (code < 0x80) text[length++] = code;
        escape = '';
      }
    }
    return text.subarray(0, length);
  };

  return {
    take(piece) {
      takePlain(escape === '' && !piece.includes(BACKSLASH) ? piece : unescaped(piece));
    },
    end() {
      if (opening !== null) takeDigits(opening);
      write(left);
    },
  };
}

/** Whether the text of a key, as it is written, is `image`. */
function isImageKey(written: Buffer): boolean {
  const text = written.toString('latin1');
  if (!text.includes('\\')) return text === 'image';
  try {
    return JSON.parse(`"${text}"`) === 'image';
  } catch {
    return false;
  }
}

/** The longest `image` can be written, each letter by its number. */
const LONGEST_IMAGE_KEY = 'image'.length * '\\u0000'.length;

export interface UVTTScanned {
  /** The file's text without that of its picture, for which there is an empty string. */
  text: Buffer;
  hasPicture: boolean;
}

/**
 * Reads the JSON of a file in the pieces it is given, without parsing it:
 * `picture` is given what the string value of the top-level object's
 * `"image"` comes to. Throws, with a reason a GM can read, once the file holds
 * more than MAX_UVTT_JSON_VALUES values (one for each object or list opened
 * and one for each comma, outside strings), more than MAX_UVTT_TEXT_BYTES
 * beside the picture, or a picture of more than `maxImageBytes`.
 *
 * JSON's structural characters are ASCII, and no byte of a multi-byte UTF-8
 * character is, so the bytes are read as they are.
 */
export function scanUvtt(picture: PictureTo, maxImageBytes = Infinity): { take(piece: Buffer): void; end(): UVTTScanned } {
  // Made once for all of it: it may come in pieces of a few bytes, each of which
  // would take a hundred, and joining them would take as much again.
  const kept = Buffer.allocUnsafeSlow(MAX_UVTT_TEXT_BYTES);
  let keptBytes = 0;
  let count = 0;
  let depth = 0;
  // Inside the top-level object: the next string is a key, the last key read
  // was "image", and the value after the colon is its.
  let expectKey = false;
  let keyIsImage = false;
  let valueOfImage = false;
  /** The string it is in, and whether the byte before was a backslash that escapes the next. */
  let within: 'no string' | 'a string' | 'a key' | PictureText = 'no string';
  let isEscape = false;
  let key = Buffer.alloc(0);
  let hasPicture = false;

  const keep = (text: Buffer) => {
    if (keptBytes + text.length > MAX_UVTT_TEXT_BYTES) throw new UVTTRefused(TOO_MUCH_BESIDE_THE_PICTURE);
    keptBytes += text.copy(kept, keptBytes);
  };
  const countOne = () => {
    count += 1;
    if (count > MAX_UVTT_JSON_VALUES) {
      throw new UVTTRefused(
        `This file holds more than ${MAX_UVTT_JSON_VALUES.toLocaleString('en-US')} points, doors, lights and settings, ` +
          'far more than a map can hold. Split it into smaller maps in the tool that made it.',
      );
    }
  };
  /** Where the string it is in ends in `piece`, from `at` on: its closing quote, or the end of the piece. */
  const endOfString = (piece: Buffer, at: number): number => {
    let i = at;
    for (; i < piece.length; i += 1) {
      if (isEscape) isEscape = false;
      else if (piece[i] === BACKSLASH) isEscape = true;
      else if (piece[i] === QUOTE) break;
    }
    return i;
  };
  const beginString = () => {
    if (depth === 1 && expectKey) {
      within = 'a key';
      key = Buffer.alloc(0);
      expectKey = false;
    } else if (depth === 1 && valueOfImage) {
      picture.begin();
      within = pictureText(picture, maxImageBytes);
      hasPicture = true;
    } else {
      within = 'a string';
    }
    valueOfImage = false;
  };

  return {
    take(piece) {
      let keptTo = 0;
      let i = 0;
      while (i < piece.length) {
        if (within !== 'no string') {
          const end = endOfString(piece, i);
          if (within === 'a key') {
            if (key.length <= LONGEST_IMAGE_KEY) key = Buffer.concat([key, piece.subarray(i, end)]);
          } else if (within !== 'a string') {
            keep(piece.subarray(keptTo, i));
            within.take(piece.subarray(i, end));
            keptTo = end;
          }
          if (end === piece.length) break;
          if (within === 'a key') keyIsImage = isImageKey(key);
          else if (within !== 'a string') within.end();
          within = 'no string';
          i = end + 1;
          continue;
        }
        const c = piece[i];
        i += 1;
        if (c === QUOTE) {
          beginString();
        } else if (c === OPEN_OBJECT || c === OPEN_LIST) {
          countOne();
          depth += 1;
          expectKey = depth === 1 && c === OPEN_OBJECT;
          valueOfImage = false;
        } else if (c === CLOSE_OBJECT || c === CLOSE_LIST) {
          depth -= 1;
          valueOfImage = false;
        } else if (c === COMMA) {
          countOne();
          if (depth === 1) expectKey = true;
          valueOfImage = false;
        } else if (c === COLON) {
          valueOfImage = depth === 1 && keyIsImage;
          keyIsImage = false;
        }
      }
      keep(piece.subarray(keptTo));
    },
    end: () => ({ text: kept.subarray(0, keptBytes), hasPicture }),
  };
}

/** Scans the file at `filePath`, with its picture written to `picturePath`. */
export async function scanUvttFile(filePath: string, picturePath: string, maxImageBytes: number): Promise<UVTTScanned> {
  let decoded: Buffer[] = [];
  let isBegunAgain = false;
  const scan = scanUvtt({
    begin() {
      decoded = [];
      isBegunAgain = true;
    },
    write: (bytes) => { decoded.push(bytes); },
  }, maxImageBytes);
  const out = await fs.open(picturePath, 'w');
  try {
    let at = 0;
    for await (const piece of createReadStream(filePath, { highWaterMark: PIECE_BYTES }) as AsyncIterable<Buffer>) {
      scan.take(piece);
      if (isBegunAgain) {
        await out.truncate(0);
        at = 0;
        isBegunAgain = false;
      }
      for (const bytes of decoded) at += (await out.write(bytes, 0, bytes.length, at)).bytesWritten;
      decoded = [];
    }
    return scan.end();
  } finally {
    await out.close();
  }
}

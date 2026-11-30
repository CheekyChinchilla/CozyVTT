/**
 * Where a text stops being JSON: the first place JSON.parse could not read
 * past, as a line, a column and a few characters around it, so a person
 * writing a file by hand can find the mistake.
 *
 * Read once, a character at a time, with a list of its own for what is
 * open, so a text of any size and nesting costs time in proportion to its
 * length and nothing is recursed into. It reads JSON as JSON.parse does:
 * the four kinds of white space, no comments, no trailing commas, strings
 * in double quotes with no control character in them, and numbers as JSON
 * writes them.
 */

import { withUnseenShown } from './unseenText';

/** A place in a text: its line and column, each counted from 1, and the text around it. */
export interface JsonSyntaxFault {
  /** Where in the text, counted in UTF-16 units from 0. */
  offset: number;
  line: number;
  /** Counted in characters, so a symbol outside the first plane of Unicode is one. */
  column: number;
  /** A few characters of the line around the place, made safe to show; empty where the line holds nothing there. */
  excerpt: string;
}

const isSpace = (code: number): boolean => code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
const isDigit = (code: number): boolean => code >= 0x30 && code <= 0x39;
const isHex = (code: number): boolean => isDigit(code) || (code >= 0x41 && code <= 0x46) || (code >= 0x61 && code <= 0x66);

/** The escapes a JSON string may hold after a backslash, `u` aside. */
const ESCAPES = new Set(['"', '\\', '/', 'b', 'f', 'n', 'r', 't']);

/** Where a string that opens at `start` ends, past its closing quote; or the fault, as a negative number less one. */
function stringEnd(text: string, start: number): number {
  let at = start + 1;
  while (at < text.length) {
    const code = text.charCodeAt(at);
    if (code === 0x22) return at + 1;
    if (code < 0x20) return -at - 1;
    if (code === 0x5c) {
      const next = text[at + 1];
      if (next === 'u') {
        for (let digit = 2; digit < 6; digit++) if (!isHex(text.charCodeAt(at + digit))) return -(at + digit) - 1;
        at += 6;
      } else if (next !== undefined && ESCAPES.has(next)) {
        at += 2;
      } else {
        return -(at + 1) - 1;
      }
    } else {
      at++;
    }
  }
  return -text.length - 1;
}

/** Where a number that starts at `start` ends; or the fault, as a negative number less one. */
function numberEnd(text: string, start: number): number {
  let at = start;
  if (text.charCodeAt(at) === 0x2d) at++;
  if (text.charCodeAt(at) === 0x30) at++;
  else if (isDigit(text.charCodeAt(at))) while (isDigit(text.charCodeAt(at))) at++;
  else return -at - 1;
  if (text.charCodeAt(at) === 0x2e) {
    at++;
    if (!isDigit(text.charCodeAt(at))) return -at - 1;
    while (isDigit(text.charCodeAt(at))) at++;
  }
  if (text.charCodeAt(at) === 0x65 || text.charCodeAt(at) === 0x45) {
    at++;
    if (text.charCodeAt(at) === 0x2b || text.charCodeAt(at) === 0x2d) at++;
    if (!isDigit(text.charCodeAt(at))) return -at - 1;
    while (isDigit(text.charCodeAt(at))) at++;
  }
  return at;
}

/** Where a literal that starts at `start` ends; or the fault, as a negative number less one. */
function literalEnd(text: string, start: number, word: string): number {
  for (let index = 0; index < word.length; index++) {
    if (text[start + index] !== word[index]) return -(start + index) - 1;
  }
  return start + word.length;
}

/** What may come next: a value, a value or the end of a list, a key or the end of an object, a key, a colon, or what follows a value. */
type Expecting = 'value' | 'valueOrEnd' | 'keyOrEnd' | 'key' | 'colon' | 'after';

/** Where a value written at `at` ends; or the fault, as a negative number less one. Null where no value starts with this character. */
function scalarEnd(text: string, at: number): number | null {
  const code = text.charCodeAt(at);
  if (code === 0x22) return stringEnd(text, at);
  if (code === 0x2d || isDigit(code)) return numberEnd(text, at);
  if (text[at] === 't') return literalEnd(text, at, 'true');
  if (text[at] === 'f') return literalEnd(text, at, 'false');
  if (text[at] === 'n') return literalEnd(text, at, 'null');
  return null;
}

/** The offset of the first place `text` is not JSON; null when it is JSON. */
export function jsonSyntaxFaultOffset(text: string): number | null {
  const open: number[] = [];
  let expecting: Expecting = 'value';
  let at = 0;
  for (;;) {
    while (at < text.length && isSpace(text.charCodeAt(at))) at++;
    if (at >= text.length) return expecting === 'after' && open.length === 0 ? null : text.length;
    const code = text.charCodeAt(at);
    const top = open[open.length - 1];
    switch (expecting) {
      case 'value':
      case 'valueOrEnd': {
        if (expecting === 'valueOrEnd' && code === 0x5d) {
          open.pop();
          at++;
          expecting = 'after';
        } else if (code === 0x7b || code === 0x5b) {
          open.push(code);
          at++;
          expecting = code === 0x7b ? 'keyOrEnd' : 'valueOrEnd';
        } else {
          const end = scalarEnd(text, at);
          if (end === null) return at;
          if (end < 0) return -end - 1;
          at = end;
          expecting = 'after';
        }
        break;
      }
      case 'keyOrEnd':
      case 'key': {
        if (expecting === 'keyOrEnd' && code === 0x7d) {
          open.pop();
          at++;
          expecting = 'after';
          break;
        }
        if (code !== 0x22) return at;
        const end = stringEnd(text, at);
        if (end < 0) return -end - 1;
        at = end;
        expecting = 'colon';
        break;
      }
      case 'colon':
        if (code !== 0x3a) return at;
        at++;
        expecting = 'value';
        break;
      case 'after':
        if (top === undefined) return at;
        if (code === 0x2c) {
          at++;
          expecting = top === 0x7b ? 'key' : 'value';
        } else if ((top === 0x7b && code === 0x7d) || (top === 0x5b && code === 0x5d)) {
          open.pop();
          at++;
        } else {
          return at;
        }
        break;
    }
  }
}

/** How many characters of the line a fault's excerpt shows before it, and from it on. */
const BEFORE = 24;
const FROM = 16;

/** Whether the code unit at `at` is the second half of a surrogate pair. */
const isLowHalf = (text: string, at: number): boolean => {
  const code = text.charCodeAt(at);
  return code >= 0xdc00 && code <= 0xdfff && at > 0 && text.charCodeAt(at - 1) >= 0xd800 && text.charCodeAt(at - 1) <= 0xdbff;
};

/** The line, column and excerpt of an offset in `text`. */
export function jsonSyntaxFaultAt(text: string, offset: number): JsonSyntaxFault {
  let line = 1;
  let lineStart = 0;
  for (let at = 0; at < offset; at++) {
    const code = text.charCodeAt(at);
    if (code === 0x0a || (code === 0x0d && text.charCodeAt(at + 1) !== 0x0a)) {
      line++;
      lineStart = at + 1;
    }
  }
  let column = 1;
  for (let at = lineStart; at < offset; at++) if (!isLowHalf(text, at)) column++;
  let lineEnd = offset;
  while (lineEnd < text.length && text.charCodeAt(lineEnd) !== 0x0a && text.charCodeAt(lineEnd) !== 0x0d) lineEnd++;
  // Cut on whole characters, in code units: a line can be the whole file.
  let start = Math.max(lineStart, offset - BEFORE);
  if (start > lineStart && isLowHalf(text, start)) start++;
  let end = Math.min(lineEnd, offset + FROM);
  if (end < lineEnd && isLowHalf(text, end)) end++;
  const piece = withUnseenShown(text.slice(start, end)).trim();
  const excerpt = piece === '' ? '' : `${start > lineStart ? '...' : ''}${piece}${end < lineEnd ? '...' : ''}`;
  return { offset, line, column, excerpt };
}

/** The first place `text` is not JSON, or null when it is. */
export function jsonSyntaxFault(text: string): JsonSyntaxFault | null {
  const offset = jsonSyntaxFaultOffset(text);
  return offset === null ? null : jsonSyntaxFaultAt(text, offset);
}

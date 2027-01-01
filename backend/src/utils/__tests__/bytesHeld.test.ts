/**
 * What is held is counted by the memory it takes, and never for less than that,
 * whatever shape its sender gave it: a shape that was counted short would be a
 * way past every limit on what is held.
 */

import { once } from 'events';
import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import { Worker } from 'worker_threads';
import { z } from 'zod';
import { bytesHeld, bytesOnceStored } from '../bytesHeld';
import { bytesOnceRead } from '../bytesOnceRead';
import { bytesOfBody, UNDER_WAY } from '../underWay';
import { MAX_FOG_CELLS } from '../../validators/mapLimits';
import { timeBudget } from '../../__tests__/helpers/timeBudget';

/** What is in memory once all that nothing holds has been collected. */
function memoryHeld(): number {
  setFlagsFromString('--expose-gc');
  runInNewContext('gc()');
  runInNewContext('gc()');
  const { heapUsed, arrayBuffers } = process.memoryUsage();
  return heapUsed + arrayBuffers;
}

/** How much `make` leaves in memory, and what it made. */
function kept<T>(make: () => T): { bytes: number; value: T } {
  const before = memoryHeld();
  const value = make();
  return { bytes: memoryHeld() - before, value };
}

/** The same text as the server reads it off a connection. One put together from parts is copied as it is read, and that would be measured too. */
const inOnePiece = (text: string): string => Buffer.from(text).toString();

/**
 * Reads each text it is sent, and answers with how much that left in memory.
 * It has a heap of its own with nothing else in it, which is collected in a
 * few milliseconds and grows by nothing but what was read.
 */
const READS_AND_WEIGHS = `
  const { parentPort } = require('worker_threads');
  require('v8').setFlagsFromString('--expose-gc');
  const collect = require('vm').runInNewContext('gc');
  const memoryHeld = () => {
    collect();
    collect();
    const { heapUsed, arrayBuffers } = process.memoryUsage();
    return heapUsed + arrayBuffers;
  };
  const aMoment = () => new Promise((resolve) => setTimeout(resolve, 20));
  parentPort.on('message', async (sent) => {
    const before = memoryHeld();
    const value = JSON.parse(sent);
    let bytes = memoryHeld() - before;
    // A collection on a busy machine may not have given back yet all it found: the least of a few weighings is what the value holds.
    for (let i = 0; i < 3; i += 1) {
      await aMoment();
      bytes = Math.min(bytes, memoryHeld() - before);
    }
    parentPort.postMessage({ bytes, wasRead: value !== undefined, sent: sent.length });
  });
`;
let reader: Worker;

/** How much `sent` takes in memory once it is read. */
async function onceRead(sent: string): Promise<number> {
  const answered = once(reader, 'message') as Promise<[{ bytes: number; wasRead: boolean; sent: number }]>;
  reader.postMessage(sent);
  const [answer] = await answered;
  expect(answer).toMatchObject({ wasRead: true, sent: sent.length });
  return answer.bytes;
}

// What the first of these measured would be measured with: code made ready, and what was loaded before let go.
beforeAll(async () => {
  bytesHeld(kept(() => JSON.parse('[{"a":1}]') as unknown).value);
  reader = new Worker(READS_AND_WEIGHS, { eval: true });
  await onceRead('[{"a":1}]');
});

afterAll(() => reader.terminate());

/** How far under what a value takes its count may come: what else the process did meanwhile. */
const MARGIN = 0.02;
const NOISE = 100_000;

/** About so many bytes of text: a list, or an object, of as many of these as that takes. */
const TEXT_BYTES = 400_000;
function many(one: (i: number) => string, [open, close]: readonly [string, string] = ['[', ']']): string {
  const parts: string[] = [];
  for (let i = 0, length = 0; length < TEXT_BYTES; i += 1) {
    const part = one(i);
    parts.push(part);
    length += part.length + 1;
  }
  return `${open}${parts.join()}${close}`;
}
const AS_OBJECT = ['{', '}'] as const;
const id = (i: number): string => i.toString(36);
const objectOf = (count: number, key: (j: number) => string): string => `{${Array.from({ length: count }, (_, j) => `"${key(j)}":1`).join()}}`;
/** Ten keys in another order each time. */
const inOwnOrder = (i: number): string => {
  const keys = [...'abcdefghij'];
  let left = i;
  for (let j = keys.length - 1; j > 0; j -= 1) {
    const other = left % (j + 1);
    left = Math.floor(left / (j + 1));
    [keys[j], keys[other]] = [keys[other], keys[j]];
  }
  return `{${keys.map((key) => `"${key}":1`).join()}}`;
};

const IN_ANOTHER_ORDER = 'objects of the same keys in another order each';

/** Text a hostile sender may write, by what it is made of, and how many times what it takes it may be counted for. */
const SHAPES: Array<[string, number, () => string]> = [
  ['one key as long as the text', 2.1, () => `{"${'k'.repeat(TEXT_BYTES)}":1}`],
  ['one such key of two-byte characters', 1.1, () => `{"${'я'.repeat(TEXT_BYTES / 2)}":1}`],
  ['one text', 2.1, () => JSON.stringify('a'.repeat(TEXT_BYTES))],
  ['one text of two-byte characters', 1.1, () => JSON.stringify('я'.repeat(TEXT_BYTES / 2))],
  ['one text with a single two-byte character', 1.1, () => JSON.stringify(`${'a'.repeat(TEXT_BYTES)}я`)],
  ['short texts beside one of a two-byte character', 2, () => many((i) => (i ? `"plain text ${id(i)}"` : '"я"'))],
  ['texts written with escapes', 8, () => many((i) => `"\\u0061\\n${id(i)}"`)],
  ['empty objects', 1.1, () => many(() => '{}')],
  ['empty lists', 1.6, () => many(() => '[]')],
  ['empty texts', 5, () => many(() => '""')],
  ['lists of one number', 1.1, () => many(() => '[1]')],
  ['lists of a decimal and a text', 1.5, () => many(() => '[1.5,""]')],
  ['short texts', 1.6, () => many((i) => `"${id(i)}"`)],
  ['numbers with a place of their own', 1.1, () => many((i) => (i % 2 ? '-0' : `1e${i % 300}`)).replace('[', '[null,')],
  ['objects of one shape', 2, () => many(() => '{"a":1}')],
  ['objects each with a key of its own', 2, () => many((i) => `{"${id(i)}":1}`)],
  ['objects each with two keys of its own', 2.5, () => many((i) => `{"${id(i)}":1,"${id(i)}x":1}`)],
  [IN_ANOTHER_ORDER, 4, () => many(inOwnOrder)],
  ['objects each with a number for a key', 2.5, () => many((i) => `{"${i * 7}":1}`)],
  ['objects of one number for a key', 2.5, () => many(() => '{"17":1}')],
  ['objects of one large number for a key', 2.5, () => many(() => '{"4000000000":1}')],
  ['one object of many keys', 4, () => many((i) => `"${id(i)}":1`, AS_OBJECT)],
  ['one object of many numbers for keys', 7, () => many((i) => `"${i * 50}":1`, AS_OBJECT)],
  ['objects of the same 200 keys', 5, () => many(() => objectOf(200, id))],
  ['objects of the same 1,366 keys', 5, () => many(() => objectOf(1_366, id))],
  ['objects of 200 keys of their own', 5, () => many((i) => objectOf(200, (j) => id(i * 200 + j)))],
  ['lists in lists', 1.1, () => `${'['.repeat(TEXT_BYTES / 2)}${']'.repeat(TEXT_BYTES / 2)}`],
  ['objects in objects', 2.5, () => `${'{"a":'.repeat(TEXT_BYTES / 6)}1${'}'.repeat(TEXT_BYTES / 6)}`],
  ['walls', 2, () => many((i) => `{"id":"wall-${i}-abcdefghijkl","x1":${i + 0.5},"y1":${i % 900},"x2":${i + 0.25},"y2":12,"type":"wall"}`)],
];

it.each(SHAPES)('counts %s for no less than it takes, and for no more than %d times that', async (_what, atMost, text) => {
  const sent = inOnePiece(text());
  const bytes = await onceRead(sent);
  const counted = bytesHeld(JSON.parse(sent));
  expect(counted).toBeGreaterThan(bytes * (1 - MARGIN) - NOISE);
  expect(counted).toBeLessThan(bytes * atMost + NOISE);
  // And before it is read, by its text alone.
  expect(bytesOnceRead(sent)).toBeGreaterThan(bytes * (1 - MARGIN) - NOISE);
  expect(bytesOnceRead(sent)).toBeLessThan(bytes * atMost + NOISE);
  // What a message is counted for, which is told by its length alone.
  const atMostByLength = UNDER_WAY.perByteSent * sent.length;
  expect(atMostByLength).toBeGreaterThan(bytes * (1 - MARGIN) - NOISE);
  // What a request is: as it was read, as it is checked and as the database is given it, and its text twice.
  expect(bytesOfBody(JSON.parse(sent), sent.length)).toBeGreaterThan(Math.min(3 * bytes + 2 * sent.length, atMostByLength) * (1 - MARGIN) - 3 * NOISE);
});

it.each<[string, (i: number) => number]>([
  ['squares', (i) => i], ['one square again and again', () => 1], ['numbers that are no squares', (i) => i + 0.5],
])('counts %s in a live message for no less than they and their checked copy take', (_what, one) => {
  const sent = inOnePiece(JSON.stringify(Array.from({ length: MAX_FOG_CELLS }, (_, i) => one(i))));
  const list = z.array(z.number());
  const { bytes } = kept(() => {
    const read = JSON.parse(sent) as unknown;
    return [read, list.parse(read)];
  });
  expect(UNDER_WAY.perSquare * MAX_FOG_CELLS).toBeGreaterThan(bytes * (1 - MARGIN) - NOISE);
});

/** Numbers that look random and are the same each time, from 0 up to 1. */
function numbersFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

/** One value of a hostile sender's making: what it is made of, how deep and how long, all by `next`. */
function anyValue(next: () => number, deep: number): string {
  const upTo = (count: number): number => Math.floor(next() * count);
  const text = (): string => `"${(next() < 0.3 ? 'я' : 'a').repeat(upTo(12))}${id(upTo(1e9))}"`;
  const key = [
    () => `"k${upTo(8)}"`, () => `"${id(upTo(1e9))}"`, () => `"${upTo(4e9)}"`, () => `"${upTo(30)}"`, () => `"${'long'.repeat(upTo(200))}"`,
  ][upTo(5)];
  const leaf = (): string => [() => '{}', () => '[]', text, () => '1.5', () => '-0', () => 'true', () => '""', () => '3000000000'][upTo(8)]();
  const inside = (): string => (deep > 0 && next() < 0.5 ? anyValue(next, deep - 1) : leaf());
  const count = next() < 0.05 ? upTo(60) : upTo(5);
  return next() < 0.4
    ? `[${Array.from({ length: count }, inside).join()}]`
    : `{${Array.from({ length: count }, () => `${key()}:${inside()}`).join()}}`;
}

it.each(Array.from({ length: 12 }, (_, i) => [i + 1]))('counts none of what a sender may make up for less than it takes (%d)', async (seed) => {
  const next = numbersFrom(seed * 7_919);
  // A few makings, each again and again, or a new one each time.
  const some = Array.from({ length: 6 }, () => anyValue(next, 4));
  const sent = inOnePiece(many(() => (seed % 2 ? anyValue(next, 4) : some[Math.floor(next() * some.length)])));
  const bytes = await onceRead(sent);
  expect(bytesHeld(JSON.parse(sent))).toBeGreaterThan(bytes * (1 - MARGIN) - NOISE);
  expect(bytesOnceRead(sent)).toBeGreaterThan(bytes * (1 - MARGIN) - NOISE);
});

it('counts a set, a map and a buffer by what is in them', () => {
  const { bytes, value } = kept(() => ({
    sets: Array.from({ length: 2_000 }, (_, i) => new Set([i, `${i}`, `x${i}`])),
    one: new Set(Array.from({ length: 20_000 }, (_, i) => `token-${i}`)),
    map: new Map(Array.from({ length: 20_000 }, (_, i) => [`token-${i}`, [i]])),
    buffers: Array.from({ length: 200 }, () => new Uint8Array(4_000)),
  }));
  expect(bytesHeld(value)).toBeGreaterThan(bytes * (1 - MARGIN) - NOISE);
  expect(bytesHeld(value)).toBeLessThan(bytes * 2);
});

it('counts what is nested as deep as a message can be', () => {
  const deep: unknown = JSON.parse(`${'['.repeat(500_000)}${']'.repeat(500_000)}`);
  expect(bytesHeld(deep)).toBe(500_000 * 48 + 499_999 * 8);
});

it('counts a megabyte of any shape within a second', () => {
  for (const [, , text] of SHAPES) {
    const value: unknown = JSON.parse(text());
    const from = performance.now();
    bytesHeld(value);
    expect(performance.now() - from).toBeLessThan(timeBudget(1_000));
  }
});

describe('what is stored, once it is read again', () => {
  // The database gives the keys of an object back in one order, whichever they were sent in.
  it.each(SHAPES.filter(([what]) => what !== IN_ANOTHER_ORDER))('counts %s for no less than it takes', async (_what, _atMost, text) => {
    const sent = inOnePiece(text());
    expect(bytesOnceStored(JSON.parse(sent))).toBeGreaterThan((await onceRead(sent)) * (1 - MARGIN) - NOISE);
  });

  it('counts one number, true, false or null as it does another', () => {
    const holding = (value: unknown) => bytesOnceStored([{ position: { x: value, y: 3 } }, value]);
    expect(new Set([0, 7, -1, 4.125, 3e9, 1e300, true, false, null].map(holding)).size).toBe(1);
  });

  it('counts the same whichever order its keys are in', () => {
    const [a, b] = [{ name: 'Reed', hp: { current: 3, max: 7 } }, { hp: { max: 7, current: 3 }, name: 'Reed' }];
    expect(bytesOnceStored([a, b])).toBe(bytesOnceStored([a, a]));
    expect(bytesOnceStored(b)).toBe(bytesOnceStored(a));
  });
});

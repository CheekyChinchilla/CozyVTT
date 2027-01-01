/**
 * A refused request says which field it is about, in a sentence. A route that
 * answered with the first problem alone said that something had to be a
 * number, of a light sent without an `x`.
 */

import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { firstIssueMessage, issueMessages, ISSUES_IN_ONE_MESSAGE } from '../issueMessages';

const problem = (schema: z.ZodType, value: unknown, root?: string) => {
  const parsed = schema.safeParse(value);
  if (parsed.success) throw new Error('it was taken');
  return firstIssueMessage(parsed.error, 'Invalid', root);
};

const Lamp = z.object({ x: z.number(), colour: z.enum(['red', 'blue']), name: z.string().max(3), url: z.url(), id: z.uuid() }).partial().extend({ x: z.number() });

it.each<[unknown, string]>([
  [{}, 'X must be given'],
  [{ x: 1, colour: 'green' }, 'Colour must be one of: red, blue'],
  [{ x: 1, name: 'long' }, 'Name can be at most 3 characters'],
  [{ x: 1, url: 'no' }, 'URL must be a web address'],
  [{ x: 1, id: 'no' }, 'ID must be a UUID'],
])('names the field of %j', (value, said) => {
  expect(problem(Lamp, value)).toBe(said);
});

it('names the one of a list, from the field the list was sent in', () => {
  expect(problem(z.array(Lamp), [{ x: 1 }, {}], 'lights')).toBe('Lights 2 x must be given');
  expect(problem(z.array(Lamp), undefined, 'lights')).toBe('Lights must be given');
});

it('leaves a sentence of our own as it is', () => {
  expect(problem(z.object({ name: z.string().max(3, 'A name can be 3 characters long') }), { name: 'long' })).toBe('A name can be 3 characters long');
  expect(problem(z.object({ kind: z.string('Too many kinds') }), {})).toBe('Too many kinds');
});

it.each<[string, z.ZodType, unknown, string]>([
  ['a long note', z.object({ notes: z.string().max(5000) }), { notes: 'x'.repeat(5001) }, 'Notes can be at most 5,000 characters'],
  ['a full list', z.object({ tags: z.array(z.string()).max(1) }), { tags: ['a', 'b'] }, 'Tags can hold at most 1 entry'],
  ['a short list', z.object({ tags: z.array(z.string()).min(2) }), { tags: ['a'] }, 'Tags must hold at least 2 entries'],
  ['nothing typed', z.object({ name: z.string().min(1) }), { name: '' }, 'Name cannot be empty'],
  ['a number too low', z.object({ dimRadius: z.number().min(0.5) }), { dimRadius: 0.1 }, 'Dim radius must be at least 0.5'],
  ['a fraction', z.object({ level: z.number().int() }), { level: 1.5 }, 'Level must be a whole number'],
  ['a number at an open end', z.object({ share: z.number().lt(1).gt(0) }), { share: 1 }, 'Share must be less than 1'],
  ['one of several kinds', z.object({ sight: z.union([z.number().max(200), z.null()]) }), { sight: 300 }, 'Sight can be at most 200'],
  ['a field nobody asked for', z.strictObject({ name: z.string() }), { name: 'a', other: 1 }, 'What was sent has something in it that has no place there: other'],
  ['nothing at all', z.object({}), null, 'What was sent must be an object'],
])('says of %s what it can be', (_what, schema, value, said) => {
  expect(problem(schema, value)).toBe(said);
});

it('makes one sentence for each problem of a whole form', () => {
  const Creature = z.object({ name: z.string().min(1, 'Name is required'), traits: z.array(z.object({ description: z.string().max(3) })), saves: z.array(z.number()).max(1, 'Only one save counts') });
  const parsed = Creature.safeParse({ name: '', traits: [{ description: 'long' }], saves: [1, 2] });
  expect(parsed.error && issueMessages(parsed.error)).toBe('Name is required; Traits 1 description can be at most 3 characters; Saves: Only one save counts');
});

it('is how every route, handler and validator says the first problem', () => {
  const src = path.join(__dirname, '..', '..');
  const files = fs.readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts') && !/__tests__|\.test\.ts$/.test(file));
  const alone = files.filter((file) => /issues\[0\]\??\.message \?\?/.test(fs.readFileSync(path.join(src, file), 'utf8')));
  expect(alone).toEqual([]);
});

it('names the first problems of a great many and counts the rest', () => {
  const Saves = z.object({ saves: z.record(z.string(), z.number()) });
  const wrong = Object.fromEntries(Array.from({ length: ISSUES_IN_ONE_MESSAGE + 500 }, (_unused, i) => [`s${i}`, 'high']));
  const parsed = Saves.safeParse({ saves: wrong });
  const said = parsed.error ? issueMessages(parsed.error) : '';
  expect(said.split('; ')).toHaveLength(ISSUES_IN_ONE_MESSAGE + 1);
  expect(said.endsWith('; and 500 more')).toBe(true);
  expect(said.length).toBeLessThan(4_000);
});

it('names every problem where there are no more than it names', () => {
  const Saves = z.object({ saves: z.record(z.string(), z.number()) });
  const wrong = Object.fromEntries(Array.from({ length: ISSUES_IN_ONE_MESSAGE }, (_unused, i) => [`s${i}`, 'high']));
  const parsed = Saves.safeParse({ saves: wrong });
  const said = parsed.error ? issueMessages(parsed.error) : '';
  expect(said.split('; ')).toHaveLength(ISSUES_IN_ONE_MESSAGE);
  expect(said).not.toContain('more');
});

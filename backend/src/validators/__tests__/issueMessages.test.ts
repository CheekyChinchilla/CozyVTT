/**
 * A refused request says which field it is about. A route that answered with
 * the first problem alone said "Invalid input: expected number, received
 * undefined" of a light sent without an `x`.
 */

import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { firstIssueMessage } from '../issueMessages';

const problem = (schema: z.ZodType, value: unknown, root?: string) => {
  const parsed = schema.safeParse(value);
  if (parsed.success) throw new Error('it was taken');
  return firstIssueMessage(parsed.error, 'Invalid', root);
};

const Lamp = z.object({ x: z.number(), colour: z.enum(['red', 'blue']), name: z.string().max(3), url: z.url(), id: z.uuid() }).partial().extend({ x: z.number() });

it.each<[unknown, string]>([
  [{}, 'x: Invalid input: expected number, received undefined'],
  [{ x: 1, colour: 'green' }, 'colour: Invalid option: expected one of "red"|"blue"'],
  [{ x: 1, name: 'long' }, 'name: Too big: expected string to have <=3 characters'],
  [{ x: 1, url: 'no' }, 'url: Invalid URL'],
  [{ x: 1, id: 'no' }, 'id: Invalid UUID'],
])('names the field of %j', (value, said) => {
  expect(problem(Lamp, value)).toBe(said);
});

it('names the one of a list, from the field the list was sent in', () => {
  expect(problem(z.array(Lamp), [{ x: 1 }, {}], 'lights')).toBe('lights.1.x: Invalid input: expected number, received undefined');
  expect(problem(z.array(Lamp), undefined, 'lights')).toBe('lights: Invalid input: expected array, received undefined');
});

it('leaves a sentence of our own as it is', () => {
  expect(problem(z.object({ name: z.string().max(3, 'A name can be 3 characters long') }), { name: 'long' })).toBe('A name can be 3 characters long');
  expect(problem(z.object({ kind: z.string('Too many kinds') }), {})).toBe('Too many kinds');
});

it('is how every route, handler and validator says the first problem', () => {
  const src = path.join(__dirname, '..', '..');
  const files = fs.readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts') && !/__tests__|\.test\.ts$/.test(file));
  const alone = files.filter((file) => /issues\[0\]\??\.message \?\?/.test(fs.readFileSync(path.join(src, file), 'utf8')));
  expect(alone).toEqual([]);
});

/**
 * What an import cuts to the length the app keeps is copied no further than
 * it has to be. A whole copy was made of a list a thousand times too long, to
 * keep its first few.
 */

jest.mock('../../config/database', () => ({ prisma: {} }));

import { z } from 'zod';
import { fitToSchema } from '../campaignImportContent';

/** Any object, noted as it is checked. */
const noting = (seen: unknown[]) => z.custom<object>((value) => seen.push(value) > 0);

it('cuts text and lists that are too long, and leaves what it was given as it was', () => {
  const given = { name: 'Reed Warden', traits: [{ text: 'reeds' }, { text: 'mud' }, { text: 'fog' }] };
  const before = structuredClone(given);
  const schema = z.object({ name: z.string().max(4), traits: z.array(z.object({ text: z.string().max(3) })).max(2) });
  expect(fitToSchema(schema, given)).toEqual({
    ok: true, value: { name: 'Reed', traits: [{ text: 'ree' }, { text: 'mud' }] }, cut: [['name'], ['traits'], ['traits', 0, 'text']],
  });
  expect(given).toEqual(before);
});

it('copies only what holds what is cut', () => {
  const [kept, seen]: [unknown[], unknown[]] = [[], []];
  const given = { name: 'Reed Warden', kept: { reeds: {} }, list: [{ n: 1 }, { n: 2 }, { n: 3 }] };
  expect(fitToSchema(z.object({ name: z.string().max(4), kept: noting(kept), list: z.array(noting(seen)).max(2) }), given).ok).toBe(true);
  // Checked again once cut, and the very objects that were given.
  expect(kept.length).toBeGreaterThan(1);
  for (const value of kept) expect(value).toBe(given.kept);
  expect(seen.slice(-2)).toEqual([{ n: 1 }, { n: 2 }]);
  expect(seen[seen.length - 2]).toBe(given.list[0]);
  expect(seen[seen.length - 1]).toBe(given.list[1]);
});

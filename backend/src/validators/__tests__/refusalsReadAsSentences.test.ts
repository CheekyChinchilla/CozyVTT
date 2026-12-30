/**
 * What the server says of a value it refuses is shown to the person who
 * typed it, so it is a sentence about their field, with the limit it went
 * over. A note over its length was answered "Too big: expected string to
 * have <=5000 characters", the schema library's words for a program. So every
 * schema the server has is given values it refuses, and what is said of each
 * is read.
 */

import { readFileSync } from 'fs';
import { relative } from 'path';
import { z } from 'zod';
import { sourcesIn, SRC } from '../../__tests__/helpers/sources';
import { issueSentence } from '../issueMessages';
import { surfaceUnionChecks } from '../game-systems/unionIssues';

/** The library's own words, and marks that are read by a program. */
const FOR_A_PROGRAM = /Too (?:big|small)|Invalid (?:input|option|string|number|key|value|discriminator|element|UUID|URL|ISO)|\bexpected\b|\breceived\b|Unrecognized|<=|>=|undefined|\bnull\b.*\bnull\b/;

/** Every schema a module gives out, and every schema inside one. */
function schemasIn(schema: unknown, seen: Set<z.ZodType>): void {
  if (!(schema instanceof z.ZodType) || seen.has(schema)) return;
  seen.add(schema);
  for (const value of Object.values(schema.def as unknown as Record<string, unknown>)) {
    if (value instanceof z.ZodType) schemasIn(value, seen);
    else if (value && typeof value === 'object') Object.values(value).forEach((inner) => schemasIn(inner, seen));
  }
}

/** Values one schema or another refuses: of each kind, too large, too small, too long, too many. */
const WRONG: readonly unknown[] = [
  undefined, null, true, 1.5, 0, -1e12, 1e12, '', ' ', 'x', 'x'.repeat(250_000), [], Array.from({ length: 30_000 }, () => 0), {}, { notAKey: 1 },
];

it('says of a refused value what a person can read, whichever schema refused it', async () => {
  const schemas = new Set<z.ZodType>();
  for (const file of sourcesIn(SRC)) {
    if (!readFileSync(file, 'utf8').includes("from 'zod'") || /^(?:routes|websocket|middleware|scripts)\//.test(relative(SRC, file))) continue;
    Object.values((await import(file)) as Record<string, unknown>).forEach((value) => schemasIn(value, schemas));
  }
  const said = new Set<string>();
  for (const schema of schemas) {
    for (const value of WRONG) {
      let parsed: ReturnType<typeof schema.safeParse>;
      try {
        parsed = schema.safeParse(value);
      } catch {
        continue; // A check that reads what its schema has already held to its shape.
      }
      for (const issue of surfaceUnionChecks(parsed.error?.issues ?? []).slice(0, 20)) {
        said.add(issueSentence({ message: issue.message, path: issue.path.filter((part) => part !== 'notAKey') }, 'box').slice(0, 200));
      }
    }
  }
  expect(said.size).not.toBe(0);
  expect([...said].filter((sentence) => FOR_A_PROGRAM.test(sentence))).toEqual([]);
}, 60_000);

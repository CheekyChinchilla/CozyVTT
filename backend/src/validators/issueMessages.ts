import type { z } from 'zod';

type Issue = z.ZodError['issues'][number];

/** An issue's message, starting with the field it is about; `root` is the name of what was parsed, where that is itself a field. */
function named({ path, message }: Issue, root = ''): string {
  const field = [...(root ? [root] : []), ...path.map(String)].join('.');
  return field ? `${field}: ${message}` : message;
}

/** How Zod words a problem that the schema has no words of its own for. */
const WORDS_OF_ZOD = /^(?:Invalid (?:input|option|string|number|key in|value in|discriminator value|UUID|URL|email address|ISO)|Too (?:big|small):|Unrecognized keys?:)/;

/**
 * The first problem of a refused request. A message our schemas word is a
 * sentence by itself and stays as it is. Zod's own, such as "Invalid input:
 * expected number, received undefined", says nothing of where, so it starts
 * with the field.
 */
export function firstIssueMessage(error: z.ZodError, fallback = 'Invalid request', root = ''): string {
  const issue = error.issues[0];
  if (!issue) return fallback;
  return WORDS_OF_ZOD.test(issue.message) ? named(issue, root) : issue.message;
}

/**
 * A refused request's problems as one message, each starting with the field
 * it is about: `statBlock.traits.0.description: Too big: ...`. The creature and
 * token template forms show it as it comes, and a stat block has dozens of
 * fields a bare "Too big" could be about.
 */
export function issueMessages(error: z.ZodError): string {
  return error.issues.map((issue) => named(issue)).join('; ');
}

import type { z } from 'zod';

/**
 * A refused request's problems as one message, each starting with the field
 * it is about: `statBlock.traits.0.description: Too big: ...`. The creature and
 * token template forms show it as it comes, and a stat block has dozens of
 * fields a bare "Too big" could be about. `under` is the path of what was
 * checked, for a value checked on its own.
 */
export function issueMessages(error: z.ZodError, under: readonly PropertyKey[] = []): string {
  return error.issues
    .map((issue) => {
      const path = [...under, ...issue.path];
      return path.length ? `${path.map(String).join('.')}: ${issue.message}` : issue.message;
    })
    .join('; ');
}

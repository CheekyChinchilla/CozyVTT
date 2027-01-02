/**
 * The name a client gives something it sends, so that sending it again, where
 * no answer came, does it once: a chat message, and a token added to a map.
 */

import { z } from 'zod';

export const CLIENT_ID_REFUSAL = 'clientId must be 1 to 64 letters, digits, hyphens or underscores';

export const ClientIdSchema = z
  .string({ error: CLIENT_ID_REFUSAL })
  .regex(/^[A-Za-z0-9_-]{1,64}$/, { error: CLIENT_ID_REFUSAL });

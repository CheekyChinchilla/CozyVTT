import type { CreateTokenRequest } from '@/types';
import { randomId } from '@/utils/uuid';

/** For how long after an add that got no answer the same add is taken to be that one again: longer than the server may still make it. */
const SAME_WISH_MS = 5 * 60_000;

/** The names of the adds that got no answer, by what was added to which map. */
const unanswered = new Map<string, Array<{ clientId: string; at: number }>>();

/** What an add is of: the same token on the same map, wherever on it. It is put somewhere else the second time where the first is made meanwhile, or dropped again. */
function wishOf(mapId: string, { position: _position, autoPlace: _autoPlace, keepClear: _keepClear, ...token }: CreateTokenRequest): string {
  return `${mapId} ${JSON.stringify(token)}`;
}

/**
 * Add a token by `send`, under a name (`clientId`) by which the server adds it
 * once. One that gets no answer may be made all the same, so the next add of
 * that token is sent under the same name, and answered with the token there is.
 * `isUnanswered` is whether a failure says nothing of what became of it.
 */
export async function addedOnce<T>(
  mapId: string, data: CreateTokenRequest, send: (named: CreateTokenRequest) => Promise<T>, isUnanswered: (error: unknown) => boolean
): Promise<T> {
  const wish = wishOf(mapId, data);
  const lost = (unanswered.get(wish) ?? []).filter(({ at }) => Date.now() - at < SAME_WISH_MS);
  const clientId = lost.shift()?.clientId ?? randomId();
  if (lost.length > 0) unanswered.set(wish, lost);
  else unanswered.delete(wish);
  try {
    return await send({ ...data, clientId });
  } catch (error) {
    if (isUnanswered(error)) unanswered.set(wish, [...(unanswered.get(wish) ?? []), { clientId, at: Date.now() }]);
    throw error;
  }
}

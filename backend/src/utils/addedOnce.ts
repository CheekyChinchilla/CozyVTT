/**
 * The id of a token added under a name its sender gave it (`clientId`): the same
 * each time it is sent, so the map says whether it has been added already, after
 * a restart of the server too, and nothing else has to remember it. Another
 * sender's, or one for another map, is another id. An id of the server's making,
 * so nobody chooses that of a token.
 */

import { createHash } from 'crypto';

export function tokenIdFor(userId: string, mapId: string, clientId: string): string {
  const bytes = createHash('sha256').update(JSON.stringify([userId, mapId, clientId])).digest().subarray(0, 16);
  // A version 8 UUID, one made of what its maker chose.
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

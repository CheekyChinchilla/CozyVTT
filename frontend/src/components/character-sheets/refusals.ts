/** What Save said of a sheet, by the box each message is about. */
export type Refusals = Record<string, string>;

/**
 * What Save said that still holds. A box Save asked for is marked until it
 * holds something, and no longer: `now` is what Save would ask for as the
 * sheet stands, and `asks` tells its messages from the others, such as a
 * picture that did not upload, which stay as they are.
 */
export const stillAsked = (said: Refusals, now: Refusals, asks: (key: string) => boolean): Refusals =>
  Object.fromEntries(Object.entries(said).flatMap(([key, message]) => (!asks(key) ? [[key, message]] : key in now ? [[key, now[key]]] : [])));

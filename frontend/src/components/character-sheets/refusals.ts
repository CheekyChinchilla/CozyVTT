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

/** Whether a feature row holds text and no name: Save asks for the name, since a row with none is not stored. */
export const isNamelessText = (row: { name: string; description?: string }): boolean =>
  row.name.trim() === '' && (row.description ?? '').trim() !== '';

/** Whether a message is about the name of an entry in a list: "attacks.2.name". */
export const isEntryName = (key: string): boolean => /\.\d+\.(?:name|class)$/.test(key);

/**
 * What Save will ask of a sheet as it opens: a name for each entry stored
 * without one. The server takes none of these, whatever else is changed, so
 * the editor says it before Save is pressed.
 */
export const askedAsItOpens = (now: Refusals): Refusals => Object.fromEntries(Object.entries(now).filter(([key]) => isEntryName(key)));

/** A box Save may ask about: marked while it does, and found by its key from the list above the sheet (SheetRefusals). */
export const askedBox = (said: Refusals, key: string) => ({ 'aria-invalid': !!said[key], 'data-asked': key });

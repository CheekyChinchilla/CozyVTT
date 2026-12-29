/**
 * What each kind of value takes in the server's memory, in bytes, or a little
 * more: measured, and held to it by bytesHeld.test.ts. What is counted of a
 * value (bytesHeld.ts) and of text before it is read (bytesOnceRead.ts) are
 * both added up from these.
 */
export const heapCosts = {
  /** An object with nothing in it or up to four keys, and each key's place in one of that shape. */
  OBJECT: 56,
  KEY: 8,
  /**
   * What a key takes the first time an object has just these keys in this order,
   * besides its own text: V8 keeps a description of every shape there is.
   */
  KEY_OF_NEW_SHAPE: 160,
  /** The most keys whose places V8 looks up by the object's shape. Past it each object has a table of its own, up to three times too long. */
  KEYS_IN_SHAPE: 100,
  KEY_IN_TABLE: 80,
  /** A key that is a whole number has its place in a list or a table of the object's own. */
  NUMERIC_KEY: 170,
  IS_NUMERIC_KEY: /^(?:0|[1-9]\d{0,9})$/,
  /** A list, and one place in it. */
  LIST: 48,
  SLOT: 8,
  /** A set or a map, and one entry of it. */
  TABLE: 250,
  ENTRY: 60,
  /** A buffer, besides its bytes. */
  BUFFER: 200,
  /** A text with nothing in it, and a character of one. One character past U+00FF makes all of a text two bytes each. */
  TEXT: 24,
  CHARACTER: 2,
  /** A number that is not a small whole one, which goes in its place. */
  NUMBER: 16,
} as const;

/**
 * Characters a person cannot see, or should not be shown as they are, in a
 * few characters of a stranger's text an answer repeats: control and format
 * characters (the marks that turn the direction of text among them), the two
 * separators that break a line unseen, and half of a surrogate pair. The two
 * joiners that some scripts and many emoji need are shown.
 */

// eslint-disable-next-line no-control-regex
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]|[^\P{Cf}\u200c\u200d]|[\ud800-\udfff]/u;

/** `text` with a tab as a space and each character a person cannot see as a question mark. */
export function withUnseenShown(text: string): string {
  let made = '';
  for (const character of text) made += character === '\t' ? ' ' : UNSEEN.test(character) ? '?' : character;
  return made;
}

/** Whether `text` holds a character a person cannot see. */
export function holdsUnseen(text: string): boolean {
  return UNSEEN.test(text);
}

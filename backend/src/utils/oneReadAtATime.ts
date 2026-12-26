/**
 * One read for all who ask for the same thing at once: a page opening a map
 * asks for the picture of every token on it together. Whoever asks while a
 * read runs is given the next one, since what they ask about may have changed
 * after the one running began. No answer is kept once it is given, so how
 * long one takes does not tell that something has changed since the last.
 *
 * `key` names what is asked for, and whom it is answered to where that
 * matters: everyone who asks by one key is given the same answer.
 */
export function oneReadAtATime<T>(): (key: string, read: () => Promise<T>) => Promise<T> {
  /** The read of each key that has not begun, and when the one running ends. */
  const waiting = new Map<string, Promise<T>>();
  const running = new Map<string, Promise<void>>();

  return (key, read) => {
    const next = waiting.get(key);
    if (next) return next;
    const begin = (): Promise<T> => {
      waiting.delete(key);
      const answer = read();
      const ended = answer.then(() => undefined, () => undefined).then(() => {
        if (running.get(key) === ended) running.delete(key);
      });
      running.set(key, ended);
      return answer;
    };
    const asked = (running.get(key) ?? Promise.resolve()).then(begin);
    waiting.set(key, asked);
    return asked;
  };
}

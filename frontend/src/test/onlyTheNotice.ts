/**
 * Whoever is signed out as they send a form is told so once. The notice says
 * what happened and what to do next; the server's refusal beside it, a line
 * of "could not save" or a passing message says it again in other words.
 *
 * So this compares all the words on screen from before the form was sent with
 * those after it, and wants nothing new but one notice.
 */

import { act, screen } from '@testing-library/react';
import { expect } from 'vitest';

/** What a passing message was shown with: the words, then what kind it is. */
interface Toasts {
  mock: { calls: unknown[][] };
}

const NOTICE = 'You\'ve been signed out.';

/** Every piece of text on screen, those of the notice left out. */
export function wordsOnScreen(): string[] {
  const words: string[] = [];
  const all = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let text = all.nextNode(); text; text = all.nextNode()) {
    const said = text.textContent?.trim();
    const notice = text.parentElement?.closest('[role="alert"]');
    if (said && !notice?.textContent?.includes(NOTICE)) words.push(said);
  }
  return words;
}

/**
 * Fails unless one notice is all that has come up since `before` was read, on
 * screen or in passing (`shown`). `state` is what a header there says of the
 * connection, which is no message.
 */
export async function expectOnlyTheNotice(before: string[], shown?: Toasts, state: string[] = []): Promise<void> {
  await screen.findAllByText(NOTICE);
  // The answer has been dealt with by then, and what is said of it drawn.
  await act(async () => { for (let turn = 0; turn < 5; turn += 1) await Promise.resolve(); });
  expect(screen.getAllByText(NOTICE), 'the notice, once').toHaveLength(1);
  const known = [...before, ...state];
  const added = wordsOnScreen().filter((said) => {
    const at = known.indexOf(said);
    if (at !== -1) known.splice(at, 1);
    return at === -1;
  });
  expect(added, 'said on screen beside the notice').toEqual([]);
  expect((shown?.mock.calls ?? []).filter(([, kind]) => kind !== 'success').map(([said]) => said), 'said in passing beside the notice').toEqual([]);
}

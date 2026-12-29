/**
 * Presses everything on a page and in every window it opens, and says what is
 * wrong after each press, for a test to expect nothing.
 */
import { queryClient } from '@/lib/queryClient';
import { openApp, pressEverything, topWindow, type Share } from '@/test/pressing';
import { sharedNames } from '@/test/sharedNames';
import { server } from '@/test/wholeAppServer';
import { isShown } from '@/utils/focusLost';

/** A page, in how many tests its controls are pressed, so that each is short, and which of them are cut in more parts for the size of the window they open. */
export type Page = readonly [path: string, tests: number, parts?: Readonly<Record<number, number>>];
/** When the server refuses: never, each list until its Try again is pressed, each list in the windows opened from a page that was read, or all that is not reading. The last two as a network that is cut refuses. */
export type Refused = 'never' | 'at first' | 'in windows' | 'as it is changed';

/** What says that a list is empty. */
const EMPTY = /\b(?:No [a-z ]+(?:yet|found|match|right now)|Nothing [a-z ]*yet|no [a-z ]+ yet)\b.*/;
/** Said of what the page has already, or of the live connection, whether or not a list could be read. */
const KNOWN = /^(?:No bio yet|No sections yet|No combatants yet|no permissions the key|No characters are in this campaign yet)/i;

/** What a library, the browser or a missing value says. */
const RAW = /Network Error|status code \d|\bERR_|\bundefined\b|\[object |\bNaN\b/;

/** What each element that is on the screen says itself. */
function linesIn(root: ParentNode): string[] {
  return [...root.querySelectorAll('p, h1, h2, h3, h4, td, option, span, div')]
    .filter((element) => [...element.childNodes].some((node) => node instanceof Text && node.data.trim() !== '') && isShown(element))
    .map((element) => (element.textContent ?? '').replace(/\s+/g, ' ').trim());
}

/** The lists said to be empty while none could be read yet. */
function emptyUnread(refused: Refused): string[] {
  const root = refused === 'in windows' ? topWindow() : topWindow() ?? document;
  if (root === null || refused === 'never' || refused === 'as it is changed' || server.mendedUntil !== 0) return [];
  return linesIn(root).map((line) => EMPTY.exec(line)?.[0]).filter((line) => line !== undefined && !KNOWN.test(line)).map((line) => `Empty, and not read: ${line}`);
}

/** What was pressed so far, for a test to see that nothing was left out. */
export const pressedSoFar: string[] = [];

const NEEDED = /auth|setup|config|campaigns\/c-1$|characters\/ch-/;

/** What is wrong once the controls of one share of the page have been pressed. */
export async function wrongAfterEveryPress(path: string, share: Share, refused: Refused): Promise<string[]> {
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
  const refuse = () => { server.fails = (request) => request.startsWith('get') && !NEEDED.test(request); };
  if (refused === 'at first') refuse();
  if (refused === 'as it is changed') server.fails = (request) => !request.startsWith('get') && !NEEDED.test(request);
  server.isCut = refused === 'in windows' || refused === 'as it is changed';
  await openApp(path);
  if (refused === 'in windows') refuse();
  const wrong = new Set<string>();
  const look = () => {
    emptyUnread(refused).forEach((line) => wrong.add(line));
    linesIn(document).filter((line) => RAW.test(line)).forEach((line) => wrong.add(`Not words for a person: ${line.slice(0, 200)}`));
    if (topWindow() === null && document.querySelector('main') !== null && ![...document.querySelectorAll('h1')].some((title) => isShown(title))) wrong.add('A page with no title');
    sharedNames(topWindow() ?? document).forEach((name) => wrong.add(`Two controls of one name: ${name}`));
  };
  look();
  for (const { name, isLost, wordsGone, unseen } of await pressEverything(path, { look, share })) {
    pressedSoFar.push(name);
    wordsGone.forEach((box) => wrong.add(`Words lost from ${box} after: ${name}`));
    unseen.forEach((words) => wrong.add(`Said out of sight after ${name}: ${words}`));
    if (isLost) wrong.add(`The keyboard is on nothing after: ${name}`);
  }
  return [...wrong];
}

/** One test for each share of each page. */
export const sharesOf = (pages: readonly Page[]): [path: string, share: Share][] =>
  pages.flatMap(([path, tests, cut = {}]) => Array.from({ length: tests }, (_, which) => which).flatMap((which) =>
    Array.from({ length: cut[which] ?? 1 }, (_, part): [string, Share] => [path, [which, tests, part, cut[which] ?? 1]])));

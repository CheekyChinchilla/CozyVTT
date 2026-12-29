/**
 * No page shows an error's own message.
 *
 * What a failed request throws is worded by a library ("Request failed with
 * status code 401"), and a failure in the browser by the browser. A page says
 * what the server said (apiErrorMessage), or a sentence of ours (messageFor
 * and SaidError), or what it was doing that failed. So an error's message is
 * read for the log alone, or off a class of our own whose messages are
 * sentences for a person.
 */

import { describe, it, expect } from 'vitest';
import { caughtNames, SOURCES } from '@/test/caughtErrors';

/** Where the readers themselves are written. */
const READERS = '/src/utils/errors.ts';

/** Our own errors, whose messages are written for the person who reads them. */
const SAID = ['SaidError', 'DiceParserError', 'DrawnPictureRefused', 'TableKeptMovingError'];

/** The lines that read an error's message for something else, by file, and why. */
const LET_THROUGH: Record<string, string[]> = {
  // Under "Error details", closed until opened: what a bug report needs.
  'components/common/ErrorBoundary.tsx': ['{this.state.error.message}'],
  // Kept on an error of ours whose message is never shown: the page asks only
  // whether the storage was full (draftsFailedMessage).
  'components/campaign/map/paint/paintDrafts.ts': [
    "const failure = (error: DOMException | null | undefined) => new DraftsUnavailable(error?.message, error?.name === 'QuotaExceededError');",
    'reject(new DraftsUnavailable(err instanceof Error ? err.message : undefined));',
  ],
  // Compared, to tell a refused sign-in from another failure.
  'services/socket.ts': ["return typeof error === 'object' && error !== null && (error as { message?: unknown }).message === 'Unauthorized';"],
};

/** The source with its comments and its console calls blanked, its lines where they were. */
const unlogged = (src: string): string => src
  .replace(/\/\*[\s\S]*?\*\/|console\.\w+\((?:[^;]*?)\)+;|(?<=^|\s)\/\/.*$/gm, (text) => text.replace(/[^\n]/g, ' '));

/**
 * The words of a failure that say what failed and stop there: "Failed to load
 * stats" left a person with nothing to do about it. A second sentence says
 * what to do ("Try again.", "Reload the page to try again.") or what comes next.
 */
function terse(src: string): string[] {
  const said = unlogged(src).replace(/new DiceParserError\([^;]*/g, '');
  return [...said.matchAll(/'((?:[^'\\\n]|\\.)*)'|"([^"\n]*)"|`([^`\n]*)`|>([^<>{}\n]+)</g)]
    .map(([, ...words]) => words.find((word) => word !== undefined)?.trim() ?? '')
    .filter((words) => /^(?:(?:Failed to|Could not|Couldn't|Unable to) \S.*|[A-Z][a-z]+(?: [a-z]+)* failed\.?|Invalid \w+(?: \w+)?\.?)$/.test(words))
    .filter((words) => !/[.!] \S|\s[-:] \w/.test(words));
}

/** The words of that shape that are let be, by file, and why. */
const TERSE_LET_BE: Record<string, string[]> = {
  // Headings, with what to do in the line and the button under them.
  'components/campaign/MapCanvas.tsx': ['Failed to load map image'],
  'pages/AssetLibraryPage.tsx': ['Failed to load assets'],
  'pages/CampaignPage.tsx': ['Failed to Load Campaign'],
  'pages/CharacterTemplatesPage.tsx': ['Failed to load templates'],
  'pages/auth/ResetPasswordPage.tsx': ['Invalid link'],
  // Said of the box it is typed in, which is where it is put right.
  'utils/diceExpression.ts': ['Invalid dice expression'],
};

/** Each line that reads the message of an error, or writes the error out. */
function reads(src: string): string[] {
  // A callback given the words themselves calls them `message`.
  const names = [...[...caughtNames(src)].filter((name) => name !== 'message'), '\\w*[eE]rr', '\\w*[eE]rror'].join('|');
  const said = new RegExp(`\\b(${names}) instanceof (?:${SAID.join('|')}) \\? (?:\`[^\`$]*\\$\\{)?\\1\\.message\\b`, 'g');
  const read = new RegExp([
    `\\b(?:${names})\\??\\.(?:message\\b|toString\\()`,
    `\\((?:${names}) as [^)]*\\)\\??\\.message\\b`,
    `\\bString\\((?:${names})\\)`,
    `\\$\\{(?:${names})\\}`,
    '\\berrorMessage\\(',
  ].join('|'));
  return unlogged(src).split('\n').filter((line) => read.test(line.replace(said, ''))).map((line) => line.trim());
}

describe("an error's own message", () => {
  it('is on no page', () => {
    const shown = Object.entries(SOURCES)
      .filter(([path]) => path !== READERS)
      .flatMap(([path, src]) => {
        const file = path.slice('/src/'.length);
        return reads(src).filter((line) => !(LET_THROUGH[file] ?? []).includes(line)).map((line) => `${file}: ${line}`);
      });
    expect(Object.keys(SOURCES).length).toBeGreaterThan(100);
    expect(shown).toEqual([]);
  });

  it.each([
    'try { a(); } catch (err) { setError(err instanceof Error ? err.message : "x"); }',
    'try { a(); } catch (boom) { setError(boom.message); }',
    'try { a(); } catch (e) { say((e as Error).message); }',
    'load().catch((why) => setError(String(why)));',
    'try { a(); } catch (err) { setError(`Could not load: ${err}`); }',
    'try { a(); } catch (err) { setError(err instanceof SaidError ? "x" : err.message); }',
    'setError(apiErrorMessage(err) || errorMessage(err));',
    '<p>{loadError.message}</p>',
  ])('is found in %s', (src) => {
    expect(reads(src)).toHaveLength(1);
  });

  it.each([
    'try { a(); } catch (err) { console.error("Loading failed:", err.message); }',
    'try { a(); } catch (err) { setError(err instanceof SaidError ? err.message : "x"); }',
    'try { a(); } catch (err) { setError(err instanceof SaidError ? `No: ${err.message}` : "x"); }',
    'try { a(); } catch (err) { setError(apiErrorMessage(err) ?? "Failed to load"); }',
    '// err.message is the browser\'s',
  ])('is let be in %s', (src) => {
    expect(reads(src)).toEqual([]);
  });

  it('is let through only where it still is', () => {
    for (const [file, lines] of Object.entries(LET_THROUGH)) {
      expect(reads(SOURCES[`/src/${file}`]), file).toEqual(expect.arrayContaining(lines));
    }
    const classes = Object.values(SOURCES).join('\n');
    for (const name of SAID) expect(classes).toMatch(new RegExp(`class ${name} extends Error\\b`));
  });
});

describe('the words of a failure', () => {
  it('are read off the answer in one place, which knows a size refused by the proxy in front of the server', () => {
    const byHand = Object.entries(SOURCES).filter(([path, src]) => path !== READERS && /\.response\?\.data\??\.message/.test(unlogged(src))).map(([path]) => path);
    expect(byHand).toEqual([]);
  });

  it('say what to do about it as well as what failed', () => {
    const found = Object.entries(SOURCES).flatMap(([path, src]) => terse(src).map((words) => ({ file: path.slice('/src/'.length), words })));
    expect(found.filter(({ file, words }) => !(TERSE_LET_BE[file] ?? []).includes(words))).toEqual([]);
    for (const [file, words] of Object.entries(TERSE_LET_BE)) {
      expect(found.filter((one) => one.file === file).map((one) => one.words), file).toEqual(expect.arrayContaining(words));
    }
  });

  it.each([
    "showToast(apiErrorMessage(err) ?? 'Failed to load stats', 'error');",
    'setError(`Could not place ${name} on the map.`);',
    '<p>Could not load the notes</p>',
    "setError(refusalMessage(err, 'Import failed.'));",
    "setError('Invalid JSON format');",
  ])('are found to stop short in %s', (src) => {
    expect(terse(src)).toHaveLength(1);
  });

  it.each([
    "showToast('Failed to load stats. Reload the page to try again.', 'error');",
    "console.error('Failed to load stats:', err);",
    "// 'Failed to load stats'",
    "throw new DiceParserError('Invalid expression');",
    "showToast('The map was saved', 'success');",
  ])('are let be in %s', (src) => {
    expect(terse(src)).toEqual([]);
  });
});

/**
 * Words read on the fill their own classes name: 4.5:1 or more, in every
 * theme. The themes derive each text colour against the page and against its
 * own tint (themes.contrast.test.ts); this reads which tints the components
 * draw, so a stronger one, or another colour's, is measured as it is written.
 */

import { describe, it, expect } from 'vitest';
import indexCss from '../index.css?raw';
import { BROWSER_DARK_BOX, PRESET_THEMES } from '@/themes';
import { AA_TEXT, contrastRatioChannels, over } from '@/utils/color';
import { DARK_TOOL_PANELS, classLists, colourNamed, contrastOn, fillOver, wordsOnFills } from '@/test/classColours';

const sources = import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/__tests__/**', '!/src/test/**'], { query: '?raw', import: 'default', eager: true });

/** Each box in `source` that shows a hint while empty, as its tag is written. */
const boxesWithAHint = (source: string): string[] => (source.match(/<(?:input|textarea|Input|Textarea|NumberField|ListField)\b[\s\S]*?\/>/g) ?? []).filter((box) => /\splaceholder=/.test(box));

// An empty box says what it is for, or how, in its placeholder.
describe('the hint an empty box shows', () => {
  const hint = /textarea::placeholder \{\s*color: var\(--color-([\w-]+)\);/.exec(indexCss)?.[1] ?? '';

  // The page and the paper, a box's own part-clear fills over them, an inset
  // panel or a row under the pointer behind a clear box, and the fill that a
  // box with none gets from the browser.
  it.each(PRESET_THEMES.map((theme) => [theme.name, theme] as const))('reads in every box in %s', (_name, { colors, category }) => {
    const pages = [colors.bgBase, colors.bgSurface, colors.paper];
    const boxes = [...pages, ...['paper/80', 'parchment/60', 'ink/5'].flatMap((fill) => pages.map((page) => fillOver(fill, page, colors))), category === 'dark' ? BROWSER_DARK_BOX : '255 255 255'];
    for (const box of boxes) expect(contrastRatioChannels(colourNamed(hint, colors), box), box).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('is named by a box in the dark tool panels, whose fill is not the theme\'s', () => {
    const boxes = DARK_TOOL_PANELS.flatMap((file) => boxesWithAHint(sources[file]));
    expect(boxes.length).toBeGreaterThan(0);
    expect(boxes.filter((box) => !/\splaceholder-stone-/.test(box))).toEqual([]);
  });

  // Typed words in the hint's own colour could not be told from it.
  it('is softer than what is typed in the box', () => {
    const soft = Object.entries(sources).flatMap(([file, source]) =>
      boxesWithAHint(source).filter((box) => /[\s"`]text-(?:warm-gray|stone-gray|ink-secondary|ink-muted)\b/.test(box)).map(() => file.replace('/src/', ''))
    );
    expect(soft).toEqual([]);
  });
});

describe('the pairs of words and fill', () => {
  it('are read from a class list as it stands, under the pointer and in an empty box', () => {
    expect(wordsOnFills('px-1 bg-warm-gray/20 text-warm-gray hover:bg-warm-gray/30')).toEqual([
      { words: 'warm-gray', fill: 'warm-gray/20' },
      { words: 'warm-gray', fill: 'warm-gray/30' },
    ]);
    expect(wordsOnFills('text-xs text-stone-300 hover:text-white')).toEqual([{ words: 'stone-300', fill: null }, { words: 'white', fill: null }]);
    expect(wordsOnFills('bg-stone-800 text-stone-300 placeholder-stone-400')).toEqual([
      { words: 'stone-300', fill: 'stone-800' },
      { words: 'stone-400', fill: 'stone-800' },
    ]);
    expect(wordsOnFills('bg-linear-to-r text-sm bg-ink/10')).toEqual([]);
  });

  it('are read from every string, and from a template between its choices', () => {
    expect(classLists('cn("a b", on ? \'c\' : "d"); // e\n/* \'f\' */')).toEqual(['a b', 'c', 'd']);
    expect(classLists('`e ${on ? \'f\' : \'g h\'} i`')).toEqual(['f', 'g h', 'e   i']);
  });

  it('are measured with the fill over what is behind it', () => {
    const theme = PRESET_THEMES[0].colors;
    expect(contrastOn({ words: 'white', fill: null }, '0 0 0', theme)).toBeCloseTo(21, 5);
    expect(contrastOn({ words: 'black', fill: 'white/50' }, '0 0 0', theme)).toBeCloseTo(contrastRatioChannels('0 0 0', over('255 255 255', '0 0 0', 0.5)), 5);
  });
});

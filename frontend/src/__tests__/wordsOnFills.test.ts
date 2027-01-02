/**
 * Words read on the fill their own classes name: 4.5:1 or more, in every
 * theme. The themes derive each text colour against the page and against its
 * own tint (themes.contrast.test.ts); this reads which tints the components
 * draw, so a stronger one, or another colour's, is measured as it is written.
 * Words on the fill of an element around them are in nestedColours.test.ts.
 */

import { describe, it, expect } from 'vitest';
import indexCss from '../index.css?raw';
import { PRESET_THEMES, pageEnd, type ThemeColors } from '@/themes';
import { AA_TEXT, contrastRatioChannels, over } from '@/utils/color';
import { DARK_TOOL_PANELS, classLists, colourNamed, contrastOn, fillOver, wordsOnFills, type WordsOnFill } from '@/test/classColours';
import { contrastOfDrawn, drawnFields } from '@/test/nestedColours';

const sources = import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/__tests__/**', '!/src/test/**'], { query: '?raw', import: 'default', eager: true });

type Place = WordsOnFill & { file: string };

/** Each pair of words and fill once for each file that has it. */
const placesIn = (files: string[]): Place[] => {
  const found = new Map<string, Place>();
  for (const file of files) {
    for (const pair of classLists(sources[file]).flatMap(wordsOnFills)) found.set(`${file} ${pair.words} ${pair.fill}`, { file, ...pair });
  }
  return [...found.values()];
};

/** The places whose words fall short on any of `grounds`, with the lowest contrast of each. */
const tooFaint = (places: Place[], grounds: string[], theme: ThemeColors): string[] =>
  places.flatMap((place) => {
    const lowest = Math.min(...grounds.map((ground) => contrastOn(place, ground, theme)));
    return lowest < AA_TEXT ? [`${place.file.replace('/src/', '')} text ${place.words} on ${place.fill ?? 'the panel'}: ${lowest.toFixed(2)}`] : [];
  });

const themes = PRESET_THEMES.map((theme) => [theme.name, theme.colors] as const);

describe('words on a fill of their own', () => {
  // The buttons, badges and alerts are classes of the app's own, in index.css.
  const utilities = [...indexCss.matchAll(/@utility ([\w-]+) \{(?:(?!\n\})[\s\S])*?@apply ([^;]+);/g)].flatMap(([, name, classes]) => wordsOnFills(classes).map((pair) => ({ file: name, ...pair })));
  const places = [...placesIn(Object.keys(sources).filter((file) => !DARK_TOOL_PANELS.includes(file))), ...utilities].filter((place) => place.fill !== null);

  it('are found across the app', () => {
    expect(places.length).toBeGreaterThan(200);
    expect(utilities.map((place) => place.file)).toEqual(expect.arrayContaining(['btn-primary', 'btn-danger', 'badge-neutral', 'alert-warning']));
  });

  it.each(themes)('read in %s, on the page to its end and on the paper', (_name, theme) => {
    expect(tooFaint(places, [theme.bgBase, theme.bgSurface, theme.paper, pageEnd(theme)], theme)).toEqual([]);
  });
});

// The tool panels are part-clear, so a white map lightens them and a black
// one darkens them. In the Lights panel the settings are in an inset too.
describe('words in the dark tool panels over the map', () => {
  const PANEL = 'stone-800/90';
  const INSET = 'stone-700/40';
  const LIGHTS = '/src/components/campaign/GmLightControls.tsx';
  const places = placesIn(DARK_TOOL_PANELS);

  it('stand on the fills measured here', () => {
    for (const file of DARK_TOOL_PANELS.filter((path) => !path.endsWith('GmToolPanelContainer.tsx'))) {
      expect(sources[file], file).toContain(`bg-${PANEL}`);
    }
    expect(DARK_TOOL_PANELS.filter((file) => sources[file].includes(`bg-${INSET}`))).toEqual([LIGHTS]);
    expect(places.length).toBeGreaterThan(40);
  });

  it.each(themes)('read over a white map and a black one in %s', (_name, theme) => {
    const panels = ['white', 'black'].map((map) => fillOver(PANEL, colourNamed(map, theme), theme));
    const insets = panels.map((panel) => fillOver(INSET, panel, theme));
    expect(tooFaint(places, panels, theme)).toEqual([]);
    expect(tooFaint(places.filter((place) => place.file === LIGHTS), insets, theme)).toEqual([]);
  });
});

// A panel in the theme's colours over the map, such as the toolbar, a menu or
// a token's details. At nine tenths it let enough of a black or a white map
// through to take the muted text to 4.35:1.
it('a panel over the map is solid, or it is one of the dark ones measured above', () => {
  const seeThrough = Object.entries(sources).flatMap(([file, source]) => (source.match(/\bbg-(?:parchment|surface|paper|paper-white|canvas|soft-cream)\/9\d\b/g) ?? []).map((fill) => `${file.replace('/src/', '')} ${fill}`));
  expect(seeThrough).toEqual([]);
});

/** Each box in `source` that shows a hint while empty, as its tag is written. */
const boxesWithAHint = (source: string): string[] => (source.match(/<(?:input|textarea|Input|Textarea|NumberField|ListField)\b[\s\S]*?\/>/g) ?? []).filter((box) => /\splaceholder=/.test(box));

// An empty box says what it is for, or how, in its placeholder.
describe('the hint an empty box shows', () => {
  /** The boxes whose colour falls below 4.5:1 in them, on the page or the paper. */
  const faintIn = (measured: { place: string; colour: string; fills: string[] }[], theme: ThemeColors): string[] => [...new Set(measured.flatMap(({ place, colour, fills }) => {
    const grounds = isOnPaper(place) ? [theme.paper] : [theme.bgBase, theme.bgSurface, theme.paper, pageEnd(theme)];
    const lowest = Math.min(...grounds.map((ground) => contrastOfDrawn({ colour, fills }, ground, theme)));
    return lowest < AA_TEXT ? [`${place} ${colour} on ${fills.join(' on ')}: ${lowest.toFixed(2)}`] : [];
  }))];
  const rule = /input::placeholder,\s*textarea::placeholder \{([^}]*)\}/.exec(indexCss)?.[1] ?? '';
  const hint = /color: var\(--color-([\w-]+)\);/.exec(rule)?.[1] ?? '';
  const shared = Object.values(import.meta.glob<string>(['/src/**/editorBoxes.ts', '/src/**/scoreBox.ts'], { query: '?raw', import: 'default', eager: true })).join('\n');
  const boxes = Object.entries(sources).filter(([file]) => !DARK_TOOL_PANELS.includes(file)).flatMap(([file, source]) =>
    drawnFields(source, shared).flatMap(({ line, beside, ...box }) => (beside ? [{ ...box, place: `${file.replace('/src/', '')}:${line}`, fills: beside.inside }] : [])));
  // The flexible sheet's editor is one sheet of paper, and its boxes are clear.
  const isOnPaper = (place: string) => place.startsWith('components/character-sheets/flexible/');

  // Every box, on the page and the paper: its own part-clear fill over them,
  // an inset panel behind a clear box, and the fill that a box with none gets
  // from the browser.
  it.each(PRESET_THEMES.map((theme) => [theme.name, theme] as const))('reads in every box in %s', (_name, { colors }) => {
    const empty = boxes.filter(({ hasHint }) => hasHint);
    expect(new Set(empty.map(({ place }) => place)).size).toBeGreaterThan(150);
    expect(faintIn(empty.map((box) => ({ ...box, colour: hint })), colors)).toEqual([]);
  });

  // A dropdown with no fill of its own had the browser's, a middle grey in a
  // dark theme: 3.8:1 under the words picked in it.
  it.each(PRESET_THEMES.map((theme) => [theme.name, theme] as const))('leaves what is typed or picked there to read in %s', (_name, { colors }) => {
    expect(new Set(boxes.filter(({ isDropdown }) => isDropdown).map(({ place }) => place)).size).toBeGreaterThan(40);
    expect(faintIn(boxes, colors)).toEqual([]);
    expect(indexCss).toMatch(/\n {2}select \{\s*background-color: field;/);
  });

  // Nearly as dark as the words typed, and as heavy as them in the large box
  // for a name, it made an empty form look filled in.
  it.each(PRESET_THEMES.map((theme) => [theme.name, theme] as const))('is told from what is typed there in %s', (_name, { colors }) => {
    const [value, softer] = ['ink', hint].map((name) => contrastRatioChannels(colourNamed(name, colors), colors.paper));
    expect(value / softer).toBeGreaterThanOrEqual(1.7);
    expect(softer).toBeLessThan(6.1);
    expect(rule).toMatch(/font-style: italic;/);
    expect(rule).toMatch(/font-weight: 400;/);
  });

  it('has the one colour, but on the dark tool panels and on a sheet\'s header', () => {
    const named = Object.entries(sources).filter(([file]) => !DARK_TOOL_PANELS.includes(file)).flatMap(([file, source]) =>
      (source.match(/\bplaceholder(?::text)?-[a-z][\w/-]*/g) ?? []).map((one) => `${file.replace('/src/', '')} ${one}`));
    expect(named.filter((one) => !one.startsWith('utils/themeColor.ts placeholder-current/'))).toEqual([]);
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

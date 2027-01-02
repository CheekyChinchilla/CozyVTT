/**
 * Words and icons read on what is under them, when that is not in their own
 * class list: a mark in a tinted roll, a letter in a picked tile, an icon in a
 * button whose fill changes under the pointer. wordsOnFills.test.ts reads one
 * list at a time, so it holds only words that name their own fill; this goes
 * down the elements of every component (test/nestedColours.ts).
 */

import { describe, it, expect } from 'vitest';
import indexCss from '../index.css?raw';
import { PRESET_THEMES, pageEnd, themeVariables } from '@/themes';
import { AA_TEXT, contrastRatioChannels } from '@/utils/color';
import { DARK_TOOL_PANELS } from '@/test/classColours';
import { LEAST, contrastOfDrawn, drawnColours, type DrawnColour } from '@/test/nestedColours';

const sources = import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/__tests__/**', '!/src/test/**'], { query: '?raw', import: 'default', eager: true });

/** The look of the buttons that offer a choice, which several files wear. */
const choice = Object.values(import.meta.glob<string>('/src/components/common/choice.ts', { query: '?raw', import: 'default', eager: true })).join('\n');

// The dark panels over the map are measured on a map in wordsOnFills.test.ts.
const places = Object.entries(sources).filter(([file]) => !DARK_TOOL_PANELS.includes(file))
  .flatMap(([file, source]) => drawnColours(source, choice).map((drawn) => ({ file: file.replace('/src/', ''), drawn })));

const under = (fills: string[]) => (fills.length > 0 ? fills.join(' on ') : 'the page');

describe('words and icons on the fills around them', () => {
  it('are found across the app', () => {
    expect(places.filter(({ drawn }) => drawn.what === 'words').length).toBeGreaterThan(2000);
    expect(places.filter(({ drawn }) => drawn.what === 'icon').length).toBeGreaterThan(500);
    expect(places.filter(({ drawn }) => drawn.fills.length > 1).length).toBeGreaterThan(300);
  });

  it.each(PRESET_THEMES.map(({ name, colors }) => [name, colors] as const))('read in %s, on the page to its end and on the paper', (_name, theme) => {
    const grounds = [theme.bgBase, theme.bgSurface, theme.paper, pageEnd(theme)];
    const faint = places.flatMap(({ file, drawn }) => {
      const lowest = Math.min(...grounds.map((ground) => contrastOfDrawn(drawn, ground, theme)));
      return lowest < LEAST[drawn.what] ? [`${file}:${drawn.line} ${drawn.what} ${drawn.colour} on ${under(drawn.fills)}: ${lowest.toFixed(2)}`] : [];
    });
    expect(faint).toEqual([]);
  });
});

// What takes a label's contrast away without a class that names a colour.
describe('nothing fades a label out of sight of the measuring', () => {
  it('fills a button of another shade under the pointer, with no filter over the label too', () => {
    const filtered = [...Object.entries(sources), ['index.css', indexCss] as const].filter(([, source]) => /\bbrightness-\d/.test(source)).map(([file]) => file);
    expect(filtered).toEqual([]);
  });

  it('writes words in a whole colour where a style gives it', () => {
    const partClear = Object.entries(sources).flatMap(([file, source]) => (source.match(/\bcolor: *[`'"](?:rgb|hsl)a?\([^`'"]*(?:, *0?\.\d+|\/ *(?:0?\.\d+|\d+%)) *\)/g) ?? []).map((style) => `${file}: ${style}`));
    expect(partClear).toEqual([]);
  });

  // Each tile in the theme picker is painted in its own theme's page.
  it.each(PRESET_THEMES.map(({ name, colors }) => [name, colors] as const))('the picker\'s words about %s read on its page', (_name, theme) => {
    expect(sources['/src/components/appearance/ThemePicker.tsx']).toMatch(/const own = themeVariables\(theme\.colors\);[\s\S]*color: `rgb\(\$\{own\['--rgb-ink-secondary'\]\}\)`/);
    expect(contrastRatioChannels(themeVariables(theme)['--rgb-ink-secondary'], theme.bgBase)).toBeGreaterThanOrEqual(AA_TEXT);
  });
});

describe('what an element draws', () => {
  it('is read with the classes the shared button gives each variant', () => {
    const button = sources['/src/components/ui/Button.tsx'];
    for (const variant of ['primary', 'secondary', 'danger']) {
      expect(button).toContain(`${variant}: 'btn-${variant}'`);
      expect(drawnColours(`<Button variant="${variant}">Go</Button>`)).toEqual(drawnColours(`<button className="btn-${variant}">Go</button>`));
    }
    const ghost = /ghost:\s*((?:'[^']*'[\s+]*)+)/.exec(button)?.[1].match(/(?<=[' ])(?:hover:)?(?:bg|text)-(?!transparent)[a-z-]+(?=[' ])/g);
    expect(ghost).toEqual(['text-ink', 'hover:bg-surface']);
    expect(drawnColours('<Button variant="ghost">Go</Button>')).toEqual(drawnColours('<button className="text-ink hover:bg-surface">Go</button>'));
  });

  const drawn = (jsx: string): Omit<DrawnColour, 'line'>[] => drawnColours(jsx).map(({ what, colour, fills }) => ({ what, colour, fills }));

  it('stands on every part-clear fill around it, down to the first solid one', () => {
    expect(drawn('<div className="bg-paper"><div className="bg-info/10"><b className="text-ink bg-ink/5">Secret</b></div></div>'))
      .toEqual([{ what: 'words', colour: 'ink', fills: ['paper', 'info/10', 'ink/5'] }]);
    expect(drawn('<div className="bg-info/10 text-ink"><p className="bg-paper">Roll</p></div>')).toEqual([{ what: 'words', colour: 'ink', fills: ['paper'] }]);
  });

  it('takes its colour from the nearest element that has one', () => {
    expect(drawn('<p className="text-ink">A\n<b>word</b></p>').map(({ colour }) => colour)).toEqual(['ink', 'ink']);
    expect(drawn('<button className="text-ink"><Ruler className="w-4 h-4 text-brand-ink" /></button>')).toEqual([{ what: 'icon', colour: 'brand-ink', fills: [] }]);
  });

  it('is read with and without the pointer on the element around it', () => {
    expect(drawn('<button className="bg-brand/10 text-brand-ink hover:bg-brand hover:text-brand-text"><Ruler className="w-4 h-4" /></button>')).toEqual([
      { what: 'icon', colour: 'brand-ink', fills: ['brand/10'] },
      { what: 'icon', colour: 'brand-text', fills: ['brand'] },
    ]);
  });

  it('is read each way a condition goes, the same way for all that ask it', () => {
    expect(drawn('<div className={on ? "bg-brand" : "bg-paper"}><b className={on ? "text-brand-text" : "text-ink"}>x</b></div>')).toEqual([
      { what: 'words', colour: 'brand-text', fills: ['brand'] },
      { what: 'words', colour: 'ink', fills: ['paper'] },
    ]);
  });

  it('is read through a function and a table of the same file', () => {
    expect(drawn('const tint = () => { if (crit) return "bg-success/10"; return "bg-paper"; }; const A = () => <div className={tint()}><b className="text-ink">x</b></div>;').map(({ fills }) => fills))
      .toEqual([['success/10'], ['paper']]);
    expect(drawn('const LOOK = { gm: { tint: "bg-brand/10 text-brand-ink" } }; const A = () => <b className={LOOK[role].tint}>x</b>;'))
      .toEqual([{ what: 'words', colour: 'brand-ink', fills: ['brand/10'] }]);
  });
});

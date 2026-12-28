import { describe, it, expect } from 'vitest';
import { headerGradient, headerInk, shouldUseWhiteText, toStoredHexColor } from '../themeColor';
import { AA_LARGE, AA_TEXT, contrastRatio, contrastRatioChannels, over, parseRgb } from '../color';
import { THEME_COLOR_PATTERN } from '../styleAllowlists';
import { COLOR_PRESETS as FIFTH_EDITION } from '@/components/character-sheets/fifth-edition/colorPresets';
import { COLOR_PRESETS as FANTASY_D20 } from '@/components/character-sheets/fantasy-d20/colorPresets';
import { COLOR_PRESETS as HORROR_D100 } from '@/components/character-sheets/horror-d100/colorPresets';
import { colourNamed } from '@/test/classColours';
import { PRESET_THEMES, themeVariables } from '@/themes';
import indexCss from '../../index.css?raw';

describe('shouldUseWhiteText', () => {
  it('puts white text on a dark header and dark text on a light one', () => {
    expect(shouldUseWhiteText('#000000')).toBe(true);
    expect(shouldUseWhiteText('#ffffff')).toBe(false);
    expect(shouldUseWhiteText('#b91c1c')).toBe(true);
    // Amber Gold sits just above the line, so its header text is dark.
    expect(shouldUseWhiteText('#d97706')).toBe(false);
  });

  it('reads the colour with or without its #', () => {
    expect(shouldUseWhiteText('1d4ed8')).toBe(shouldUseWhiteText('#1d4ed8'));
  });
});

// A button or chip on a sheet header is the header with a translucent white or
// black laid over it, and its label is the header's text colour. Lightening
// behind white text took the Horror d100 Dark Forest header's Edit and
// Cancel to 4.47:1 where its gradient is lightest (green-800, #166534).
describe('headerInk fills', () => {
  const rgb = (hex: string): [number, number, number] =>
    [0, 2, 4].map((at) => parseInt(hex.replace('#', '').slice(at, at + 2), 16)) as [number, number, number];
  const fills = (classes: string) =>
    [...classes.matchAll(/bg-(white|black)\/(\d+)/g)].map(([, tone, percent]) => ({ tone: tone === 'white' ? 255 : 0, alpha: Number(percent) / 100 }));
  const under = (header: [number, number, number], fill: { tone: number; alpha: number }) =>
    header.map((c) => c * (1 - fill.alpha) + fill.tone * fill.alpha) as [number, number, number];
  const labelOf = (hex: string) => (headerInk(hex).text === 'text-white' ? [255, 255, 255] : [0, 0, 0]) as [number, number, number];

  const greys = Array.from({ length: 52 }, (_, i) => `#${(i * 5).toString(16).padStart(2, '0').repeat(3)}`);
  const headers = [...FIFTH_EDITION, ...FANTASY_D20, ...HORROR_D100].map((preset) => preset.hex).concat(greys, ['#166534', '#ffeecc', '#d97706', '#7c3aed']);

  it('never take the label below what it reads on the bare header', () => {
    for (const hex of headers) {
      const ink = headerInk(hex);
      const label = labelOf(hex);
      const bare = contrastRatio(label, rgb(hex));
      for (const fill of [ink.button, ink.chip, ink.chipFaint].flatMap(fills)) {
        expect(contrastRatio(label, under(rgb(hex), fill)), `${hex} under ${fill.tone ? 'white' : 'black'}/${fill.alpha}`).toBeGreaterThanOrEqual(bare);
      }
    }
  });

  it('keep the Dark Forest Edit and Cancel labels readable at the light end of its gradient', () => {
    const forest = HORROR_D100.find((preset) => preset.name === 'Dark Forest')!;
    const ink = headerInk(forest.hex);
    for (const fill of fills(ink.button)) {
      expect(contrastRatio(labelOf(forest.hex), under(rgb('#166534'), fill))).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });

  // The browser's own ring was pale blue, 1.3:1 on a header of a middling colour.
  it('come with a ring round what has the keyboard in the colour of the text', () => {
    for (const hex of headers) {
      expect(headerInk(hex).ring, hex).toBe(headerInk(hex).text === 'text-white' ? 'focus-on-dark' : 'focus-on-light');
    }
    expect(indexCss).toMatch(/@utility focus-on-dark \{[^}]*--focus-ring: rgb\(255 255 255\);/);
    expect(indexCss).toMatch(/@utility focus-on-light \{[^}]*--focus-ring: rgb\(0 0 0\);/);
  });

  // On the bare header even nine tenths of white falls to 4.39:1 on Forest Green.
  it('come with no colour for words but the whole one', () => {
    for (const hex of headers) {
      // A refused box is of the theme's paper, so its words are the theme's.
      const { boxRefused, ...onTheHeader } = headerInk(hex);
      const colours = (classes: string) => classes.match(/(?<![\w:-])text-\S+/g);
      expect(colours(Object.values(onTheHeader).join(' ')), hex).toEqual([onTheHeader.text]);
      expect(colours(boxRefused), hex).toEqual(['text-ink']);
    }
  });

  const steps = [0, 51, 102, 153, 204, 255].map((value) => value.toString(16).padStart(2, '0'));
  const any = headers.concat(steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => `#${r}${g}${b}`))));
  /** `part` percent of the header's text colour over `ground`. */
  const inPart = (label: [number, number, number], ground: [number, number, number], part: number) =>
    label.map((c, i) => (c * part + ground[i] * (100 - part)) / 100) as [number, number, number];

  // An empty box says what it is for in its placeholder alone. At four fifths
  // of the text's colour it looked typed: 12.5:1 on a cream header.
  // On a header of a middling colour the text itself is little over 4.5:1: the
  // two were 1.15 times apart on a grey one, so a box there has a stronger fill.
  it('keep a box readable on any header, and the name it shows while empty softer than one typed there', () => {
    for (const hex of any) {
      const { box } = headerInk(hex);
      const label = labelOf(hex);
      const [fill, ...others] = fills(box);
      expect(others).toEqual([]);
      const ground = under(rgb(hex), fill);
      expect(contrastRatio(label, ground), hex).toBeGreaterThanOrEqual(AA_TEXT);
      const name = inPart(label, ground, Number(/placeholder-current\/(\d+)/.exec(box)?.[1]));
      expect(contrastRatio(name, ground), `${hex} placeholder`).toBeGreaterThanOrEqual(AA_TEXT);
      expect(contrastRatio(name, ground), `${hex} placeholder`).toBeLessThan(6.6);
      expect(contrastRatio(label, ground) / contrastRatio(name, ground), `${hex} placeholder`).toBeGreaterThanOrEqual(1.49);
    }
  });

  // White at a fifth drew no edge on a pale header, and 1.1:1 on a red one.
  it('give a box an edge that shows on any header, and a ring that does while it is focused', () => {
    for (const hex of any) {
      const { box, boxEdge } = headerInk(hex);
      const header = rgb(hex);
      const edge = inPart(labelOf(hex), under(header, fills(box)[0]), Number(/^border-current\/(\d+)$/.exec(boxEdge)?.[1]));
      expect(contrastRatio(edge, header), `${hex} edge`).toBeGreaterThanOrEqual(AA_LARGE);
      const ring = inPart(labelOf(hex), header, Number(/focus:ring-current\/(\d+)/.exec(box)?.[1]));
      expect(contrastRatio(ring, header), `${hex} ring`).toBeGreaterThanOrEqual(AA_LARGE);
    }
  });

  // At four fifths of black, seven boxes in a row were the heaviest thing on
  // a white or cream header, and a box that was refused looked no different
  // from the one with the focus.
  it.each(['#ffffff', '#ffeecc', '#f5f5f5'])('draw a lighter edge on the pale header %s', (hex) => {
    expect(headerInk(hex).boxEdge).toBe('border-current/50');
  });

  it.each(PRESET_THEMES.map((theme) => [theme.name, theme] as const))('show a refused box in the colour of an error on any header, in %s', (_name, theme) => {
    const variables = themeVariables(theme.colors);
    const [paper, ink, danger] = ['paper', 'ink', 'danger-ink'].map((name) => variables[`--rgb-${name}`]);
    expect(contrastRatioChannels(danger, paper), 'its edge').toBeGreaterThanOrEqual(AA_LARGE);
    expect(contrastRatioChannels(ink, paper), 'its words').toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrastRatioChannels(variables['--rgb-hint'], paper), 'the name it shows while empty').toBeGreaterThanOrEqual(AA_TEXT);
    for (const hex of any) {
      const { box, boxEdge, boxRefused } = headerInk(hex);
      const refused = boxRefused.split(' ');
      expect(refused).toEqual(expect.arrayContaining(['bg-paper', 'text-ink', 'border-2', 'border-danger-ink']));
      expect(refused).not.toContain(boxEdge);
      expect(boxRefused).not.toContain('placeholder');
      expect(refused.filter((name) => /^(?:bg|focus:border|focus:ring-current)/.test(name) && box.split(' ').includes(name))).toEqual([]);
      // `ring-current` would be the theme's ink here, which a dark header hides.
      const ring = /focus:ring-(white|black)\/(\d+)/.exec(boxRefused);
      expect(ring?.[1] === 'white' ? 'text-white' : 'text-black', hex).toBe(headerInk(hex).text);
      expect(contrastRatio(inPart(labelOf(hex), rgb(hex), Number(ring?.[2])), rgb(hex)), `${hex} ring`).toBeGreaterThanOrEqual(AA_LARGE);
    }
  });
});

// A header is a gradient, and its text is chosen by the colour at its left end.
// Black on Amber Gold fell from 6.6:1 there to 3:1 at the right end.
describe('the text on a header', () => {
  const labelChannels = (hex: string) => (headerInk(hex).text === 'text-white' ? '255 255 255' : '0 0 0');

  it.each([
    ...FIFTH_EDITION.map((preset) => ['5E', preset.name, preset] as const),
    ...FANTASY_D20.map((preset) => ['Fantasy d20', preset.name, preset] as const),
    ...HORROR_D100.map((preset) => ['Horror d100', preset.name, preset] as const),
  ])('reads all along the %s colour %s', (_system, _name, preset) => {
    const stops = [preset.from, 'via' in preset ? preset.via : null, preset.to].flatMap((stop) => (stop ? [stop.replace(/^(?:from|via|to)-/, '')] : []));
    for (const stop of stops) {
      const [label, header] = [labelChannels(preset.hex), colourNamed(stop, PRESET_THEMES[0].colors)];
      const ratio = contrastRatioChannels(label, header);
      expect(ratio, `${preset.name} at ${stop}: ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(AA_TEXT);
      // An empty box's name too, on the box's own fill.
      const { box } = headerInk(preset.hex);
      const [, tone, part] = /bg-(white|black)\/(\d+)/.exec(box) ?? [];
      const inBox = over(tone === 'white' ? '255 255 255' : '0 0 0', header, Number(part) / 100);
      const name = over(label, inBox, Number(/placeholder-current\/(\d+)/.exec(box)?.[1]) / 100);
      expect(contrastRatioChannels(name, inBox), `the name in an empty box on ${preset.name} at ${stop}`).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });

  it.each([...FIFTH_EDITION, ...FANTASY_D20, ...HORROR_D100])('is chosen by the colour $name starts with', (preset) => {
    const [r, g, b] = parseRgb(colourNamed(preset.from.replace('from-', ''), PRESET_THEMES[0].colors));
    expect(`#${[r, g, b].map((part) => part.toString(16).padStart(2, '0')).join('')}`).toBe(preset.hex.toLowerCase());
  });

  // It ended in the same colour seen through at 87%, which the paper behind
  // made lighter or darker by the theme: white on an olive header fell to
  // 3.6:1 there.
  it('reads all along a colour of the player\'s own', () => {
    const steps = Array.from({ length: 16 }, (_, i) => (i * 17).toString(16).padStart(2, '0'));
    for (const hex of steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => `#${r}${g}${b}`)))) {
      const end = /^linear-gradient\(to right, #[0-9a-f]{6}, rgb\((\d+), (\d+), (\d+)\)\)$/.exec(headerGradient(hex));
      expect(end, hex).not.toBeNull();
      expect(contrastRatioChannels(labelChannels(hex), end?.slice(1).join(' ') ?? ''), hex).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });
});

describe('toStoredHexColor', () => {
  it('keeps #rrggbb, expands #rgb and refuses anything else', () => {
    expect(toStoredHexColor(' #B91C1C ')).toBe('#B91C1C');
    expect(toStoredHexColor('#fa0')).toBe('#ffaa00');
    expect(toStoredHexColor('#')).toBeNull();
    expect(toStoredHexColor('#12345')).toBeNull();
  });
});

describe.each([
  ['5E', FIFTH_EDITION],
  ['Fantasy d20', FANTASY_D20],
  ['Horror d100', HORROR_D100],
] as const)('the %s header colours', (_system, presets) => {
  it('each have a name the server will store', () => {
    for (const preset of presets) expect(preset.name).toMatch(THEME_COLOR_PATTERN);
  });

  it('have names no two share, since the name is what a sheet saves', () => {
    const names = presets.map((preset) => preset.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('each carry a #rrggbb colour', () => {
    for (const preset of presets) expect(toStoredHexColor(preset.hex)).toBe(preset.hex);
  });
});

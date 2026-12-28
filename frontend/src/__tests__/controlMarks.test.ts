/**
 * The marks that show where a control is and what it is set to: the ring round
 * what has the keyboard, the browser's ticks and sliders, and the edge of a
 * spot of colour to pick. Each has 3:1 with what is round it in every theme.
 * They were drawn in the theme's own colours or a part of them, which are
 * chosen as fills under a label: 2:1 on the darkest theme's panels, and under
 * 3:1 in most themes for the accent.
 */

import { describe, it, expect } from 'vitest';
import indexCss from '../index.css?raw';
import { PRESET_THEMES, pageEnd, themeVariables, type ThemeColors } from '@/themes';
import { AA_LARGE, contrastRatioChannels, over } from '@/utils/color';
import { DARK_TOOL_PANELS, colourNamed, isColour } from '@/test/classColours';
import { contrastOfDrawn, drawnSwatches } from '@/test/nestedColours';

const sources = Object.entries(import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/__tests__/**', '!/src/test/**'], { query: '?raw', import: 'default', eager: true }));
const themes = PRESET_THEMES.map(({ name, colors }): [string, ThemeColors] => [name, colors]);

const pages = (theme: ThemeColors) => [theme.bgBase, theme.bgSurface, theme.paper, pageEnd(theme)];
/** The page and its surfaces, plain, on a wash of the ink and in the tints a row or a card has. */
const grounds = (theme: ThemeColors) => pages(theme).flatMap((ground) => [
  ground, over(theme.ink, ground, 0.1), over(theme.brand, ground, 0.15), over(theme.accent, ground, 0.15), over(theme.danger, ground, 0.1),
]);
const lowestOf = (colour: string, theme: ThemeColors) => Math.min(...grounds(theme).map((ground) => contrastRatioChannels(colour, ground)));

/** Each colour that `pattern` finds the name of, with the places that have it. */
const namedBy = (pattern: RegExp) => {
  const places = new Map<string, string[]>();
  for (const [file, source] of [...sources, ['/src/index.css', indexCss] as const]) {
    source.split('\n').forEach((line, i) => {
      for (const [, name] of line.matchAll(pattern)) if (isColour(name.split('/')[0])) places.set(name, [...(places.get(name) ?? []), `${file.replace('/src/', '')}:${i + 1}`]);
    });
  }
  return places;
};

describe('the ring round what has the keyboard', () => {
  const rings = namedBy(/(?:focus|focus-visible|focus-within|has-\[:focus-visible\]):(?:ring|outline)-([a-z][\w-]*(?:\/\d+)?)/g);
  /** On a sheet's header, whose colour the player chooses: themeColor.test.ts holds these to 3:1 on any. */
  const ON_A_HEADER = ['white/80', 'black/80'];

  it('is one colour across the app, and another on what deletes', () => {
    expect([...rings.values()].flat().length).toBeGreaterThan(80);
    expect([...rings.keys()].filter((name) => !ON_A_HEADER.includes(name)).sort(), JSON.stringify([...rings], null, 1)).toEqual(['brand-ink', 'danger-ink']);
  });

  it.each(themes)('shows on every surface in %s', (_name, theme) => {
    for (const name of ['brand-ink', 'danger-ink']) expect(lowestOf(colourNamed(name, theme), theme), name).toBeGreaterThanOrEqual(AA_LARGE);
  });

  it('is the same colour on the bar between two panels', () => {
    expect(/\[data-separator\]:focus-visible \{\s*outline: 2px solid rgb\(var\((--rgb-[\w-]+)\)\);/.exec(indexCss)?.[1]).toBe('--rgb-brand-ink');
  });
});

describe('ticks, radios and sliders', () => {
  const accents = namedBy(/(?<![\w-])accent-([a-z][\w-]*(?:\/\d+)?)(?![\w-])/g);

  it.each(themes)('are drawn in a colour that shows in %s', (_name, theme) => {
    const variable = /input\[type='range'\] \{\s*accent-color: rgb\(var\((--rgb-[\w-]+)\)\);/.exec(indexCss)?.[1] ?? '';
    expect(lowestOf(themeVariables(theme)[variable], theme), variable).toBeGreaterThanOrEqual(AA_LARGE);
  });

  it.each(themes)('that say what they mean in a colour of their own show in %s', (_name, theme) => {
    const inPanels = (place: string) => DARK_TOOL_PANELS.includes(`/src/${place.replace(/:\d+$/, '')}`);
    // `accent-ink` and the like are also the ends of other classes' names, which the pattern leaves out.
    const own = [...accents].filter(([, places]) => places.some((place) => place.includes('.tsx:') && !inPanels(place)));
    expect(own.length).toBeGreaterThan(3);
    for (const [name, places] of own) expect(lowestOf(colourNamed(name, theme), theme), `${name}: ${places.join(', ')}`).toBeGreaterThanOrEqual(AA_LARGE);
    for (const [name, places] of accents) {
      if (places.some(inPanels)) expect(contrastRatioChannels(colourNamed(name, theme), over(colourNamed('stone-800', theme), '255 255 255', 0.9)), `${name}: ${places.join(', ')}`).toBeGreaterThanOrEqual(AA_LARGE);
    }
  });
});

describe('a spot of colour to pick', () => {
  const shared = sources.find(([file]) => file.endsWith('/common/swatch.ts'))?.[1] ?? '';
  const spots = sources.filter(([file]) => file.endsWith('.tsx')).flatMap(([path, source]) => drawnSwatches(source, shared).map((spot) => ({ path, file: path.replace('/src/', ''), spot })));

  /** What is filled by a style and is no spot to find, or has an edge this check does not read, by file, with how many and why. */
  const OTHER_FILLS: { why: string; at: Record<string, number> }[] = [
    {
      why: 'The filled part of a hit point bar, on a track that shows how much is missing.',
      at: { 'components/campaign/CampaignRoster.tsx': 2, 'components/campaign/NpcQuickEditor.tsx': 2 },
    },
    { why: "A theme's colours on that theme's own page, edged in its own shade by the style.", at: { 'components/appearance/ThemePicker.tsx': 3 } },
    { why: 'The colour laid over the map, or over the picture of one.', at: { 'components/campaign/ConfigureVibeModal.tsx': 1, 'components/campaign/MapCanvas.tsx': 1 } },
    { why: "A map's preview, or a token's first letter on its colour: pictures that say nothing by their edge.", at: { 'components/campaign/CreateMapModal.tsx': 1, 'components/campaign/TokenDetailsCard.tsx': 1, 'components/campaign/compact/tokenSheetHeader.tsx': 1 } },
    { why: 'Bright colours on a dark panel, each 3:1 with it.', at: { 'components/campaign/GmWallControls.tsx': 1 } },
  ];
  const isWholeEdge = (edge: string | null) => edge !== null && !edge.includes('/');
  const edged = spots.filter(({ spot }) => isWholeEdge(spot.edge));

  it('has an edge, but for the fills listed', () => {
    expect(new Set(edged.map(({ file, spot }) => `${file}:${spot.line}`)).size).toBeGreaterThan(25);
    const others = [...new Set(spots.filter(({ spot }) => !isWholeEdge(spot.edge)).map(({ file, spot }) => `${file}:${spot.line}`))];
    const counted: Record<string, number> = {};
    for (const place of others) counted[place.replace(/:\d+$/, '')] = (counted[place.replace(/:\d+$/, '')] ?? 0) + 1;
    expect(counted, others.join('\n')).toEqual(Object.assign({}, ...OTHER_FILLS.map(({ at }) => at)));
  });

  it.each(themes)('has an edge that shows in %s', (_name, theme) => {
    const faint = edged.flatMap(({ path, file, spot: { line, edge, outside } }) => {
      if (!edge || !outside) return [];
      const inPanel = DARK_TOOL_PANELS.includes(path);
      const fills = inPanel && !outside[0]?.startsWith('stone-800') ? ['stone-800/90', ...outside] : outside;
      const under = inPanel ? ['255 255 255', '0 0 0'] : pages(theme);
      const lowest = Math.min(...under.map((ground) => contrastOfDrawn({ colour: edge, fills }, ground, theme)));
      return lowest < AA_LARGE ? [`${file}:${line} ${edge} on ${fills.join(' on ') || 'the page'}: ${lowest.toFixed(2)}`] : [];
    });
    expect([...new Set(faint)]).toEqual([]);
  });

  it.each(themes)("of %s's own colours has an edge that shows on that theme's page", (_name, theme) => {
    expect(contrastRatioChannels(themeVariables(theme)['--rgb-field-edge'], theme.bgBase)).toBeGreaterThanOrEqual(AA_LARGE);
  });

  it('is told from the rest by a ring as well as its colour when it is the one chosen', () => {
    expect(/SWATCH_CHOSEN = '([^']+)'/.exec(shared)?.[1].split(' ')).toEqual(expect.arrayContaining(['ring-2', 'ring-brand-ink']));
  });
});

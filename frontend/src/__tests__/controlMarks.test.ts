/**
 * The marks that show where a control is and what it is set to: the ring round
 * what has the keyboard, the browser's ticks and sliders, the edge of a spot of
 * colour to pick and of a button that is one of a few choices, a switch, and
 * the line under an open tab. Each has 3:1 with what is round it in every theme.
 * They were drawn in the theme's own colours or a part of them, which are
 * chosen as fills under a label: 2:1 on the darkest theme's panels, and under
 * 3:1 in most themes for the accent.
 */

import { describe, it, expect } from 'vitest';
import indexCss from '../index.css?raw';
import mainSource from '../main.tsx?raw';
import { PRESET_THEMES, pageEnd, themeVariables, type ThemeColors } from '@/themes';
import { AA_LARGE, contrastRatioChannels, over } from '@/utils/color';
import { DARK_TOOL_PANELS, colourNamed, isColour } from '@/test/classColours';
import { choicesUnsaid, contrastOfDrawn, drawnControls, drawnSwatches, type DrawnControl } from '@/test/nestedColours';
import { ringsCut, ringsOnANeighbour, ringsTwice } from '@/test/ringRoom';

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

/** Class lists that more than one file wears. */
const shared = ['campaign/compact/SheetMenuRows.tsx', 'campaign/compact/ToolStrip.tsx', 'common/swatch.ts', 'common/choice.ts', 'campaign/map/toolOn.ts']
  .map((end) => sources.find(([file]) => file.endsWith(`/${end}`))?.[1] ?? '').join('\n');
const controls = sources.filter(([file]) => file.endsWith('.tsx'))
  .flatMap(([path, source]) => drawnControls(source, shared).map((control) => ({ path, place: `${path.replace('/src/', '')}:${control.line}`, control })));

/** The least contrast of a colour with the fills under it, on any page of the theme or, in a dark tool panel, over any map. */
const lowestOnFills = (path: string, colour: string, fills: string[], theme: ThemeColors) => {
  const inPanel = DARK_TOOL_PANELS.includes(path);
  const all = inPanel && !fills[0]?.startsWith('stone-') ? ['stone-800/90', ...fills] : fills;
  return Math.min(...(inPanel ? ['255 255 255', '0 0 0'] : pages(theme)).map((ground) => contrastOfDrawn({ colour, fills: all }, ground, theme)));
};

describe('the ring the app gives a control that draws none', () => {
  const onTheMap = ({ control }: { control: DrawnControl }) => control.classes.includes('focus-on-map');
  const given = controls.filter(({ control }) => !control.hides && !control.draws);
  const isInside = ({ ring, isTick }: DrawnControl) => ring.inside && !isTick;

  it('is one rule for all of them', () => {
    expect(indexCss).toMatch(/\n {2}:focus-visible \{\n {4}outline: 2px solid var\(--focus-ring, rgb\(var\(--rgb-brand-ink\)\)\);\n {4}outline-offset: var\(--focus-offset, 2px\);\n {2}\}/);
    expect(indexCss.match(/^\s*outline:/gm)).toHaveLength(1);
    expect(new Set(given.map(({ place }) => place)).size).toBeGreaterThan(400);
  });

  it('is on every control but those that draw their own, which are not ringed twice', () => {
    const wrong = controls.filter(({ control: { hides, draws } }) => hides !== draws).map(({ place, control }) => `${place} ${control.draws ? 'has two' : 'has none'}`);
    expect([...new Set(wrong)]).toEqual([]);
    // A box that is ringed for the control in it takes the control's own away.
    const boxes = sources.flatMap(([file, source]) => source.split('\n').filter((line) => line.includes('has-[:focus-visible]:ring-2')).map((line) => ({ file, line })));
    expect(boxes.length).toBeGreaterThan(2);
    expect(boxes.filter(({ line }) => !line.includes('[&_:focus-visible]:outline-hidden'))).toEqual([]);
  });

  it('is not drawn round a control and the label it is in both', () => {
    const twice = sources.filter(([file]) => file.endsWith('.tsx')).flatMap(([file, source]) => ringsTwice(source, shared).map((line) => `${file.replace('/src/', '')}:${line}`));
    expect(twice).toEqual([]);
  });

  // Tailwind fills the room between a control and such a ring in white, whatever the theme.
  it('has the page between it and the control', () => {
    expect([...sources, ['/src/index.css', indexCss]].filter(([, source]) => /\bring-offset-/.test(source)).map(([file]) => file)).toEqual([]);
  });

  it("is not cut off by the box round the control, nor is a control's own", () => {
    const staysIn = (control: DrawnControl) => (control.draws ? control.classes.includes('focus-visible:ring-inset') : isInside(control));
    const cut = controls.filter(({ control }) => control.cutBy && !staysIn(control)).map(({ place, control }) => `${place} by ${control.cutBy}`);
    expect([...new Set(cut)]).toEqual([]);
  });

  // The box is often another component's: a row's list, a panel's column.
  it('is not cut off by a box of another component either', () => {
    expect(ringsCut(sources.filter(([file]) => file.endsWith('.tsx')), shared)).toEqual([]);
  });

  // The browser scrolls what Tab reaches to the very edge of the box, and the
  // ring is 4 px past the control.
  it('is brought into view with the control, in a box that scrolls', () => {
    const [, named, room] = /\n {2}:where\(([^)]+)\) \{\n {4}scroll-margin: (\d+)px;\n {2}\}/.exec(indexCss) ?? [];
    expect(named?.split(', ')).toEqual(['a', 'button', 'input', 'select', 'textarea', 'summary', '[tabindex]']);
    expect(Number(room)).toBeGreaterThan(4);
    // One half past the edge is left there by the browser: focusInView.ts.
    expect(mainSource).toMatch(/^keepFocusInView\(\);$/m);
  });

  // One would cover what is scrolled under it. These are windows and what dims the page behind them, menus and passing messages.
  it('is under no bar fixed to the window', () => {
    const fixed = sources.filter(([, source]) => /(?<![\w:-])fixed (?:z|inset|top|bottom|left|right)-/.test(source));
    expect(fixed.map(([file]) => file.replace(/^.*\//, '')).sort()).toEqual([
      'ActionSheet.tsx', 'BottomSheet.tsx', 'CharacterCard.tsx', 'CharacterContextMenu.tsx', 'CharacterRollPicker.tsx', 'FloatingLayer.tsx', 'MapCanvas.tsx', 'Modal.tsx', 'NpcRollPicker.tsx',
      'SheetRollPopup.tsx', 'SlideOver.tsx', 'Toast.tsx', 'ToastContainer.tsx', 'sheetShell.ts',
    ]);
  });

  it('lies inside a box that scrolls and is itself what has the keyboard', () => {
    const [, boxes] = /\n {2}:is\(([^)]+)\):focus-visible \{\n {4}outline-offset: -2px;\n {2}\}/.exec(indexCss) ?? [];
    for (const name of ['overflow-auto', 'overflow-x-auto', 'overflow-y-auto']) expect(boxes, name).toContain(`[class*='${name}']`);
    // Every box that scrolls does so by one of those.
    expect(sources.filter(([, source]) => /\boverflow-(?:[xy]-)?scroll\b/.test(source)).map(([file]) => file)).toEqual([]);
  });

  it('does not fall on the fill of the button next to it, in a row with no gap', () => {
    const rows = sources.filter(([file]) => file.endsWith('.tsx')).flatMap(([file, source]) => ringsOnANeighbour(source, shared).map((line) => `${file.replace('/src/', '')}:${line}`));
    expect(rows).toEqual([]);
  });

  // A line round the edge met the ring outside it, or lay under the one inside.
  it('is told from the line of what is chosen', () => {
    const outer = controls.filter(({ control }) => control.classes.some((name) => /^ring-\d$/.test(name)));
    expect([...new Set(outer.map(({ place }) => place))]).toEqual([]);
    // Nor round the label of a box the browser draws.
    expect(sources.filter(([, source]) => /'ring-2 ring-[\w-]+'/.test(source)).map(([file]) => file)).toEqual([]);
    const under = controls.filter(({ control }) => isInside(control) && !control.draws && control.classes.some((name) => /^inset-ring(?:-2)?$/.test(name)));
    expect([...new Set(under.map(({ place }) => place))]).toEqual([]);
    // The line under an open tab is 2 px, and its ring starts 2 px over it or more.
    const lined = controls.filter(({ control }) => isInside(control) && !control.draws && control.classes.some((name) => /^border-[btlr]-2$/.test(name)));
    expect(new Set(lined.map(({ place }) => place)).size).toBe(2);
    expect(lined.filter(({ control }) => !control.classes.some((name) => /^\[--focus-offset:-[6-9]px\]$/.test(name))).map(({ place }) => place)).toEqual([]);
  });

  it.each(themes)('shows on what is round it in %s', (_name, theme) => {
    const measured = given.filter((one) => !onTheMap(one)).flatMap(({ path, place, control }) => {
      const [colour, fills] = [control.ring.colour ?? control.colour ?? 'ink', isInside(control) ? control.inside : control.outside];
      return fills ? [{ place, colour, fills, lowest: lowestOnFills(path, colour, fills, theme) }] : [];
    });
    expect([...new Set(measured.filter(({ lowest }) => lowest < AA_LARGE).map(({ place, colour, fills, lowest }) => `${place} ${colour} on ${fills.join(' on ')}: ${lowest.toFixed(2)}`))]).toEqual([]);
  });

  // Two text boxes stand on the map's own picture. They had no ring, so an empty one was a faint dashed line.
  it('is a black one and a white one on a map, of which one shows on any picture', () => {
    expect(new Set(given.filter(onTheMap).map(({ place }) => place.replace(/:\d+$/, '')))).toEqual(new Set(['components/campaign/MapCanvas.tsx']));
    expect(new Set(given.filter(onTheMap).map(({ place }) => place)).size).toBe(2);
    expect(indexCss).toMatch(/@utility focus-on-map \{[^}]*--focus-ring: rgb\(255 255 255\);[^}]*&:focus-visible \{\s*box-shadow: 0 0 0 2px rgb\(0 0 0\);/);
    for (let grey = 0; grey < 256; grey++) {
      const ground = `${grey} ${grey} ${grey}`;
      expect(Math.max(contrastRatioChannels('255 255 255', ground), contrastRatioChannels('0 0 0', ground)), ground).toBeGreaterThanOrEqual(AA_LARGE);
    }
  });

  // The colour of a header is the player's, so the ring is the header's text's: themeColor.test.ts holds that to any colour.
  it("is the colour of the header's text on a sheet's header, and the theme's again in the box that opens over it", () => {
    const unknown = [...new Set(given.filter(({ control }) => !(isInside(control) ? control.inside : control.outside)).map(({ place }) => place.replace(/:\d+$/, '')))];
    const headers = sources.filter(([, source]) => source.includes('data-sheet-header')).map(([file]) => file.replace('/src/', ''));
    expect(headers).toHaveLength(6);
    expect(unknown.filter((file) => !headers.includes(file))).toEqual([]);
    for (const [file, source] of sources.filter(([, text]) => text.includes('data-sheet-header'))) {
      expect(source.match(/\$\{ink\.ring\} p-3 sm:p-6/g), file).toHaveLength(2);
      if (source.includes('id={colorPickerId}')) expect(source, file).toContain(' id={colorPickerId} className="focus-on-page ');
    }
  });
});

describe('the ring round what has the keyboard', () => {
  const rings = namedBy(/(?:focus|focus-visible|focus-within|has-\[:focus-visible\]):(?:ring|outline)-([a-z][\w-]*(?:\/\d+)?)/g);
  /** On a sheet's header, whose colour the player chooses: themeColor.test.ts holds these to 3:1 on any. */
  const ON_A_HEADER = ['white/80', 'black/80'];

  it('is one colour across the app, and another on what deletes', () => {
    expect([...rings.values()].flat().length).toBeGreaterThan(30);
    expect([...rings.keys()].filter((name) => !ON_A_HEADER.includes(name)).sort(), JSON.stringify([...rings], null, 1)).toEqual(['brand-ink']);
    expect(indexCss).toMatch(/@utility focus-danger \{[^}]*--focus-ring: rgb\(var\(--rgb-danger-ink\)\);/);
    expect(/@utility btn-danger \{[^}]*\}/.exec(indexCss)?.[0]).toMatch(/\bfocus-danger;/);
  });

  // `focus:` is for a press as well: a ring stayed on the X of a window opened with the mouse.
  it('is drawn for the keyboard alone, but round a box to type or choose in', () => {
    const withAPress = [...sources, ['/src/index.css', indexCss] as const].flatMap(([file, source]) => source.split('\n')
      .flatMap((line, i) => (/(?<![\w-])focus:(?:ring|scale)\b/.test(line) ? [{ file, place: `${file.replace('/src/', '')}:${i + 1}` }] : [])));
    // The one look of every such box, and that of the ones on a sheet's header.
    const BOXES = ['/src/index.css', '/src/utils/themeColor.ts'];
    expect(withAPress.filter(({ file }) => !BOXES.includes(file)).map(({ place }) => place)).toEqual([]);
    expect(new Set(withAPress.map(({ file }) => file))).toEqual(new Set(BOXES));
  });

  it.each(themes)('shows on every surface in %s', (_name, theme) => {
    for (const name of ['brand-ink', 'danger-ink']) expect(lowestOf(colourNamed(name, theme), theme), name).toBeGreaterThanOrEqual(AA_LARGE);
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
  const swatches = sources.find(([file]) => file.endsWith('/common/swatch.ts'))?.[1] ?? '';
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
    expect(/SWATCH_CHOSEN = '([^']+)'/.exec(swatches)?.[1].split(' ')).toEqual(expect.arrayContaining(['ring-2', 'ring-brand-ink']));
    expect(/PICKER_CHOSEN = '([^']+)'/.exec(swatches)?.[1]).toBe('border-4 border-brand-ink');
  });
});

describe('a button that is one of a few choices, or that is on or off', () => {
  const EDGE = /^(?:border|inset-ring)-(.+)$/;
  /** The colours of its edge, whole or in part; the side an open tab shares with its panel is not one. */
  const edgesOf = (classes: string[]) => classes.flatMap((name) => EDGE.exec(name)?.[1] ?? []).filter((name) => isColour(name.split('/')[0]));
  const edged = controls.filter(({ path, control }) => (control.isChoice || (DARK_TOOL_PANELS.includes(path) && control.name === 'button')) && control.classes.some((name) => /^border(?:-2|-b-2)?$/.test(name)))
    .flatMap(({ path, place, control }) => edgesOf(control.classes).map((edge) => ({ path, place, edge, outside: control.outside })));

  it.each(themes)('has an edge that shows in %s, chosen or not', (_name, theme) => {
    expect(new Set(edged.map(({ place }) => place)).size).toBeGreaterThan(60);
    const faint = edged.flatMap(({ path, place, edge, outside }) => {
      const lowest = outside ? lowestOnFills(path, edge, outside, theme) : AA_LARGE;
      return lowest < AA_LARGE ? [`${place} ${edge} on ${outside?.join(' on ')}: ${lowest.toFixed(2)}`] : [];
    });
    expect([...new Set(faint)]).toEqual([]);
  });
});

it.each(themes)('a chosen button known by its fill has an edge, or a fill that shows, in %s', (_name, theme) => {
  const filled = controls.filter(({ control }) => control.isChoice && !control.classes.some((name) => /^(?:border(?:-.*)?|inset-ring(?:-2)?)$/.test(name) && !/^border-[lrtb]$/.test(name)));
  const faint = filled.flatMap(({ path, place, control }) => {
    const fill = control.classes.filter((name) => /^bg-/.test(name)).pop()?.slice(3);
    if (!fill || fill === 'transparent' || fill.includes('/') || !isColour(fill) || !control.outside) return [];
    const lowest = lowestOnFills(path, fill, control.outside, theme);
    return lowest < AA_LARGE ? [`${place} ${fill}: ${lowest.toFixed(2)}`] : [];
  });
  expect([...new Set(faint)]).toEqual([]);
});

// A tint is about 1.1 to 1 with what is round it.
it('a chosen button has more to show for it than a tint', () => {
  const isEdged = ({ control: { classes } }: (typeof controls)[number]) => classes.some((name) => /^(?:border(?:-(?:2|4|b-2|\[3px\]))?|inset-ring(?:-2)?)$/.test(name));
  // One that is off may have a wash of its own: the line comes with being chosen.
  const edged = new Set(controls.filter(isEdged).map(({ place }) => place));
  const tinted = controls.filter(({ place, control: { isChoice, classes } }) => isChoice && !edged.has(place) && classes.filter((name) => /^bg-/.test(name)).pop()?.includes('/'));
  // The bar's open button on a tablet: its words are bold and dark, and its sheet stands open under it.
  expect([...new Set(tinted.map(({ place }) => place.replace(/:\d+$/, '')))]).toEqual(['components/campaign/compact/BottomBar.tsx']);
});

it('a button with the second line of a chosen one says that it is chosen', () => {
  const chosen = controls.filter(({ control }) => control.name === 'button' && control.classes.includes('inset-ring'));
  expect(new Set(chosen.map(({ place }) => place)).size).toBeGreaterThan(20);
  expect([...new Set(chosen.filter(({ control }) => !control.isChoice).map(({ place }) => place))]).toEqual([]);
});

/** Buttons that look otherwise by a comparison and choose nothing by it, with the reason. */
const NO_CHOICE: Record<string, string> = {
  'components/admin/UserRow.tsx': "The badge of a user's role, which its label says.",
  'pages/SetupWizardPage.tsx': 'Back is out of sight on the first step.',
  'components/character-sheets/package/RollButton.tsx': 'It has the size of an icon where it has no words.',
};

it('a button that looks otherwise when it is the one chosen says so', () => {
  const unsaid = sources.filter(([file]) => file.endsWith('.tsx')).flatMap(([file, source]) => choicesUnsaid(source, shared).map((line) => ({ file: file.replace('/src/', ''), line })));
  expect(unsaid.filter(({ file }) => !(file in NO_CHOICE)).map(({ file, line }) => `${file}:${line}`)).toEqual([]);
  expect(unsaid.map(({ file }) => file).sort()).toEqual(Object.keys(NO_CHOICE).sort());
});

describe('an outlined button', () => {
  const OUTLINE = /^border-(.+)$/;
  // One with an edge of part strength is known by its words, which wordsOnFills.test.ts and nestedColours.test.ts measure.
  const outlined = controls.filter(({ path, control }) => !DARK_TOOL_PANELS.includes(path) && /^(?:button|a|Link)$/.test(control.name) && control.classes.includes('border'))
    .flatMap(({ path, place, control }) => control.classes.flatMap((name) => OUTLINE.exec(name)?.[1] ?? []).filter(isColour).map((edge) => ({ path, place, edge, outside: control.outside })));
  const secondary = /@utility btn-secondary \{\s*@apply [^;]*?\bborder-([a-z][\w-]*)/.exec(indexCss)?.[1] ?? '';

  it.each(themes)('has an edge that shows in %s', (_name, theme) => {
    for (const ground of pages(theme)) expect(contrastRatioChannels(colourNamed(secondary, theme), ground), secondary).toBeGreaterThanOrEqual(AA_LARGE);
    expect(new Set(outlined.map(({ place }) => place)).size).toBeGreaterThan(30);
    const faint = outlined.flatMap(({ path, place, edge, outside }) => {
      const lowest = outside ? lowestOnFills(path, edge, outside, theme) : AA_LARGE;
      return lowest < AA_LARGE ? [`${place} ${edge}: ${lowest.toFixed(2)}`] : [];
    });
    expect([...new Set(faint)]).toEqual([]);
  });
});

describe('a switch, and the tick of an experience check', () => {
  const sourceOf = (end: string) => sources.find(([file]) => file.endsWith(end))?.[1] ?? '';

  it.each(themes)('has an edge that shows in %s, on and off', (_name, theme) => {
    const [, on, off] = /checked \? '([^']+)' : '([^']+)',\n\s+\)\}\n\s+>/.exec(sourceOf('/ui/Switch.tsx')) ?? [];
    const colours = [/(?:^|\s)inset-ring-([a-z][\w-]*)/.exec(on)?.[1], /^bg-(\S+)$/.exec(off)?.[1]];
    for (const colour of colours) {
      for (const ground of pages(theme)) expect(contrastRatioChannels(colourNamed(colour ?? '', theme), ground), colour).toBeGreaterThanOrEqual(AA_LARGE);
    }
  });

  it.each(themes)('of a Horror d100 skill has one edge in %s, whatever the header colour that fills it', (_name, theme) => {
    const list = sourceOf('/horror-d100/components/SkillsList.tsx');
    const edge = /const boxClasses = `border-([\w-]+(?:\/\d+)?) \$/.exec(list)?.[1] ?? '';
    expect(edge).not.toBe('');
    expect(list).not.toMatch(/borderColor/);
    const colour = colourNamed(edge, theme);
    for (const ground of [theme.paper, over(theme.ink, theme.paper, 0.05)]) expect(contrastRatioChannels(colour, ground)).toBeGreaterThanOrEqual(AA_LARGE);
  });
});

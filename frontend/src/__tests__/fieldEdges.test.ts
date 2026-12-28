/**
 * Every box a person types or picks in has an edge that can be seen: 3:1 with
 * what is around it and with its own fill, in every theme. The edges were the
 * ink or the brand at a fifth, 1.2 to 1.75:1, so a box on a sheet of paper
 * was found by its label alone. The edge is written once, in index.css
 * (field-edge, field-line, and input-cozy, which has it), with how it changes
 * for the focus, for a refused entry and for a box that is off.
 */

import { describe, it, expect } from 'vitest';
import indexCss from '../index.css?raw';
import { PRESET_THEMES, buildCustomThemeColors, pageEnd, themeVariables, type ThemeColors } from '@/themes';
import { AA_LARGE, contrastRatioChannels, over } from '@/utils/color';
import { DARK_TOOL_PANELS, colourNamed } from '@/test/classColours';
import { contrastOfDrawn, drawnFields, type DrawnField } from '@/test/nestedColours';

const sources = import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/__tests__/**', '!/src/test/**'], { query: '?raw', import: 'default', eager: true });
/** The lists of classes that more than one component's boxes use. */
const shared = Object.values(import.meta.glob<string>(['/src/**/editorBoxes.ts', '/src/**/scoreBox.ts'], { query: '?raw', import: 'default', eager: true })).join('\n');

const boxes = Object.entries(sources).flatMap(([file, source]) => drawnFields(source, shared).map((box) => ({ file: file.replace('/src/', ''), box })));
const inPanels = boxes.filter(({ file }) => DARK_TOOL_PANELS.includes(`/src/${file}`));
const onThePage = boxes.filter((box) => !inPanels.includes(box));

const wearsSharedEdge = ({ classes, edge }: DrawnField) => edge !== null && classes.includes('border-field-edge') && classes.includes('focus:ring-brand-ink');

/** The boxes with an edge of another kind, or none in their own classes, by file, with how many and why. */
const OF_THEIR_OWN: { why: string; at: Record<string, number> }[] = [
  {
    why: 'Drawn with the classes it is given, which are read where it is used.',
    at: {
      'components/campaign/DistanceBox.tsx': 1,
      'components/character-sheets/package/OptionSelect.tsx': 1,
      'components/character-sheets/package/PackageNumberInput.tsx': 1,
      'components/profile/CurrentPasswordInput.tsx': 1,
      'components/ui/ListField.tsx': 2,
      'components/ui/NumberField.tsx': 1,
    },
  },
  {
    why: "On a sheet's header, whose colour the player chooses; themeColor.test.ts holds its edge to 3:1 on any.",
    at: {
      'components/character-sheets/fantasy-d20/FantasyD20CharacterEditor.tsx': 10,
      'components/character-sheets/fifth-edition/FifthEditionCharacterEditor.tsx': 5,
      'components/character-sheets/horror-d100/HorrorD100CharacterEditor.tsx': 7,
    },
  },
  {
    why: "A label being typed on the map's own picture, in a dashed outline. It has the focus for as long as it is there, so its edge is the ring, which shows on any picture.",
    at: { 'components/campaign/MapCanvas.tsx': 2 },
  },
];

describe('the boxes a person types or picks in', () => {
  it('are found across the app', () => {
    expect(new Set(onThePage.map(({ file, box }) => `${file}:${box.line}`)).size).toBeGreaterThan(380);
    expect(inPanels.length).toBeGreaterThan(1);
  });

  it('have the one edge and the one set of states, but for those listed', () => {
    const others = [...new Set(onThePage.filter(({ box }) => !wearsSharedEdge(box)).map(({ file, box }) => `${file}:${box.line}`))];
    const counted: Record<string, number> = {};
    for (const place of others) counted[place.replace(/:\d+$/, '')] = (counted[place.replace(/:\d+$/, '')] ?? 0) + 1;
    expect(counted, others.join('\n')).toEqual(Object.assign({}, ...OF_THEIR_OWN.map(({ at }) => at)));
  });

  it.each(PRESET_THEMES.map(({ name, colors }) => [name, colors] as const))('have an edge that shows in %s, on the page to its end and on the paper', (_name, theme) => {
    const grounds = [theme.bgBase, theme.bgSurface, theme.paper, pageEnd(theme)];
    const faint = onThePage.filter(({ box }) => wearsSharedEdge(box)).flatMap(({ file, box: { line, edge, beside } }) => {
      if (!edge || !beside) return [];
      return (['outside', 'inside'] as const).flatMap((side) => {
        const lowest = Math.min(...grounds.map((ground) => contrastOfDrawn({ colour: edge, fills: beside[side] }, ground, theme)));
        return lowest < AA_LARGE ? [`${file}:${line} ${edge} on ${beside[side].join(' on ') || 'the page'}, ${side}: ${lowest.toFixed(2)}`] : [];
      });
    });
    expect([...new Set(faint)]).toEqual([]);
  });

  // The panels are dark in every theme and part clear, over a map of any colour.
  it.each([['white', '255 255 255'], ['black', '0 0 0']])('have an edge that shows in the dark panels over a %s map', (_name, map) => {
    const { colors } = PRESET_THEMES[0];
    for (const { file, box: { line, edge, beside } } of inPanels) {
      expect(edge, `${file}:${line}`).not.toBeNull();
      for (const fills of [beside?.outside ?? [], beside?.inside ?? []]) {
        const onPanel = fills[0] === 'stone-800/90' || fills[0] === 'stone-800' ? fills : ['stone-800/90', ...fills];
        expect(contrastOfDrawn({ colour: edge ?? '', fills: onPanel }, map, colors), `${file}:${line} on ${onPanel.join(' on ')}`).toBeGreaterThanOrEqual(AA_LARGE);
      }
    }
  });
});

describe('the edge itself', () => {
  const grounds = (theme: ThemeColors) => [theme.bgBase, theme.bgSurface, theme.paper, pageEnd(theme)].flatMap((ground) => [ground, over(theme.ink, ground, 0.1), over(theme.accent, ground, 0.2)]);
  const custom = [
    { primary: '90 60 140', accent: '200 120 40', background: '250 245 255', text: '30 20 50' },
    { primary: '120 200 160', accent: '220 180 90', background: '12 18 24', text: '225 230 235' },
  ].map((colours, i): [string, ThemeColors] => [`custom colours ${i + 1}`, buildCustomThemeColors(colours)]);
  const themes = [...PRESET_THEMES.map(({ name, colors }): [string, ThemeColors] => [name, colors]), ...custom];

  it.each(themes)('is no darker than it needs to be in %s, and softer than the words', (_name, theme) => {
    const { '--rgb-field-edge': edge, '--rgb-ink-secondary': words } = themeVariables(theme);
    const lowest = Math.min(...grounds(theme).map((ground) => contrastRatioChannels(edge, ground)));
    expect(lowest).toBeGreaterThanOrEqual(AA_LARGE);
    expect(lowest).toBeLessThan(3.5);
    expect(contrastRatioChannels(edge, theme.paper)).toBeLessThan(contrastRatioChannels(words, theme.paper));
  });

  // The focus is a ring two pixels wide outside the edge, and a refusal a
  // second line inside it: each is seen by its place as well as its colour.
  it.each(themes)('changes for the focus and for a refused entry in colours that show in %s', (_name, theme) => {
    for (const state of ['brand-ink', 'danger-ink']) {
      for (const ground of grounds(theme)) expect(contrastRatioChannels(colourNamed(state, theme), ground), state).toBeGreaterThanOrEqual(AA_LARGE);
    }
  });

  it('is written once, with its states', () => {
    const utility = (name: string) => new RegExp(`@utility ${name} \\{[\\s\\S]*?@apply ([^;]+);`).exec(indexCss)?.[1].split(/\s+/) ?? [];
    expect(utility('field-edge')).toEqual(['border', 'border-field-edge', 'field-states']);
    expect(utility('field-line')).toEqual(['border-b', 'border-field-edge', 'field-states']);
    expect(utility('input-cozy')).toContain('field-edge');
    expect(utility('field-states')).toEqual(expect.arrayContaining([
      'focus:ring-2', 'focus:ring-brand-ink', 'aria-invalid:border-danger-ink', 'aria-invalid:inset-ring', 'aria-invalid:inset-ring-danger-ink', 'disabled:border-ink/20',
    ]));
  });

  // `border-danger` and the like on a box say it in colour alone, and to no screen reader.
  it('is told of a refusal by aria-invalid, with no class', () => {
    const coloured = onThePage.filter(({ box }) => wearsSharedEdge(box) && box.classes.some((name) => /^(?:focus:)?(?:border|ring)-(?:danger|spirit-red)\b/.test(name))).map(({ file, box }) => `${file}:${box.line}`);
    expect(coloured).toEqual([]);
  });
});

describe('a box, as the check reads it', () => {
  it('has the edge of its classes, however they are chosen, and the fills on both sides of it', () => {
    const [plain, off] = drawnFields('<div className="bg-ink/5"><input className={`px-2 ${on ? "field-edge bg-paper" : "border border-ink/20"}`} /></div>');
    expect(plain).toMatchObject({ edge: 'field-edge', beside: { outside: ['ink/5'], inside: ['paper'] } });
    expect(off).toMatchObject({ edge: 'ink/20', beside: { outside: ['ink/5'], inside: ["the browser's box"] } });
    expect(drawnFields('<input className="border-b border-transparent" />')).toMatchObject([{ edge: null }]);
    expect(wearsSharedEdge(plain)).toBe(true);
    expect(wearsSharedEdge(off)).toBe(false);
  });

  it('is a text box, a list or a dropdown, and no tick, slider or swatch', () => {
    expect(drawnFields('<><input type="checkbox" /><input type="range" /><input type="color" /><input type="file" /></>')).toEqual([]);
    expect(drawnFields('<><input type="number" /><input type={shown} /><textarea /><select /><NumberField /></>').map(({ edge }) => edge)).toEqual([null, null, null, null, null]);
    expect(drawnFields('<Input className="w-16" />')).toMatchObject([{ edge: 'field-edge' }]);
  });

  it('has the classes of a list another file gives', () => {
    expect(drawnFields('<input className={`${BOX} w-10`} />', "export const BOX = 'field-line bg-transparent';")).toMatchObject([{ edge: 'field-edge', beside: { inside: [] } }]);
  });
});

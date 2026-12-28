/**
 * What colour a class draws, worked out from the palette and the theme
 * colours Tailwind is given, so that a test can measure the words of a class
 * list on the fill that the list names.
 */

import indexCss from '../index.css?raw';
import paletteCss from '../styles/tailwind3-palette.css?raw';
import { themeVariables, type ThemeColors } from '@/themes';
import { contrastRatioChannels, over } from '@/utils/color';

/**
 * The tool panels over the map: the GM's Fog, Walls and Lights, their stack,
 * the drawing tools and Paint's. They are dark whatever the theme, so their
 * colours are the palette's own.
 */
export const DARK_TOOL_PANELS = [
  '/src/components/campaign/GmWallControls.tsx',
  '/src/components/campaign/GmLightControls.tsx',
  '/src/components/campaign/GmFogControls.tsx',
  '/src/components/campaign/GmToolPanelContainer.tsx',
  '/src/components/campaign/DrawControls.tsx',
  '/src/components/campaign/PaintControls.tsx',
];

const css = paletteCss + indexCss;

/** The colours that are the same in every theme, by the name their classes use. */
const FIXED = new Map([
  ['white', '255 255 255'],
  ['black', '0 0 0'],
  ...[...css.matchAll(/--color-([\w-]+):\s*#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2});/gi)].map(([, name, ...parts]): [string, string] => [name, parts.map((part) => parseInt(part, 16)).join(' ')]),
]);

/** The theme variable each of the other colours is drawn from. */
const THEMED = new Map([...css.matchAll(/--color-([\w-]+):\s*rgb\(var\((--rgb-[\w-]+)\)\);/g)].map(([, name, variable]): [string, string] => [name, variable]));

const variablesOf = new WeakMap<ThemeColors, Record<string, string>>();
const variables = (theme: ThemeColors) => {
  const known = variablesOf.get(theme) ?? themeVariables(theme);
  variablesOf.set(theme, known);
  return known;
};

/** Whether a class such as `text-…` or `bg-…` names a colour with this. */
export const isColour = (name: string) => FIXED.has(name) || THEMED.has(name);

/** The channels of a colour by the name its classes use (`stone-300`, `ink-muted`), in this theme. */
export function colourNamed(name: string, theme: ThemeColors): string {
  const channels = FIXED.get(name) ?? variables(theme)[THEMED.get(name) ?? ''];
  if (!channels) throw new Error(`no colour is named ${name}`);
  return channels;
}

/** Every class list written in `source`: each string, and what a template holds between its choices. */
export function classLists(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return [
    ...[...code.matchAll(/"([^"\n]*)"|'([^'\n]*)'/g)].map(([, double, single]) => double ?? single),
    ...[...code.matchAll(/`([^`]*)`/g)].map(([, template]) => template.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, ' ')),
  ];
}

/** Words in a colour, on a fill (`warm-gray/20`) or on whatever is behind them. */
export interface WordsOnFill {
  words: string;
  fill: string | null;
}

/**
 * The colours of the words a class list draws, each with the fill the same
 * list draws under them: as it stands, under the pointer, and in an empty box.
 */
export function wordsOnFills(classes: string): WordsOnFill[] {
  const names = classes.split(/\s+/);
  const named = (...prefixes: string[]) =>
    names.flatMap((name) => prefixes.filter((prefix) => name.startsWith(prefix)).map((prefix) => name.slice(prefix.length))).find((name) => isColour(name.split('/')[0])) ?? null;
  // Words in part of a colour are partStrengthText.test.ts's to refuse.
  const wordsIn = (...prefixes: string[]) => named(...prefixes)?.split('/')[0] ?? null;
  const fill = named('bg-');
  const words = wordsIn('text-');
  const fillUnderPointer = named('hover:bg-');
  const wordsUnderPointer = wordsIn('hover:text-');
  const placeholder = wordsIn('placeholder-', 'placeholder:text-');
  return [
    { words, fill },
    ...(fillUnderPointer || wordsUnderPointer ? [{ words: wordsUnderPointer ?? words, fill: fillUnderPointer ?? fill }] : []),
    { words: placeholder, fill },
  ].flatMap((found) => (found.words ? [{ words: found.words, fill: found.fill }] : []));
}

/** The channels of a fill, whole or in part, as it is drawn over `ground`. */
export function fillOver(fill: string, ground: string, theme: ThemeColors): string {
  const [name, part] = fill.split('/');
  const channels = colourNamed(name, theme);
  return part ? over(channels, ground, Number(part) / 100) : channels;
}

/** The contrast of the words with the fill under them, over `ground`. */
export function contrastOn({ words, fill }: WordsOnFill, ground: string, theme: ThemeColors): number {
  return contrastRatioChannels(colourNamed(words, theme), fill ? fillOver(fill, ground, theme) : ground);
}

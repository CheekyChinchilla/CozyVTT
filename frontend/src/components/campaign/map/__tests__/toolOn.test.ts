/**
 * A tool of the map's toolbar that is on can be told from one that is off,
 * with the pointer on it as well: both filled with the brand there, and a
 * press left no sign until the pointer moved away.
 */

import { describe, it, expect } from 'vitest';
import mapCanvas from '@/components/campaign/MapCanvas.tsx?raw';
import indexCss from '@/index.css?raw';
import { PRESET_THEMES } from '@/themes';
import { colourNamed, fillOver } from '@/test/classColours';
import { AA_LARGE, contrastRatioChannels } from '@/utils/color';
import { SPIRIT_TOOL_ON, TOOL_ON } from '../toolOn';

const named = (classes: string, prefix: string) => classes.split(' ').find((name) => name.startsWith(prefix))?.slice(prefix.length) ?? '';

describe('a tool of the toolbar that is on', () => {
  it('is one of the seven that have the look', () => {
    expect(mapCanvas.match(/\? TOOL_ON : undefined/g)).toHaveLength(6);
    expect(mapCanvas.match(/\? SPIRIT_TOOL_ON : undefined/g)).toHaveLength(1);
    // What a button that is off does under the pointer.
    expect(indexCss).toMatch(/@utility btn-secondary \{[^}]*hover:bg-brand hover:text-brand-text/);
  });

  it.each(PRESET_THEMES.map(({ name, colors }) => [name, colors] as const))('is told from one that is off, the pointer on both, in %s', (_name, theme) => {
    // The toolbar is solid parchment.
    const bar = colourNamed('parchment', theme);
    for (const classes of [TOOL_ON, SPIRIT_TOOL_ON]) {
      for (const fill of [named(classes, 'bg-'), named(classes, 'hover:bg-')]) {
        const on = fillOver(fill, bar, theme);
        expect(contrastRatioChannels(colourNamed(named(classes, 'hover:text-'), theme), on), `its picture on ${fill}`).toBeGreaterThanOrEqual(AA_LARGE);
        expect(contrastRatioChannels(colourNamed(named(classes, 'inset-ring-'), theme), on), `its line on ${fill}`).toBeGreaterThanOrEqual(AA_LARGE);
        // The line tells them apart where the two fills are nearer than 3:1; the picture changes from light to dark too.
        const [off, label] = ['brand', 'brand-text'].map((name) => colourNamed(name, theme));
        expect(contrastRatioChannels(label, off)).toBeGreaterThanOrEqual(AA_LARGE);
        expect(contrastRatioChannels(on, off), `${fill} beside a button that is off under the pointer`).toBeGreaterThanOrEqual(2.2);
      }
      expect(classes.split(' ')).toContain('inset-ring');
    }
  });
});

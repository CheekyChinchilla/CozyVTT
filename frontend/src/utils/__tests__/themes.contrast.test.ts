/**
 * Theme Contrast — the readability contract, enforced
 *
 * themes.ts promises WCAG AA (≥4.5:1) between text colors and the backgrounds
 * they render on. Before this test existed, all 16 preset themes broke that
 * promise somewhere — muted text sat at 3.3–4.4:1 in 13 of them, and accent
 * text bottomed out at 1.84:1 in Northern Frost.
 *
 * The pairs below are the ones the UI genuinely renders, with the class usage
 * counts that justify each entry. If a token stops being used as text, remove
 * its pair rather than lowering the bar.
 */

import { describe, it, expect } from 'vitest';
import { PRESET_THEMES, buildCustomThemeColors, deriveReadableTokens, pageEnd, type ThemeColors } from '@/themes';
import { contrastRatioChannels, over, AA_TEXT, AA_LARGE } from '../color';

/** Backgrounds text is rendered on, by the token that provides them. */
const BACKGROUNDS = ['bgBase', 'bgSurface', 'paper'] as const;
type BackgroundToken = (typeof BACKGROUNDS)[number];

interface TextToken {
  /** Where the value comes from: an authored theme color or a derived token */
  resolve: (colors: ThemeColors, derived: Record<string, string>) => string;
  label: string;
  /** Which backgrounds this text actually appears on */
  on: BackgroundToken[];
  threshold: number;
}

const TEXT_TOKENS: TextToken[] = [
  // text-charcoal / text-ink — 92 uses
  { label: 'ink', on: [...BACKGROUNDS], threshold: AA_TEXT, resolve: (c) => c.ink },
  // text-warm-gray / text-ink-secondary — 321 uses
  { label: 'ink-secondary', on: [...BACKGROUNDS], threshold: AA_TEXT, resolve: (c) => c.inkSecondary },
  // text-stone-gray / text-ink-muted — 597 uses (the most common text color in the app)
  { label: 'ink-muted (derived)', on: [...BACKGROUNDS], threshold: AA_TEXT,
    resolve: (_c, d) => d['--rgb-ink-muted'] },
  // text-brand-ink — 471 uses (brand is also a fill in ~290 places, which keeps
  // the authored color; only the text variant is derived)
  { label: 'brand-ink (derived)', on: [...BACKGROUNDS], threshold: AA_TEXT,
    resolve: (_c, d) => d['--rgb-brand-ink'] },
  // text-warm-amber / text-accent — 74 uses, now routed through accent-ink
  { label: 'accent-ink (derived)', on: [...BACKGROUNDS], threshold: AA_TEXT,
    resolve: (_c, d) => d['--rgb-accent-ink'] },
  // text-spirit / text-spirit-purple — 98 uses
  { label: 'spirit-ink (derived)', on: [...BACKGROUNDS], threshold: AA_TEXT,
    resolve: (_c, d) => d['--rgb-spirit-ink'] },
  // text-spirit-red / text-danger and .alert-danger
  { label: 'danger-ink (derived)', on: [...BACKGROUNDS], threshold: AA_TEXT,
    resolve: (_c, d) => d['--rgb-danger-ink'] },
  // .alert-success / .badge-success
  { label: 'success-ink (derived)', on: [...BACKGROUNDS], threshold: AA_TEXT,
    resolve: (_c, d) => d['--rgb-success-ink'] },
  // .alert-warning / .badge-warning
  { label: 'warning-ink (derived)', on: [...BACKGROUNDS], threshold: AA_TEXT,
    resolve: (_c, d) => d['--rgb-warning-ink'] },
  // .alert-info
  { label: 'info-ink (derived)', on: [...BACKGROUNDS], threshold: AA_TEXT,
    resolve: (_c, d) => d['--rgb-info-ink'] },
];

describe('preset theme contrast', () => {
  it('ships the themes the picker expects', () => {
    expect(PRESET_THEMES.length).toBeGreaterThanOrEqual(16);
  });

  describe.each(PRESET_THEMES.map((t) => [t.name, t] as const))('%s', (_name, theme) => {
    const derived = deriveReadableTokens(theme.colors);

    it.each(
      TEXT_TOKENS.flatMap((token) =>
        token.on.map((bg) => [token.label, bg, token, bg] as const)
      )
    )('%s on %s meets AA', (_l, _b, token, bg) => {
      const fg = token.resolve(theme.colors, derived);
      const ratio = contrastRatioChannels(fg, theme.colors[bg]);
      expect(
        ratio,
        `${theme.name}: ${token.label} (${fg}) on ${bg} (${theme.colors[bg]}) = ${ratio.toFixed(2)}:1`
      ).toBeGreaterThanOrEqual(token.threshold);
    });

    // Button labels sit on the accent fill, not on a page background
    it('accent button label meets AA against the accent fill', () => {
      const accentText = derived['--rgb-accent-text'];
      const ratio = contrastRatioChannels(accentText, theme.colors.accent);
      expect(
        ratio,
        `${theme.name}: accentText (${accentText}) on accent (${theme.colors.accent}) = ${ratio.toFixed(2)}:1`
      ).toBeGreaterThanOrEqual(AA_TEXT);
    });

    // Light text on Shadow Realm's lighter hover fell to 3.5:1.
    it('accent button label meets AA on the hovered fill', () => {
      const label = derived['--rgb-accent-text'];
      const hovered = derived['--rgb-accent-hover'];
      const ratio = contrastRatioChannels(label, hovered);
      expect(ratio, `${theme.name}: accent-text (${label}) on accent-hover (${hovered}) = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_TEXT);
    });

    // White on the brand fill fell to 2.7:1 in Obsidian Night, so a label on
    // brand is derived as the accent button's is: white where it reads.
    it('brand button label meets AA against the brand fill', () => {
      const label = derived['--rgb-brand-text'];
      const ratio = contrastRatioChannels(label, theme.colors.brand);
      expect(ratio, `${theme.name}: brand-text (${label}) on brand (${theme.colors.brand}) = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_TEXT);
    });

    // Brand buttons hover to brand-hover, the fill moved away from its label.
    it('brand button label meets AA on the hovered fill', () => {
      const label = derived['--rgb-brand-text'];
      const hovered = derived['--rgb-brand-hover'];
      const ratio = contrastRatioChannels(label, hovered);
      expect(ratio, `${theme.name}: brand-text (${label}) on brand-hover (${hovered}) = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(contrastRatioChannels(label, theme.colors.brand));
    });

    // The danger button was red-500 under white, 3.8:1 in every theme. Its
    // fill is the theme's danger colour, darkened until white reads on it.
    it('danger button fill takes a white label at AA', () => {
      const fill = derived['--rgb-danger-fill'];
      const ratio = contrastRatioChannels('255 255 255', fill);
      expect(ratio, `${theme.name}: white on danger-fill (${fill}) = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_TEXT);
    });

    // A filter that dimmed the whole button took the label to 4.35:1.
    it('danger button label reads as well on the hovered fill', () => {
      const [fill, hovered] = [derived['--rgb-danger-fill'], derived['--rgb-danger-hover']];
      expect(contrastRatioChannels('255 255 255', hovered)).toBeGreaterThan(contrastRatioChannels('255 255 255', fill));
    });

    // Every page runs to a fifth of the accent in its far corner, where muted
    // text was 4.44:1 in Parchment Classic.
    it.each(TEXT_TOKENS.map((token) => [token.label, token] as const))('%s meets AA where the page ends', (_label, token) => {
      expect(contrastRatioChannels(token.resolve(theme.colors, derived), pageEnd(theme.colors))).toBeGreaterThanOrEqual(token.threshold);
    });
  });
});

// Text sits on tints too: a chip or panel is its colour at 10 to 15% with the
// -ink text on it (the alert and badge classes, and the sheets), and an inset
// panel or a hovered row is a wash of the ink at 5 to 10%. Text derived only
// against plain paper fell to about 3.5:1 there in the dark themes.
const STATES = [
  ['danger-ink', (c: ThemeColors) => c.danger],
  ['spirit-ink', (c: ThemeColors) => c.spirit],
  ['accent-ink', (c: ThemeColors) => c.accent],
  ['brand-ink', (c: ThemeColors) => c.brand],
  ['success-ink', (_c: ThemeColors, d: Record<string, string>) => d['--rgb-success']],
  ['warning-ink', (_c: ThemeColors, d: Record<string, string>) => d['--rgb-warning']],
  ['info-ink', (_c: ThemeColors, d: Record<string, string>) => d['--rgb-info']],
  ['token-friendly-ink', (_c: ThemeColors, d: Record<string, string>) => d['--rgb-token-friendly']],
  ['token-hostile-ink', (_c: ThemeColors, d: Record<string, string>) => d['--rgb-token-hostile']],
  ['token-neutral-ink', (_c: ThemeColors, d: Record<string, string>) => d['--rgb-token-neutral']],
  ['token-player-ink', (_c: ThemeColors, d: Record<string, string>) => d['--rgb-token-player']],
  ['token-object-ink', (_c: ThemeColors, d: Record<string, string>) => d['--rgb-token-object']],
] as const;

describe('text on tints', () => {
  describe.each(PRESET_THEMES.map((t) => [t.name, t] as const))('%s', (_name, theme) => {
    const derived = deriveReadableTokens(theme.colors);

    // 15% for a chip or panel; 30% for the hovers that deepen one (bg-x/25
    // and bg-x/30), where the text fell to 3.4 to 4.2:1.
    it.each(STATES.flatMap(([token, fill]) => BACKGROUNDS.flatMap((bg) => [15, 30].map((pct) => [token, pct, bg, fill] as const))))(
      '%s on its %i%% tint over %s meets AA',
      (token, pct, bg, fill) => {
        const back = over(fill(theme.colors, derived), theme.colors[bg], pct / 100);
        const ratio = contrastRatioChannels(derived[`--rgb-${token}`], back);
        expect(ratio, `${theme.name}: ${token} on ${back} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_TEXT);
      }
    );

    it.each([
      ['ink-muted', derived['--rgb-ink-muted']],
      ['ink-secondary', derived['--rgb-ink-secondary'] ?? theme.colors.inkSecondary],
    ] as const)('%s on a 10%% ink wash over paper and surface meets AA', (token, fg) => {
      for (const bg of ['paper', 'bgSurface'] as const) {
        const back = over(theme.colors.ink, theme.colors[bg], 0.1);
        const ratio = contrastRatioChannels(fg, back);
        expect(ratio, `${theme.name}: ${token} on ${back} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_TEXT);
      }
    });
  });
});

describe('derived tokens never weaken an authored color', () => {
  it.each(PRESET_THEMES.map((t) => [t.name, t] as const))('%s', (_name, theme) => {
    const derived = deriveReadableTokens(theme.colors);
    // inkMuted is clamped, so it may change — but only ever to improve contrast
    const before = contrastRatioChannels(theme.colors.inkMuted, theme.colors.bgBase);
    const after = contrastRatioChannels(derived['--rgb-ink-muted'], theme.colors.bgBase);
    expect(after).toBeGreaterThanOrEqual(Math.min(before, AA_LARGE));
  });
});

// The dice log dims a die that a counting roll did not count with ink-muted,
// and no opacity, so it stays readable text: on a roll's entry (the surface
// at 30%, or the brand at 10% for your own roll) over the panel (the surface
// at 50%) over the page, the paper or the surface.
describe("the dice log's dimmed die", () => {
  it.each(PRESET_THEMES.map((t) => [t.name, t] as const))('%s', (_name, theme) => {
    const derived = deriveReadableTokens(theme.colors);
    for (const page of BACKGROUNDS) {
      const panel = over(theme.colors.bgSurface, theme.colors[page], 0.5);
      for (const entry of [over(theme.colors.bgSurface, panel, 0.3), over(theme.colors.brand, panel, 0.1)]) {
        const ratio = contrastRatioChannels(derived['--rgb-ink-muted'], entry);
        expect(ratio, `${theme.name}: ink-muted on ${entry} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_TEXT);
      }
    }
  });
});

// A panel of glass lies on the page or, in a drawer or a window, on the
// paper. A wash of white over a dark theme's paper left the muted text at
// 4.2:1, and a badge there at 3.6:1.
describe('text in a glass panel', () => {
  /** The panel as it is drawn over `background`. */
  const glassOver = (derived: Record<string, string>, background: string) => {
    const [channels, part] = derived['--rgb-glass'].split(' / ');
    return over(channels, background, part ? parseFloat(part) / 100 : 1);
  };

  describe.each(PRESET_THEMES.map((t) => [t.name, t] as const))('%s', (_name, theme) => {
    const derived = deriveReadableTokens(theme.colors);
    const panels = BACKGROUNDS.map((bg) => [bg, glassOver(derived, theme.colors[bg])] as const);

    it.each(TEXT_TOKENS.map((token) => [token.label, token] as const))('%s meets AA in it, on the page and on the paper', (label, token) => {
      const fg = token.resolve(theme.colors, derived);
      for (const [bg, panel] of panels) {
        const ratio = contrastRatioChannels(fg, panel);
        expect(ratio, `${theme.name}: ${label} in a glass panel over ${bg} (${panel}) = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(token.threshold);
      }
    });

    it.each(STATES)('%s meets AA on its tint in it', (token, fill) => {
      for (const [bg, panel] of panels) {
        for (const part of [0.15, 0.3]) {
          const back = over(fill(theme.colors, derived), panel, part);
          const ratio = contrastRatioChannels(derived[`--rgb-${token}`], back);
          expect(ratio, `${theme.name}: ${token} on its tint in a glass panel over ${bg} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_TEXT);
        }
      }
    });

    it.each(['--rgb-ink-secondary', '--rgb-ink-muted'])('%s meets AA on a wash of the ink in it', (token) => {
      for (const [bg, panel] of panels) {
        const ratio = contrastRatioChannels(derived[token], over(theme.colors.ink, panel, 0.1));
        expect(ratio, `${theme.name}: ${token} on a wash in a glass panel over ${bg} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_TEXT);
      }
    });
  });

  it('is the paper in a custom theme with light text, and a wash of white in one with dark text', () => {
    const custom = (background: string, text: string) => buildCustomThemeColors({ primary: '120 160 120', accent: '200 150 90', background, text });
    const night = custom('25 25 30', '230 230 230');
    expect(deriveReadableTokens(night)['--rgb-glass']).toBe(night.paper);
    expect(deriveReadableTokens(custom('240 238 230', '40 40 40'))['--rgb-glass']).toBe('255 255 255 / 10%');
  });
});

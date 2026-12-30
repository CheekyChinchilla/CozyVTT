/**
 * CozyVTT Theme Definitions
 *
 * Each theme defines RGB channel triplets (e.g. "74 93 78") for every CSS
 * variable consumed by Tailwind, set on the page as --rgb-x. The @theme block in
 * index.css gives Tailwind each one as --color-x: rgb(var(--rgb-x)).
 *
 * Readability contract: every theme meets WCAG AA contrast (≥4.5:1) between
 * text colors and the backgrounds they are rendered on. This is enforced, not
 * assumed — see utils/__tests__/themes.contrast.test.ts, which fails the build
 * on any violation.
 *
 * Colors that exist to be *fills* (accent, spirit, danger, and the state hues)
 * get a derived `-ink` variant for use as text; see deriveReadableTokens.
 * Authored values that already pass are never modified.
 */

import { TOKEN_HUES } from './utils/tokenColours';
import { AA_TEXT, ensureReadableChannels, ensureReadableOnAll, faintestOver, over, parseRgb, readableTextOn, relativeLuminance } from './utils/color';

export interface ThemeColors {
  brand: string;
  brandDark: string;
  accent: string;
  accentHover: string;
  accentText: string;
  bgBase: string;
  bgSurface: string;
  bgSurfaceLight: string;
  bgSurfaceDark: string;
  ink: string;
  inkSecondary: string;
  inkMuted: string;
  paper: string;
  danger: string;
  spirit: string;
}

export interface ThemeDefinition {
  id: string;
  name: string;
  description: string;
  colors: ThemeColors;
  category: 'warm' | 'cool' | 'dark' | 'neutral' | 'vibrant';
}

export interface FontOption {
  id: string;
  name: string;
  heading: string;
  body: string;
  mono: string;
}

// ────────────────────────────────────────────────────
// Preset Themes
// ────────────────────────────────────────────────────

export const PRESET_THEMES: ThemeDefinition[] = [
  // ── WARM ──
  {
    id: 'cozy-default',
    name: 'Cozy Default',
    description: 'The original warm, earthy CozyVTT palette',
    category: 'warm',
    colors: {
      brand: '74 93 78',
      brandDark: '44 62 47',
      accent: '212 165 116',
      accentHover: '232 158 91',
      accentText: '44 62 47',
      bgBase: '255 249 230',
      bgSurface: '244 236 216',
      bgSurfaceLight: '251 247 238',
      bgSurfaceDark: '224 212 184',
      ink: '31 41 55',
      inkSecondary: '107 96 90',
      inkMuted: '107 114 128',
      paper: '254 254 254',
      danger: '192 57 43',
      spirit: '147 112 219',
    },
  },
  {
    id: 'autumn-hearth',
    name: 'Autumn Hearth',
    description: 'Warm oranges and deep browns, like a fireside tavern',
    category: 'warm',
    colors: {
      brand: '139 90 43',
      brandDark: '87 55 24',
      accent: '210 105 30',
      accentHover: '230 120 40',
      accentText: '45 25 10',
      bgBase: '255 248 240',
      bgSurface: '248 237 222',
      bgSurfaceLight: '252 245 236',
      bgSurfaceDark: '235 218 195',
      ink: '45 30 15',
      inkSecondary: '120 90 65',
      inkMuted: '140 115 90',
      paper: '255 253 250',
      danger: '180 45 30',
      spirit: '160 100 180',
    },
  },
  {
    id: 'desert-sand',
    name: 'Desert Sand',
    description: 'Sandy golds and terracotta for arid adventures',
    category: 'warm',
    colors: {
      brand: '163 110 60',
      brandDark: '110 70 35',
      accent: '205 150 75',
      accentHover: '220 165 85',
      accentText: '55 35 15',
      bgBase: '252 245 232',
      bgSurface: '243 233 215',
      bgSurfaceLight: '249 242 228',
      bgSurfaceDark: '230 216 192',
      ink: '50 35 20',
      inkSecondary: '115 90 65',
      inkMuted: '145 125 100',
      paper: '255 252 247',
      danger: '185 55 35',
      spirit: '140 120 190',
    },
  },
  {
    id: 'rose-garden',
    name: 'Rose Garden',
    description: 'Soft pinks and muted rose tones for a romantic feel',
    category: 'warm',
    colors: {
      brand: '155 75 95',
      brandDark: '110 45 65',
      accent: '210 140 155',
      accentHover: '225 155 170',
      accentText: '55 20 35',
      bgBase: '255 245 248',
      bgSurface: '248 234 238',
      bgSurfaceLight: '252 242 245',
      bgSurfaceDark: '238 218 224',
      ink: '50 25 35',
      inkSecondary: '120 85 95',
      inkMuted: '150 115 125',
      paper: '255 252 253',
      danger: '190 50 50',
      spirit: '150 100 200',
    },
  },

  // ── COOL ──
  {
    id: 'ocean-depths',
    name: 'Ocean Depths',
    description: 'Deep blues and teals for seafaring campaigns',
    category: 'cool',
    colors: {
      brand: '45 100 130',
      brandDark: '25 65 90',
      accent: '100 180 200',
      accentHover: '120 200 220',
      accentText: '10 40 55',
      bgBase: '238 248 255',
      bgSurface: '225 240 250',
      bgSurfaceLight: '235 246 253',
      bgSurfaceDark: '205 225 240',
      ink: '15 30 50',
      inkSecondary: '65 90 115',
      inkMuted: '90 115 140',
      paper: '250 253 255',
      danger: '200 55 45',
      spirit: '100 140 220',
    },
  },
  {
    id: 'northern-frost',
    name: 'Northern Frost',
    description: 'Icy blues and silver for frozen tundra settings',
    category: 'cool',
    colors: {
      brand: '70 110 145',
      brandDark: '40 70 100',
      accent: '150 190 215',
      accentHover: '170 205 225',
      accentText: '20 40 60',
      bgBase: '242 248 252',
      bgSurface: '232 240 248',
      bgSurfaceLight: '240 246 251',
      bgSurfaceDark: '215 228 240',
      ink: '20 35 55',
      inkSecondary: '75 100 125',
      inkMuted: '105 125 150',
      paper: '252 254 255',
      danger: '195 55 50',
      spirit: '120 130 210',
    },
  },
  {
    id: 'enchanted-forest',
    name: 'Enchanted Forest',
    description: 'Deep greens and moss for woodland adventures',
    category: 'cool',
    colors: {
      brand: '50 105 70',
      brandDark: '28 65 42',
      accent: '130 190 110',
      accentHover: '150 210 125',
      accentText: '15 45 25',
      bgBase: '242 252 244',
      bgSurface: '230 245 233',
      bgSurfaceLight: '238 250 240',
      bgSurfaceDark: '210 232 215',
      ink: '18 40 25',
      inkSecondary: '65 100 75',
      inkMuted: '95 125 100',
      paper: '250 255 251',
      danger: '190 50 40',
      spirit: '130 110 200',
    },
  },
  {
    id: 'twilight-vale',
    name: 'Twilight Vale',
    description: 'Purples and lavender for mystical, fey-touched realms',
    category: 'cool',
    colors: {
      brand: '100 75 140',
      brandDark: '65 45 100',
      accent: '170 140 200',
      accentHover: '190 155 215',
      accentText: '30 18 50',
      bgBase: '248 244 255',
      bgSurface: '240 234 250',
      bgSurfaceLight: '246 242 253',
      bgSurfaceDark: '225 218 240',
      ink: '30 20 50',
      inkSecondary: '90 75 115',
      inkMuted: '120 105 145',
      paper: '253 251 255',
      danger: '195 50 45',
      spirit: '140 100 220',
    },
  },

  // ── DARK ──
  {
    id: 'obsidian-night',
    name: 'Obsidian Night',
    description: 'Dark mode with warm amber accents',
    category: 'dark',
    colors: {
      brand: '180 155 100',
      brandDark: '210 180 120',
      accent: '212 165 116',
      accentHover: '232 180 130',
      accentText: '30 20 10',
      bgBase: '24 24 28',
      bgSurface: '32 32 38',
      bgSurfaceLight: '40 40 48',
      bgSurfaceDark: '18 18 22',
      ink: '230 225 215',
      inkSecondary: '170 160 145',
      inkMuted: '130 125 115',
      paper: '45 45 52',
      danger: '220 75 65',
      spirit: '160 130 230',
    },
  },
  {
    // TODO(ui): the brand colour, which draws the focus ring, has less than
    // 3:1 contrast against a lighter row of this theme (2.3 to 2.6:1 on a
    // character sheet's rows). It should be at least 3:1 on every surface.
    id: 'shadow-realm',
    name: 'Shadow Realm',
    description: 'Deep dark with crimson highlights for horror campaigns',
    category: 'dark',
    colors: {
      brand: '170 70 70',
      brandDark: '200 90 90',
      accent: '190 80 80',
      accentHover: '210 100 95',
      accentText: '255 230 230',
      bgBase: '20 18 22',
      bgSurface: '30 27 33',
      bgSurfaceLight: '38 35 42',
      bgSurfaceDark: '15 13 17',
      ink: '225 215 220',
      inkSecondary: '165 150 158',
      inkMuted: '125 115 120',
      paper: '42 38 45',
      danger: '220 65 55',
      spirit: '150 90 200',
    },
  },
  {
    id: 'deep-dungeon',
    name: 'Deep Dungeon',
    description: 'Dark stone grey with emerald green accents',
    category: 'dark',
    colors: {
      brand: '80 170 120',
      brandDark: '100 200 145',
      accent: '90 185 130',
      accentHover: '110 205 150',
      accentText: '10 35 20',
      bgBase: '22 25 28',
      bgSurface: '30 34 38',
      bgSurfaceLight: '38 42 48',
      bgSurfaceDark: '16 18 22',
      ink: '220 228 225',
      inkSecondary: '155 168 162',
      inkMuted: '115 128 122',
      paper: '40 45 50',
      danger: '215 70 60',
      spirit: '120 140 220',
    },
  },
  {
    id: 'midnight-court',
    name: 'Midnight Court',
    description: 'Royal dark blue with gold accents for noble intrigue',
    category: 'dark',
    colors: {
      brand: '160 145 90',
      brandDark: '195 175 110',
      accent: '185 165 95',
      accentHover: '205 185 110',
      accentText: '25 20 5',
      bgBase: '18 22 35',
      bgSurface: '25 30 48',
      bgSurfaceLight: '32 38 58',
      bgSurfaceDark: '12 15 25',
      ink: '220 225 235',
      inkSecondary: '155 162 180',
      inkMuted: '115 122 145',
      paper: '35 42 62',
      danger: '220 70 60',
      spirit: '140 120 220',
    },
  },

  // ── NEUTRAL ──
  {
    id: 'parchment-classic',
    name: 'Parchment Classic',
    description: 'Clean, traditional paper-and-ink aesthetic',
    category: 'neutral',
    colors: {
      brand: '85 85 85',
      brandDark: '50 50 50',
      accent: '160 130 90',
      accentHover: '180 148 105',
      accentText: '40 30 15',
      bgBase: '250 247 240',
      bgSurface: '242 238 228',
      bgSurfaceLight: '248 245 237',
      bgSurfaceDark: '228 222 210',
      ink: '35 35 35',
      inkSecondary: '100 95 88',
      inkMuted: '130 125 118',
      paper: '255 253 248',
      danger: '185 55 40',
      spirit: '130 110 180',
    },
  },
  {
    id: 'slate-modern',
    name: 'Slate Modern',
    description: 'Clean modern greys with blue-grey accent',
    category: 'neutral',
    colors: {
      brand: '70 85 105',
      brandDark: '40 55 75',
      accent: '120 150 180',
      accentHover: '140 170 200',
      accentText: '15 25 40',
      bgBase: '245 247 250',
      bgSurface: '235 238 242',
      bgSurfaceLight: '242 244 248',
      bgSurfaceDark: '220 225 232',
      ink: '25 30 40',
      inkSecondary: '80 90 105',
      inkMuted: '115 125 140',
      paper: '252 253 255',
      danger: '195 55 45',
      spirit: '110 120 200',
    },
  },

  // ── VIBRANT ──
  {
    id: 'dragonfire',
    name: 'Dragonfire',
    description: 'Bold reds and charcoal for high-energy combat',
    category: 'vibrant',
    colors: {
      brand: '170 55 50',
      brandDark: '120 35 30',
      accent: '230 140 50',
      accentHover: '245 160 65',
      accentText: '50 25 5',
      bgBase: '255 247 242',
      bgSurface: '250 238 230',
      bgSurfaceLight: '253 244 238',
      bgSurfaceDark: '240 225 215',
      ink: '40 25 22',
      inkSecondary: '115 85 78',
      inkMuted: '145 115 108',
      paper: '255 252 250',
      danger: '200 45 35',
      spirit: '150 100 190',
    },
  },
  {
    id: 'arcane-storm',
    name: 'Arcane Storm',
    description: 'Electric blues and violet for high-magic settings',
    category: 'vibrant',
    colors: {
      brand: '60 80 175',
      brandDark: '35 50 130',
      accent: '140 110 220',
      accentHover: '160 130 240',
      accentText: '15 10 45',
      bgBase: '242 244 255',
      bgSurface: '232 235 252',
      bgSurfaceLight: '240 242 254',
      bgSurfaceDark: '218 222 245',
      ink: '20 22 50',
      inkSecondary: '75 80 125',
      inkMuted: '105 110 150',
      paper: '250 251 255',
      danger: '200 55 50',
      spirit: '140 100 230',
    },
  },
];

// ────────────────────────────────────────────────────
// Font Options (open-source, served by this instance:
// src/assets/fonts/fonts.css declares every family named first below)
// ────────────────────────────────────────────────────

export const FONT_OPTIONS: FontOption[] = [
  {
    id: 'default',
    name: 'Default (Quicksand + Inter)',
    heading: "'Quicksand', 'Comfortaa', sans-serif",
    body: "'Inter', 'Open Sans', sans-serif",
    mono: "'JetBrains Mono', monospace",
  },
  {
    id: 'medieval',
    name: 'Medieval (MedievalSharp + Merriweather)',
    heading: "'MedievalSharp', cursive",
    body: "'Merriweather', serif",
    mono: "'JetBrains Mono', monospace",
  },
  {
    id: 'elegant',
    name: 'Elegant (Playfair Display + Lora)',
    heading: "'Playfair Display', serif",
    body: "'Lora', serif",
    mono: "'JetBrains Mono', monospace",
  },
  {
    id: 'modern',
    name: 'Modern (Poppins + Nunito)',
    heading: "'Poppins', sans-serif",
    body: "'Nunito', sans-serif",
    mono: "'Fira Code', monospace",
  },
  {
    id: 'handwritten',
    name: 'Handwritten (Caveat + Patrick Hand)',
    heading: "'Caveat', cursive",
    body: "'Patrick Hand', cursive",
    mono: "'JetBrains Mono', monospace",
  },
  {
    id: 'clean',
    name: 'Clean (Raleway + Source Sans 3)',
    heading: "'Raleway', sans-serif",
    body: "'Source Sans 3', sans-serif",
    mono: "'Source Code Pro', monospace",
  },
  {
    id: 'scholarly',
    name: 'Scholarly (Cinzel + EB Garamond)',
    heading: "'Cinzel', serif",
    body: "'EB Garamond', serif",
    mono: "'JetBrains Mono', monospace",
  },
  {
    id: 'gothic',
    name: 'Gothic (UnifrakturMaguntia + Crimson Text)',
    heading: "'UnifrakturMaguntia', cursive",
    body: "'Crimson Text', serif",
    mono: "'JetBrains Mono', monospace",
  },
];

// ────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────

export function getThemeById(id: string): ThemeDefinition | undefined {
  return PRESET_THEMES.find(t => t.id === id);
}

export function getFontById(id: string): FontOption | undefined {
  return FONT_OPTIONS.find(f => f.id === id);
}

export function hexToRgbChannels(hex: string): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.substring(0, 2), 16);
  const g = parseInt(clean.substring(2, 4), 16);
  const b = parseInt(clean.substring(4, 6), 16);
  return `${r} ${g} ${b}`;
}

/**
 * Canonical hues for states the palettes don't define. Each is adapted per
 * theme (see deriveReadableTokens) so a dark theme gets a lighter green rather
 * than one that disappears into the background.
 */
export const STATE_HUES = {
  success: '34 139 68',
  warning: '191 129 20',
  info: '37 99 190',
} as const;

/**
 * The lightest fill browsers give a text box of their own on a dark page
 * (`color-scheme: dark`). On a light page it is white.
 */
export const BROWSER_DARK_BOX = '59 59 59';

/**
 * What a page's background runs to in its bottom right corner: a fifth of the
 * accent over the page (`to-warm-amber/20`). Text stands on it at the end of
 * every page, and on a panel of clear glass over it.
 */
export const pageEnd = ({ accent, bgBase }: ThemeColors): string => over(accent, bgBase, 0.2);

/**
 * Tokens computed from a theme rather than authored in it.
 *
 * Two kinds live here:
 *   - `-ink` variants: readable text versions of colors that exist to be
 *     *fills* (accent, spirit, danger, and the state hues). The fill keeps its
 *     designed color; only text uses the ink.
 *   - a clamped `inkMuted`: authored values that already pass are returned
 *     unchanged, so this only moves the themes whose muted text is genuinely
 *     too faint.
 * With them are the few fills that depend on which way the text goes.
 */
export function deriveReadableTokens(colors: ThemeColors): Record<string, string> {
  const everywhere = [colors.bgBase, colors.bgSurface, colors.paper, pageEnd(colors)];
  const washed = (background: string) => over(colors.ink, background, 0.1);
  // Plain text sits in a card of any colour's tint as well, and on a wash of
  // the ink in one: a mark on a roll in the dice log, a count in a stat's card.
  const cards = [colors.brand, colors.accent, colors.spirit, colors.danger, ...Object.values(STATE_HUES)].flatMap((hue) => everywhere.map((bg) => over(hue, bg, 0.1)));
  // Coloured text also sits on its own colour's tint (a chip or panel at 10
  // to 15%: the alert and badge classes, deepened to 25 or 30% on hover), and
  // plain text on a wash of the ink (an inset panel or a hovered row at 5 to
  // 10%).
  const andItsTint = (fill: string) => [
    ...everywhere,
    ...everywhere.map((bg) => over(fill, bg, 0.15)),
    ...everywhere.map((bg) => over(fill, bg, 0.3)),
  ];
  const andInkWash = [...everywhere, ...cards].flatMap((bg) => [bg, washed(bg)]);
  const lightText = relativeLuminance(parseRgb(colors.ink)) > relativeLuminance(parseRgb(colors.paper));
  // A box with no fill of its own has the browser's.
  const muted = ensureReadableOnAll(colors.inkMuted, lightText ? [...andInkWash, BROWSER_DARK_BOX] : andInkWash);
  const brandText = ensureReadableChannels('255 255 255', colors.brand);
  const accentText = ensureReadableChannels(colors.accentText, colors.accent);
  const dangerFill = ensureReadableChannels(colors.danger, '255 255 255');

  return {
    '--rgb-ink-secondary': ensureReadableOnAll(colors.inkSecondary, andInkWash),
    '--rgb-ink-muted': muted,
    // Label on an accent-filled button. Authored values that already contrast
    // are kept; the rest are nudged until the label is legible.
    '--rgb-accent-text': accentText,
    // What an empty box shows in place of a value (index.css): the muted text
    // on the paper, as soft as reads in every box: on the page and its
    // surfaces, on an inset row of a sheet's paper, and in the browser's box.
    '--rgb-hint': faintestOver(muted, colors.paper, [
      ...everywhere, washed(colors.paper), over(colors.brand, colors.paper, 0.1), lightText ? BROWSER_DARK_BOX : '255 255 255',
    ], AA_TEXT),
    // The edge of a box to type in (field-edge in index.css): the ink on the
    // paper, as soft as shows on every ground a box stands on, a row marked in
    // the ink (`bg-ink/10`) or the accent (`bg-warm-amber/20`) among them, and
    // on the fill the browser gives a box with none.
    '--rgb-field-edge': faintestOver(colors.ink, colors.paper, [
      ...everywhere.flatMap((bg) => [bg, over(colors.ink, bg, 0.1), over(colors.accent, bg, 0.2)]),
      lightText ? BROWSER_DARK_BOX : '255 255 255',
    ]),
    // The accent button's hover, the theme's own where the label reads on it.
    '--rgb-accent-hover': ensureReadableChannels(colors.accentHover, accentText),
    // Label on a brand-filled button or tick: white where it reads, a shade
    // nudged from white where the brand is too light for it.
    '--rgb-brand-text': brandText,
    // The brand button's hover: the fill moved away from its label, darker
    // under a light label and lighter under a dark one, so it reads as well.
    '--rgb-brand-hover': over(relativeLuminance(parseRgb(brandText)) > 0.5 ? '0 0 0' : '255 255 255', colors.brand, 0.12),
    // The danger button's fill: the theme's danger colour, darkened until a
    // white label reads on it.
    '--rgb-danger-fill': dangerFill,
    // Its hover: the fill darkened under the label, which stays white.
    '--rgb-danger-hover': over('0 0 0', dangerFill, 0.12),
    // The glass panel's fill, over the page or the paper. Under dark text it
    // is a wash of white, which takes the page away from the text. Under
    // light text a wash of white brings the paper nearer to the text than the
    // text is worked out for, so the panel is the paper itself.
    '--rgb-glass': lightText ? colors.paper : '255 255 255 / 10%',
    // brand is a fill in ~290 places (buttons, borders) AND text in ~470.
    // The fill keeps the authored color; text uses this readable shade of it.
    '--rgb-brand-ink': ensureReadableOnAll(colors.brand, andItsTint(colors.brand)),
    '--rgb-accent-ink': ensureReadableOnAll(colors.accent, andItsTint(colors.accent)),
    '--rgb-spirit-ink': ensureReadableOnAll(colors.spirit, andItsTint(colors.spirit)),
    '--rgb-danger-ink': ensureReadableOnAll(colors.danger, andItsTint(colors.danger)),
    '--rgb-success': STATE_HUES.success,
    '--rgb-success-ink': ensureReadableOnAll(STATE_HUES.success, andItsTint(STATE_HUES.success)),
    '--rgb-warning': STATE_HUES.warning,
    '--rgb-warning-ink': ensureReadableOnAll(STATE_HUES.warning, andItsTint(STATE_HUES.warning)),
    '--rgb-info': STATE_HUES.info,
    // Temporary hit points are typed in it, in a box with no fill of its own.
    '--rgb-info-ink': ensureReadableOnAll(STATE_HUES.info, lightText ? [...andItsTint(STATE_HUES.info), BROWSER_DARK_BOX] : andItsTint(STATE_HUES.info)),
    // The map's token colours (utils/tokenColours.ts), fixed in every theme,
    // each with a readable shade for text in the panels.
    ...Object.fromEntries((['player', 'hostile', 'friendly', 'neutral', 'object'] as const).flatMap((kind) => [
      [`--rgb-token-${kind}`, TOKEN_HUES[kind]],
      [`--rgb-token-${kind}-ink`, ensureReadableOnAll(TOKEN_HUES[kind], andItsTint(TOKEN_HUES[kind]))],
    ])),
  };
}

/**
 * Every variable a theme sets on the page, by name: its own colours, then
 * those worked out from them. A worked-out value stands in for the theme's own
 * where both have the name, as the muted text's does.
 */
export function themeVariables(colors: ThemeColors): Record<string, string> {
  return {
    '--rgb-brand': colors.brand,
    '--rgb-brand-dark': colors.brandDark,
    '--rgb-accent': colors.accent,
    '--rgb-accent-hover': colors.accentHover,
    '--rgb-accent-text': colors.accentText,
    '--rgb-bg-base': colors.bgBase,
    '--rgb-bg-surface': colors.bgSurface,
    '--rgb-bg-surface-light': colors.bgSurfaceLight,
    '--rgb-bg-surface-dark': colors.bgSurfaceDark,
    '--rgb-ink': colors.ink,
    '--rgb-ink-secondary': colors.inkSecondary,
    '--rgb-ink-muted': colors.inkMuted,
    '--rgb-paper': colors.paper,
    '--rgb-danger': colors.danger,
    '--rgb-spirit': colors.spirit,
    ...deriveReadableTokens(colors),
  };
}

export function applyThemeColors(colors: ThemeColors): void {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(themeVariables(colors))) {
    root.style.setProperty(name, value);
  }

  // The browser draws its own controls (text boxes, checkboxes, a dropdown's
  // open list) for the scheme it is told; a dark paper is a dark theme,
  // custom ones included.
  root.style.colorScheme = relativeLuminance(parseRgb(colors.paper)) < 0.18 ? 'dark' : 'light';
}

/**
 * Every family is declared in the bundled font stylesheet, and the browser
 * downloads a family's files only once the page uses it, so switching fonts
 * is only a matter of the three variables.
 */
export function applyFont(font: FontOption): void {
  const root = document.documentElement;
  root.style.setProperty('--font-heading', font.heading);
  root.style.setProperty('--font-body', font.body);
  root.style.setProperty('--font-mono', font.mono);
}

export function buildCustomThemeColors(customColors: {
  primary: string;
  accent: string;
  background: string;
  text: string;
  danger?: string;
  spirit?: string;
}): ThemeColors {
  const bg = customColors.background;
  const bgRgb = bg.split(' ').map(Number);
  const isLight = (bgRgb[0] + bgRgb[1] + bgRgb[2]) / 3 > 128;

  const darken = (channels: string, amount: number) => {
    const [r, g, b] = channels.split(' ').map(Number);
    return `${Math.max(0, r - amount)} ${Math.max(0, g - amount)} ${Math.max(0, b - amount)}`;
  };

  const lighten = (channels: string, amount: number) => {
    const [r, g, b] = channels.split(' ').map(Number);
    return `${Math.min(255, r + amount)} ${Math.min(255, g + amount)} ${Math.min(255, b + amount)}`;
  };

  const surface = isLight ? darken(customColors.background, 12) : lighten(customColors.background, 8);
  const paper = isLight ? '254 254 254' : lighten(customColors.background, 20);
  const readableOn = [customColors.background, surface, paper];

  return {
    // Brand and ink are the user's choices, nudged only if they would be
    // unreadable on their own background — text the user cannot read is never
    // what they meant to pick
    brand: ensureReadableOnAll(customColors.primary, readableOn),
    brandDark: isLight ? darken(customColors.primary, 30) : lighten(customColors.primary, 30),
    accent: customColors.accent,
    accentHover: lighten(customColors.accent, 20),
    // Label on an accent-filled button
    accentText: readableTextOn(customColors.accent),
    bgBase: customColors.background,
    bgSurface: surface,
    bgSurfaceLight: isLight ? darken(customColors.background, 5) : lighten(customColors.background, 12),
    bgSurfaceDark: isLight ? darken(customColors.background, 25) : darken(customColors.background, 6),
    ink: ensureReadableOnAll(customColors.text, readableOn),
    inkSecondary: ensureReadableOnAll(
      isLight ? lighten(customColors.text, 60) : darken(customColors.text, 60),
      readableOn
    ),
    inkMuted: ensureReadableOnAll(
      isLight ? lighten(customColors.text, 90) : darken(customColors.text, 90),
      readableOn
    ),
    paper,
    danger: customColors.danger || '192 57 43',
    spirit: customColors.spirit || '147 112 219',
  };
}

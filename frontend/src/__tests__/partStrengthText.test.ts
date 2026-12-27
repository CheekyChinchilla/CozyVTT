/**
 * Words are drawn in the whole of their colour. The themes keep every text
 * colour readable on what it stands on (themes.contrast.test.ts), at 4.5:1 or
 * more; part of one, such as text-stone-gray/60 or an opacity over it, falls
 * to 3:1 and less at the size of a hint. What may stay pale is listed here,
 * with why.
 */

import { describe, it, expect } from 'vitest';

const sources = import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/__tests__/**', '!/src/test/**'], { query: '?raw', import: 'default', eager: true });

/** A text or placeholder colour in part, whatever it is for (hover:, dark:); not a size with its line height, such as text-sm/6. */
const PART_COLOUR = /(?:[\w-]+:)*\b(?:text|placeholder)-(?!(?:xs|sm|base|lg|\d?xl)\/)[a-z][a-z0-9-]*\/(?:\d+|\[[^\]]+\])/g;

const MAY_BE_PALE: { why: string; at: Record<string, string[]> }[] = [
  {
    why: 'The large picture over the words of a page, an empty list or a drop box, which say all it does.',
    at: {
      'components/assets/AssetUploadModal.tsx': ['text-stone-gray/40'],
      'components/campaign/CampaignImportDialog.tsx': ['text-brand-ink/50'],
      'components/campaign/ChatPanel.tsx': ['text-brand-ink/30'],
      'components/campaign/CreatureLibrary.tsx': ['text-brand-ink/30'],
      'components/campaign/DiceRoller.tsx': ['text-ink-muted/40'],
      'components/campaign/MapCanvas.tsx': ['text-brand-ink/30'],
      'components/campaign/MapManager.tsx': ['text-stone-gray/25'],
      'components/campaign/PersonalNotes.tsx': ['text-warm-gray/40'],
      'components/campaign/TokenTemplateLibrary.tsx': ['text-brand-ink/30'],
      'pages/AssetLibraryPage.tsx': ['text-stone-gray/30'],
      'pages/DashboardPage.tsx': ['text-accent-ink/60', 'text-brand-ink/60', 'text-brand-ink/40'],
      'pages/DocumentsPage.tsx': ['text-brand-ink/50'],
      'pages/auth/ChangePasswordPage.tsx': ['text-brand-ink/70'],
      'pages/auth/ForgotPasswordPage.tsx': ['text-brand-ink/70', 'text-brand-ink/70'],
      'pages/auth/ResetPasswordPage.tsx': ['text-brand-ink/70'],
    },
  },
  {
    why: 'The figure in the place of a picture not there, beside the name of what it is of.',
    at: {
      'components/campaign/InvitePlayerModal.tsx': ['text-brand-ink/60'],
      'components/campaign/MapManager.tsx': ['text-stone-gray/30'],
      'components/campaign/TokenManager.tsx': ['text-stone-gray/30'],
      'components/campaign/TokenTemplateLibrary.tsx': ['text-stone-gray/40'],
      'components/character-sheets/fantasy-d20/FantasyD20CharacterEditor.tsx': ['text-white/40'],
      'components/character-sheets/fifth-edition/FifthEditionCharacterEditor.tsx': ['text-white/40'],
      'components/character-sheets/fifth-edition/FifthEditionCharacterView.tsx': ['text-white/40'],
      'components/character-sheets/flexible/FlexibleCharacterSheetEdit.tsx': ['text-brand-ink/40'],
      'components/character-sheets/horror-d100/HorrorD100CharacterEditor.tsx': ['text-white/60'],
      'components/character-sheets/horror-d100/HorrorD100CharacterView.tsx': ['text-white/40'],
      'components/character-sheets/package/PackageSheetEditor.tsx': ['text-brand-ink/40'],
      'pages/AdminPage.tsx': ['text-stone-gray/60', 'text-stone-gray/40'],
      'pages/CharacterTemplatesPage.tsx': ['text-brand-ink/40'],
      'pages/ProfilePage.tsx': ['text-brand-ink/60'],
    },
  },
  {
    why: 'A control that cannot be used now.',
    at: {
      'components/campaign/MapManager.tsx': ['text-brand-ink/50', 'text-info-ink/60', 'text-danger-ink/40'],
      'components/campaign/npc-stat-blocks/ProficiencyEditor.tsx': ['text-ink-muted/40'],
    },
  },
  {
    why: "The name an empty box on a sheet's header shows, softer than what is typed there; themeColor.test.ts holds it to 4.5:1 on any header.",
    at: {
      'utils/themeColor.ts': ['placeholder-current/80', 'placeholder-current/80'],
    },
  },
];

const inPart = (source: string): string[] => source.match(PART_COLOUR) ?? [];

describe('a text colour in part', () => {
  it('is on no words, and on nothing else but what is listed', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(300);
    const found = Object.entries(sources).flatMap(([file, source]) => inPart(source).map((part) => `${file.replace('/src/', '')} ${part}`));
    const listed = MAY_BE_PALE.flatMap(({ at }) => Object.entries(at).flatMap(([file, parts]) => parts.map((part) => `${file} ${part}`)));
    expect(found.sort()).toEqual(listed.sort());
  });

  it('is found by that check wherever it is written', () => {
    expect(inPart(`<p className="mt-1 text-xs text-stone-gray/60">`)).toEqual(['text-stone-gray/60']);
    expect(inPart("className={`p-1 ${on ? 'text-ink' : 'text-ink-muted/[.35]'} sm:hover:text-brand-ink/80`}")).toEqual(['text-ink-muted/[.35]', 'sm:hover:text-brand-ink/80']);
    expect(inPart('placeholder:text-white/50 placeholder-stone-gray/50')).toEqual(['placeholder:text-white/50', 'placeholder-stone-gray/50']);
    expect(inPart('text-sm/6 text-2xl/8 text-stone-gray bg-brand/10 border-ink/20 context/40')).toEqual([]);
  });
});

/** An element and its className, written out or as a template; what a template chooses by code is left out. */
const ELEMENT = /<([a-z][a-z0-9]*)\b(?:(?!<[A-Za-z/]|\/>)[\s\S])*?\bclassName=(?:"([^"]*)"|\{`([^`]*)`\})/g;
const HOLDS_WORDS = /^(?:a|dd|div|dt|em|h[1-6]|label|legend|li|p|pre|span|strong|td|th|ul)$/;

/** The elements of `source` that hold words and always wear an opacity. One worn for a time, as a control that is off or a message on its way, is chosen by code. */
const alwaysFaded = (source: string): string[] =>
  [...source.matchAll(ELEMENT)].flatMap(([, tag, written, template]) => {
    const classes = (written ?? template.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, ' ')).split(/\s+/);
    return HOLDS_WORDS.test(tag) ? classes.filter((name) => /^opacity-(?!(?:0|100)$)/.test(name)).map((name) => `${tag} ${name}`) : [];
  });

describe('an opacity', () => {
  it('is never always over words', () => {
    expect(Object.entries(sources).flatMap(([file, source]) => alwaysFaded(source).map((found) => `${file.replace('/src/', '')} ${found}`))).toEqual([]);
  });

  it('is found by that check on an element with words', () => {
    expect(alwaysFaded('<p className="text-xs opacity-60">')).toEqual(['p opacity-60']);
    expect(alwaysFaded('<span onClick={() => go(1)} className={`mt-1 ${on ? "a" : "b"} opacity-[.7]`}>')).toEqual(['span opacity-[.7]']);
    expect(alwaysFaded('<label className={`flex ${off ? "opacity-40" : ""}`}><Music className="opacity-30" /><p className="opacity-0 hover:opacity-60 opacity-100">')).toEqual([]);
    expect(alwaysFaded('<svg className="opacity-40"><circle className="opacity-25" /></svg>')).toEqual([]);
  });
});

// The dark tool panels over the map keep fixed greys, whatever the theme.
// stone-400 is the dimmest for a hint there; stone-500 is 2.3:1 over a pale
// map. The darkest greys are for words on an amber button.
it('a hint in the dark tool panels is no dimmer than text-stone-400', () => {
  const dimmer = Object.entries(sources).flatMap(([file, source]) => (source.match(/\btext-stone-[5-7]00\b/g) ?? []).map((found) => `${file.replace('/src/', '')} ${found}`));
  expect(dimmer).toEqual([]);
});

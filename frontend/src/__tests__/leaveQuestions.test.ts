/**
 * A window or form that asks before what was typed in it is lost asks on
 * every way out: the browser's Back, the page's own ways out and a reload
 * too, through hooks/useLeaveGuard.ts. One that asked only on Cancel and
 * Escape lost the text on the others.
 *
 * So does whatever shows a secret once. Each offers a button that copies it,
 * so a file that copies anything holds the page or is listed with its reason.
 */

import { it, expect } from 'vitest';

const sources = import.meta.glob<string>(['/src/**/*.tsx', '/src/**/*.ts', '!/src/**/__tests__/**', '!/src/test/**'], {
  query: '?raw', import: 'default', eager: true,
});

/** Questions about something stored, or asked for a hook that holds the page. */
const ASKS_OTHERWISE: Record<string, string> = {
  '/src/components/character-sheets/package/RetiredValues.tsx': 'deletes a value the server keeps',
  '/src/components/character/DiscardSheetChanges.tsx': 'the question alone; whoever shows it holds the page',
  '/src/components/character-sheets/useSheetMode.tsx': 'tells whoever shows the sheet what is unsaved (onDirtyChange), who holds the page',
  '/src/components/campaign/PaintQuestions.tsx': 'the questions alone; map/paint/usePaintGuards.ts holds the page',
};

const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
const asks = (source: string) =>
  /<ConfirmDialog\b/.test(source) && /\btitle="(?:Discard|Unsaved)\b/.test(source) || /<DiscardSheetChanges\b/.test(source);

it('holds the page wherever closing asks before typed work is lost', () => {
  const asking = Object.entries(sources).filter(([, source]) => asks(code(source))).map(([file]) => file);
  expect(asking).toEqual(expect.arrayContaining([
    '/src/components/documents/DocumentReader.tsx', '/src/components/campaign/libraryFormUnsaved.tsx',
    '/src/components/character/CharacterSheetEditorModal.tsx', ...Object.keys(ASKS_OTHERWISE),
  ]));
  expect(asking.filter((file) => !(file in ASKS_OTHERWISE) && !/\buseLeave(?:Question|Guard)\(/.test(code(sources[file])))).toEqual([]);
});

/** Files that copy what can be shown again, with the reason. */
const SHOWN_AGAIN: Record<string, string> = {};

it('holds the page wherever a secret is shown once', () => {
  const copying = Object.entries(sources).filter(([file, source]) => file !== '/src/utils/clipboard.ts' && /\bcopyText\(|\bclipboard\.writeText\(/.test(code(source))).map(([file]) => file);
  expect(copying).toEqual(expect.arrayContaining([
    '/src/components/profile/ApiKeyReveal.tsx', '/src/components/profile/MFASection.tsx', '/src/pages/AdminPage.tsx', '/src/pages/MFASetupPage.tsx',
  ]));
  expect(copying.filter((file) => !(file in SHOWN_AGAIN) && !/<ShownOnceGuard\b|\buseShownOnce\(/.test(code(sources[file])))).toEqual([]);
});

it('asks before a reload in one place, and for notes, which save themselves', () => {
  const listening = Object.entries(sources).filter(([, source]) => /addEventListener\('beforeunload'/.test(code(source))).map(([file]) => file);
  expect(listening.sort()).toEqual(['/src/components/campaign/PersonalNotes.tsx', '/src/hooks/useLeaveGuard.ts']);
});

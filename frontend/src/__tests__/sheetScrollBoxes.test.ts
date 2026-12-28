/**
 * The boxes a character sheet scrolls in. A sheet holds text for a screen
 * reader alone and regions that wait empty, both taken out of the flow. In a
 * box that scrolls and is not positioned they are laid out from the page and
 * not cut off with the rest, so the page grew by the whole length of the
 * sheet, blank, under a tab with many fields.
 */

import { it, expect } from 'vitest';

const sources = import.meta.glob<string>([
  '/src/components/character-sheets/**/*.tsx', '/src/components/character/CharacterSheet*.tsx',
  '/src/components/admin/game-systems/PackagePreview.tsx', '!/src/**/__tests__/**',
], { query: '?raw', import: 'default', eager: true });

it('positions every box a sheet scrolls in, so what is out of the flow scrolls with it', () => {
  const boxes = Object.entries(sources).flatMap(([file, source]) =>
    [...source.matchAll(/className="([^"]*\boverflow-(?:y-)?auto\b[^"]*)"/g)].map(([, classes]) => ({ file, classes })));
  expect(boxes.map(({ file }) => file.split('/').pop())).toEqual(expect.arrayContaining([
    'HorrorD100CharacterEditor.tsx', 'CharacterSheetEditorModal.tsx', 'CharacterSheetViewerModal.tsx', 'PackagePreview.tsx',
  ]));
  expect(boxes.filter(({ classes }) => !/(?:^|\s)(?:relative|absolute|fixed|sticky)(?:\s|$)/.test(classes))).toEqual([]);
});

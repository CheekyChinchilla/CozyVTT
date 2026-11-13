/**
 * The whole sheet of each game system, as the character page draws it: one
 * for every system, each loaded when first drawn, and the Flexible sheet for
 * a character with no system.
 *
 * Apart from registry.ts so that asking a system's entry loads no sheet, and
 * apart from sheetWindows.tsx so that the character page loads the sheet of
 * one system and not of all.
 */

import { lazy, type ComponentType } from 'react';
import { GameSystem } from '@/types/gameSystem';
import type { CharacterSheetProps } from '@/components/character-sheets/types';
import { FlexibleCharacterSheet } from '@/components/character-sheets/FlexibleCharacterSheet';

const SHEET_PAGES: Readonly<Record<GameSystem, ComponentType<CharacterSheetProps>>> = {
  [GameSystem.FIFTH_EDITION]: lazy(() => import('@/components/character-sheets/fifth-edition/FifthEditionCharacterSheet')),
  [GameSystem.FANTASY_D20]: lazy(() => import('@/components/character-sheets/fantasy-d20/FantasyD20CharacterSheet')),
  [GameSystem.HORROR_D100]: lazy(() => import('@/components/character-sheets/horror-d100/HorrorD100CharacterSheet')),
};

/** The sheet of a system, or the Flexible sheet for none. */
export function sheetPage(system: GameSystem | null): ComponentType<CharacterSheetProps> {
  return system === null ? FlexibleCharacterSheet : SHEET_PAGES[system];
}

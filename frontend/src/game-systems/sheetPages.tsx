/**
 * The whole sheet of each game system, as the character page draws it: one
 * for every system, each loaded when first drawn, the Flexible sheet for a
 * character with no system, and the sheet of an installed package, laid out
 * by its definition, which the entry holds.
 *
 * Apart from registry.ts so that asking a system's entry loads no sheet, and
 * apart from sheetWindows.tsx so that the character page loads the sheet of
 * one system and not of all.
 */

import { createElement, lazy, type ComponentType, type ReactNode } from 'react';
import { GameSystem } from '@/types/gameSystem';
import type { CharacterSheetProps } from '@/components/character-sheets/types';
import type { DiscardRetired } from '@/components/character-sheets/package/RetiredValues';
import { FlexibleCharacterSheet } from '@/components/character-sheets/FlexibleCharacterSheet';
import type { SystemEntry } from './entry';

const SHEET_PAGES: Readonly<Record<GameSystem, ComponentType<CharacterSheetProps>>> = {
  [GameSystem.FIFTH_EDITION]: lazy(() => import('@/components/character-sheets/fifth-edition/FifthEditionCharacterSheet')),
  [GameSystem.FANTASY_D20]: lazy(() => import('@/components/character-sheets/fantasy-d20/FantasyD20CharacterSheet')),
  [GameSystem.HORROR_D100]: lazy(() => import('@/components/character-sheets/horror-d100/HorrorD100CharacterSheet')),
};

const PackageCharacterSheet = lazy(() => import('@/components/character-sheets/package/PackageCharacterSheet'));

/** What the character page hands a sheet. */
export interface SheetPageProps extends CharacterSheetProps {
  /**
   * Whether the reader is the GM of the character's campaign, from the
   * campaign role. Only an installed package's sheet reads it, to draw the
   * parts for the GM alone.
   */
  readerIsGm?: boolean;
  /** Discards a value an installed package's sheet keeps no longer on it; absent for a reader who may not. */
  onDiscardRetired?: DiscardRetired;
}

/**
 * The sheet of a character whose system's entry is `entry`: the system's
 * own, the Flexible one for none, and a package's laid out by its
 * definition, which the entry must hold.
 */
export function renderSheetPage(entry: SystemEntry, { readerIsGm = false, onDiscardRetired, ...props }: SheetPageProps): ReactNode {
  switch (entry.kind) {
    case 'builtIn': return createElement(SHEET_PAGES[entry.id], props);
    case 'none': return createElement(FlexibleCharacterSheet, props);
    case 'package': return <PackageCharacterSheet {...props} entry={entry} readerIsGm={readerIsGm} onDiscardRetired={onDiscardRetired} />;
  }
}

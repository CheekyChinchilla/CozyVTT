/**
 * Character Sheet Router
 * Routes to appropriate character sheet component based on game system
 * Uses lazy loading for code splitting and performance
 */

import React, { Suspense, createElement } from 'react';
import { CharacterSheetProps } from './types';
import { UnsupportedSystemSheet } from './UnsupportedSystemSheet';
import { CharacterSheetLoadingSpinner } from './LoadingSpinner';
import { CharacterSheetErrorBoundary } from './ErrorBoundary';
import { isBuiltInSystem } from '@/game-systems/registry';
import { sheetPage } from '@/game-systems/sheetPages';

export interface CharacterSheetRouterProps extends CharacterSheetProps {
  /**
   * Whether the sheet is a template's. Only the sheet of a system this build
   * does not know reads it, to name a template in its line.
   */
  isTemplate?: boolean;
}

/**
 * CharacterSheetRouter Component
 *
 * Routes to the appropriate character sheet based on character.gameSystem:
 * - a game system → its sheet, from game-systems/sheetPages.tsx
 * - null/undefined → FlexibleCharacterSheet (system-agnostic JSON editor)
 * - a code this build does not know → UnsupportedSystemSheet (read-only)
 *
 * Each game system's sheet is loaded only when needed (React.lazy() in
 * sheetPages.tsx), reducing initial bundle size.
 */
export const CharacterSheetRouter: React.FC<CharacterSheetRouterProps> = ({
  isTemplate = false,
  ...props
}) => {
  const { character } = props;

  // Render appropriate sheet based on game system
  const renderSheet = () => {
    const system = character.gameSystem;
    // No game system - use flexible JSON-based sheet
    if (system === null || system === undefined) return createElement(sheetPage(null), props);
    if (isBuiltInSystem(system)) return createElement(sheetPage(system), props);
    // A system CozyVTT no longer supports, or an installed package until the
    // page draws a package's sheet: its data, read-only.
    return <UnsupportedSystemSheet character={character} isTemplate={isTemplate} />;
  };

  return (
    <CharacterSheetErrorBoundary>
      <Suspense fallback={<CharacterSheetLoadingSpinner />}>
        {renderSheet()}
      </Suspense>
    </CharacterSheetErrorBoundary>
  );
};

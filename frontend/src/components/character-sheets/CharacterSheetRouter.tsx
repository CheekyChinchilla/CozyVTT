/**
 * Character Sheet Router
 * Routes to appropriate character sheet component based on game system
 * Uses lazy loading for code splitting and performance
 */

import React, { Suspense } from 'react';
import { InstalledSystemSheet } from './InstalledSystemSheet';
import { CharacterSheetLoadingSpinner } from './LoadingSpinner';
import { CharacterSheetErrorBoundary } from './ErrorBoundary';
import { NO_SYSTEM, isBuiltInSystem, systemEntry } from '@/game-systems/registry';
import { renderSheetPage, type SheetPageProps } from '@/game-systems/sheetPages';

export interface CharacterSheetRouterProps extends SheetPageProps {
  /**
   * Whether the sheet is a template's. Only a sheet shown read-only reads
   * it, to name a template in its line.
   */
  isTemplate?: boolean;
}

/**
 * CharacterSheetRouter Component
 *
 * Routes to the appropriate character sheet based on character.gameSystem:
 * - a game system CozyVTT ships → its sheet, from game-systems/sheetPages.tsx
 * - null/undefined → FlexibleCharacterSheet (system-agnostic JSON editor)
 * - an installed package → its sheet once its definition is held, a loading
 *   state before, and the data read-only when it cannot be had
 *   (InstalledSystemSheet)
 * - a code no package can have → UnsupportedSystemSheet (read-only)
 *
 * Each game system's sheet is loaded only when needed (React.lazy() in
 * sheetPages.tsx), reducing initial bundle size.
 */
export const CharacterSheetRouter: React.FC<CharacterSheetRouterProps> = ({
  isTemplate = false,
  ...props
}) => {
  const { character } = props;

  const renderSheet = () => {
    const system = character.gameSystem;
    // No game system - use flexible JSON-based sheet
    if (system === null || system === undefined) return renderSheetPage(NO_SYSTEM, props);
    if (isBuiltInSystem(system)) return renderSheetPage(systemEntry(system), props);
    return (
      <InstalledSystemSheet character={character} isTemplate={isTemplate}>
        {(entry) => renderSheetPage(entry, props)}
      </InstalledSystemSheet>
    );
  };

  return (
    <CharacterSheetErrorBoundary>
      <Suspense fallback={<CharacterSheetLoadingSpinner />}>
        {renderSheet()}
      </Suspense>
    </CharacterSheetErrorBoundary>
  );
};

/**
 * The sheet of a character or template whose game system is neither one
 * CozyVTT ships nor none: an installed package's, drawn by the host once
 * the page holds the package's definition (`children`), with a loading
 * state while it is fetched. Otherwise its data, read-only, under the line
 * that is true for why (UnsupportedSystemSheet): a value no package can
 * have, a package the server answered 404 for, or a definition the page
 * could not load or read, which can be fetched again. Nothing here saves.
 *
 * Once the sheet is drawn it stays drawn, from the definition it was drawn
 * with, while the page fetches a new one (the list named the package under
 * a new checksum): an editor open on it keeps what was typed.
 */

import { useState, type ReactNode } from 'react';
import type { Character } from '@/types';
import type { PackageSystemEntry } from '@/game-systems/entry';
import { canNamePackage } from '@/constants/game-systems';
import { useInstalledSystem } from '@/hooks/useInstalledSystem';
import { UnsupportedSystemSheet } from './UnsupportedSystemSheet';
import { CharacterSheetLoadingSpinner } from './LoadingSpinner';

interface InstalledSystemSheetProps {
  character: Character;
  /** Whether the sheet is a template's, which the line over a read-only sheet names as a template. */
  isTemplate?: boolean;
  /** Draws the sheet of the package, whose definition the entry holds. */
  children: (entry: PackageSystemEntry) => ReactNode;
}

export function InstalledSystemSheet({ character, isTemplate = false, children }: InstalledSystemSheetProps) {
  const id = character.gameSystem;
  if (!canNamePackage(id)) return <UnsupportedSystemSheet character={character} isTemplate={isTemplate} reason="retired" />;
  return (
    <PackageSheet key={id} id={id} character={character} isTemplate={isTemplate}>
      {children}
    </PackageSheet>
  );
}

interface PackageSheetProps extends InstalledSystemSheetProps {
  id: string;
}

function PackageSheet({ id, character, isTemplate, children }: PackageSheetProps) {
  const { entry, definitionMissing, definitionError, retryDefinition } = useInstalledSystem(id);
  const held = entry.kind === 'package' && entry.definition !== null ? entry : null;
  // The entry last drawn, kept while a new definition is fetched.
  const [drawn, setDrawn] = useState<PackageSystemEntry | null>(held);
  if (held !== null && held !== drawn) setDrawn(held);
  const shown = held ?? drawn;

  if (shown !== null) return <>{children(shown)}</>;
  if (definitionMissing) return <UnsupportedSystemSheet character={character} isTemplate={isTemplate} reason="notInstalled" />;
  if (definitionError) {
    return (
      <UnsupportedSystemSheet
        character={character}
        isTemplate={isTemplate}
        reason="unreadable"
        systemName={entry.kind === 'package' ? entry.label : null}
        onRetry={retryDefinition}
      />
    );
  }
  return <CharacterSheetLoadingSpinner />;
}

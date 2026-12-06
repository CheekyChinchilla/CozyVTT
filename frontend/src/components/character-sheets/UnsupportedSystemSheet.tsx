/**
 * The sheet of a character or a template the page cannot draw the sheet of
 * its game system for: the value of a system CozyVTT no longer supports, a
 * package this server has not installed or could not load, or a package
 * whose definition the page could not load or read. Its data is shown as a
 * Flexible sheet, read-only, under a line saying why
 * (`unsupportedSheetNotice`). Nothing here saves: the sheet has no Save, and
 * a character can still be exported and deleted, and a template deleted.
 *
 * A package's name is shown as text, never as markup.
 */

import { RefreshCw } from 'lucide-react';
import type { Character } from '../../types';
import { unsupportedSheetNotice, type UnsupportedSheetReason } from '../../constants/game-systems';
import Button from '../ui/Button';
import { FlexibleCharacterSheetView } from './flexible/FlexibleCharacterSheetView';

interface UnsupportedSystemSheetProps {
  character: Character;
  /** Whether the sheet is a template's, which its line names as a template. */
  isTemplate?: boolean;
  /** Why the sheet of its system is not drawn; a system an older version had when left out. */
  reason?: UnsupportedSheetReason;
  /** The package's name, where the page has it, for the line of a definition that could not be loaded. */
  systemName?: string | null;
  /** Fetches the definition again; offered only where it could not be loaded. */
  onRetry?: () => void;
}

export function UnsupportedSystemSheet({
  character,
  isTemplate = false,
  reason = 'retired',
  systemName = null,
  onRetry,
}: UnsupportedSystemSheetProps) {
  const retry = reason === 'unreadable' ? onRetry : undefined;
  return (
    <div className="space-y-4">
      <p role="note" className="bg-warning/10 border border-warning/30 rounded-lg p-4 text-sm text-ink wrap-anywhere">
        {unsupportedSheetNotice(reason, isTemplate, systemName)}
      </p>
      {retry && (
        <Button type="button" variant="secondary" size="sm" onClick={retry} className="flex items-center gap-2">
          <RefreshCw className="w-4 h-4" aria-hidden="true" />
          Try again
        </Button>
      )}
      {/* A package's sheet is not a Flexible one: only a system an older version had keeps that line. */}
      <FlexibleCharacterSheetView character={character} subtitle={reason === 'retired' ? undefined : 'Read-only'} />
    </div>
  );
}

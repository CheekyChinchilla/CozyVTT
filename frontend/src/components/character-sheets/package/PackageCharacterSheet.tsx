/**
 * The sheet of a character on an installed package, as the character page
 * draws it: the read-only view, and the editor once Edit is pressed or the
 * page opens it in edit mode, as every system's page sheet switches.
 */

import React, { useEffect, useEffectEvent, useState } from 'react';
import type { CharacterData } from '@/types';
import type { PackageSystemEntry } from '@/game-systems/entry';
import type { CharacterSheetProps } from '../types';
import type { DiscardRetired } from './RetiredValues';
import { PackageSheetView } from './PackageSheetView';
import { PackageSheetEditor } from './PackageSheetEditor';

export interface PackageCharacterSheetProps extends CharacterSheetProps {
  /** The entry of the character's game system, with its definition held. */
  entry: PackageSystemEntry;
  /** Whether the reader is the GM of the character's campaign, from the campaign role. */
  readerIsGm: boolean;
  /** Discards a value no longer on the sheet; absent for a reader who may not. */
  onDiscardRetired?: DiscardRetired;
}

export const PackageCharacterSheet: React.FC<PackageCharacterSheetProps> = ({
  mode,
  character,
  entry,
  onSave,
  onDirtyChange,
  onEditStart,
  allowTokenPicture,
  readerIsGm,
  onDiscardRetired,
}) => {
  const [currentMode, setCurrentMode] = useState<'view' | 'edit'>(mode);

  // Each time the editor opens, its form is made from the character passed now.
  const editStarted = useEffectEvent(() => onEditStart?.());
  useEffect(() => {
    if (currentMode === 'edit') editStarted();
  }, [currentMode]);

  const handleCancel = () => {
    // Discarding the edit leaves nothing outstanding for a host to warn about.
    onDirtyChange?.(false);
    setCurrentMode('view');
  };

  // Saving leaves edit mode only through the editor's onDone, so what was
  // typed while the save was in flight is not thrown away.
  const handleSave = async (data: CharacterData, showToast?: boolean, tokenImageUrl?: string) => {
    if (onSave) await onSave(data, showToast, tokenImageUrl);
  };

  if (currentMode === 'edit') {
    return (
      <PackageSheetEditor
        character={character}
        entry={entry}
        onSave={handleSave}
        onCancel={handleCancel}
        onDirtyChange={onDirtyChange}
        onDone={() => setCurrentMode('view')}
        allowTokenPicture={allowTokenPicture}
        readerIsGm={readerIsGm}
        onDiscardRetired={onDiscardRetired}
      />
    );
  }

  // The page is opened by those who may edit the character or template: its owner, its campaign's GM or a template's editor.
  return <PackageSheetView character={character} entry={entry} onEdit={() => setCurrentMode('edit')} readerIsGm={readerIsGm} showRetiredValues onDiscardRetired={onDiscardRetired} />;
};

export default PackageCharacterSheet;

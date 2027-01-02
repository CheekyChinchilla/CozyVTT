/**
 * The sheet of a character on an installed package, as the character page
 * draws it: the read-only view, and the editor once Edit is pressed or the
 * page opens it in edit mode, as every system's page sheet switches.
 */

import React from 'react';
import type { PackageSystemEntry } from '@/game-systems/entry';
import type { CharacterSheetProps } from '../types';
import { useSheetMode } from '../useSheetMode';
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

export const PackageCharacterSheet: React.FC<PackageCharacterSheetProps> = (props) => {
  const { character, entry, allowTokenPicture, readerIsGm, onDiscardRetired } = props;
  const { editing, edit, editRef, editor, question } = useSheetMode(props);

  // The page is opened by those who may edit the character or template: its owner, its campaign's GM or a template's editor.
  return (
    <>
      {editing
        ? <PackageSheetEditor character={character} entry={entry} {...editor} allowTokenPicture={allowTokenPicture} readerIsGm={readerIsGm} onDiscardRetired={onDiscardRetired} />
        : <PackageSheetView character={character} entry={entry} onEdit={edit} editRef={editRef} readerIsGm={readerIsGm} showRetiredValues onDiscardRetired={onDiscardRetired} />}
      {question}
    </>
  );
};

export default PackageCharacterSheet;

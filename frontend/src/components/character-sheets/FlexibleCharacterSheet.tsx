/**
 * Flexible Character Sheet
 *
 * Switches between the read-only view and the editor.
 */

import React from 'react';
import type { CharacterSheetProps } from './types';
import { useSheetMode } from './useSheetMode';
import { FlexibleCharacterSheetView } from './flexible/FlexibleCharacterSheetView';
import { FlexibleCharacterSheetEdit } from './flexible/FlexibleCharacterSheetEdit';

export const FlexibleCharacterSheet: React.FC<CharacterSheetProps> = (props) => {
  const { character, allowTokenPicture } = props;
  const { editing, edit, editRef, editor, question } = useSheetMode(props);

  return (
    <>
      {editing
        ? <FlexibleCharacterSheetEdit character={character} {...editor} allowTokenPicture={allowTokenPicture} />
        : <FlexibleCharacterSheetView character={character} onEdit={edit} editRef={editRef} />}
      {question}
    </>
  );
};

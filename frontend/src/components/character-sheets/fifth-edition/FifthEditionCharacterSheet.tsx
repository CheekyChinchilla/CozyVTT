/**
 * 5E Character Sheet
 *
 * Switches between the read-only view and the editor.
 */

import React from 'react';
import type { CharacterSheetProps } from '../types';
import { useSheetMode } from '../useSheetMode';
import { FifthEditionCharacterView } from './FifthEditionCharacterView';
import { FifthEditionCharacterEditor } from './FifthEditionCharacterEditor';

export const FifthEditionCharacterSheet: React.FC<CharacterSheetProps> = (props) => {
  const { character, allowTokenPicture } = props;
  const { editing, edit, editRef, editor, question } = useSheetMode(props);

  return (
    <>
      {editing
        ? <FifthEditionCharacterEditor character={character} {...editor} allowTokenPicture={allowTokenPicture} />
        : <FifthEditionCharacterView character={character} onEdit={edit} editRef={editRef} />}
      {question}
    </>
  );
};

export default FifthEditionCharacterSheet;

/**
 * Fantasy d20 Character Sheet
 *
 * Switches between the read-only view and the editor.
 */

import React from 'react';
import type { CharacterSheetProps } from '../types';
import { useSheetMode } from '../useSheetMode';
import FantasyD20CharacterView from './FantasyD20CharacterView';
import FantasyD20CharacterEditor from './FantasyD20CharacterEditor';

export const FantasyD20CharacterSheet: React.FC<CharacterSheetProps> = (props) => {
  const { character, allowTokenPicture } = props;
  const { editing, edit, editRef, editor, question } = useSheetMode(props);

  return (
    <>
      {editing
        ? <FantasyD20CharacterEditor character={character} {...editor} allowTokenPicture={allowTokenPicture} />
        : <FantasyD20CharacterView character={character} onEdit={edit} editRef={editRef} />}
      {question}
    </>
  );
};

export default FantasyD20CharacterSheet;

/**
 * Horror d100 Character Sheet
 *
 * Switches between the read-only view and the editor.
 */

import React from 'react';
import type { CharacterSheetProps } from '../types';
import { useSheetMode } from '../useSheetMode';
import { HorrorD100CharacterView } from './HorrorD100CharacterView';
import { HorrorD100CharacterEditor } from './HorrorD100CharacterEditor';

export const HorrorD100CharacterSheet: React.FC<CharacterSheetProps> = (props) => {
  const { character, allowTokenPicture } = props;
  const { editing, edit, editRef, editor, question } = useSheetMode(props);

  // This sheet is hosted only where its editor is: by the character's owner or
  // the campaign's GM, or by someone editing a template. They are the ones
  // shown the values a sheet held before it was rebuilt.
  return (
    <>
      {editing
        ? <HorrorD100CharacterEditor character={character} {...editor} allowTokenPicture={allowTokenPicture} />
        : <HorrorD100CharacterView character={character} onEdit={edit} editRef={editRef} showOriginalValues />}
      {question}
    </>
  );
};

export default HorrorD100CharacterSheet;

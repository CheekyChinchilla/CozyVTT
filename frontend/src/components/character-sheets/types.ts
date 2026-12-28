/**
 * Shared types for character sheet components
 */

import { Character, CharacterData } from '../../types';

/**
 * Character sheet display mode
 * - 'view': Read-only display of character data
 * - 'edit': Editable form for modifying character data
 */
export type CharacterSheetMode = 'view' | 'edit';

/**
 * Saves what a sheet's editor holds: the sheet, whether to say so, a token
 * picture uploaded with it, and the checksum of the installed package's
 * definition the sheet was drawn with, which only a package's sheet passes
 * and the save names, so that a sheet drawn with a version an update has
 * replaced since is refused.
 */
export type SheetSave = (data: CharacterData, showToast?: boolean, tokenImageUrl?: string, systemChecksum?: string) => Promise<void>;

/**
 * Shared props interface for all character sheet components
 * All game-specific character sheets must implement this interface
 */
export interface CharacterSheetProps {
  /** The character to display */
  character: Character;

  /** Display mode (view or edit) */
  mode: CharacterSheetMode;

  /**
   * Callback when character data is saved (edit mode only).
   *
   * `CharacterData` is the same union `Character.data` and
   * `UpdateCharacterRequest.data` already use, so this closes a gap rather than
   * inventing a type: both ends of the round trip were typed and only the
   * callback between them was `any`.
   */
  onSave?: SheetSave;

  /**
   * Fired whenever the sheet gains or loses unsaved changes, and after each save,
   * so a host can tell whether leaving would lose work.
   *
   * The sheets own their form state and used to report nothing, which left the
   * page editor's "unsaved changes" guard permanently unable to fire. Making it
   * always warn instead was worse: it asked after a successful save, and even
   * when only viewing.
   */
  onDirtyChange?: (dirty: boolean) => void;

  /**
   * Called each time the sheet opens its editor, including when it is first
   * shown in edit mode. The editor's form is made from the `character` passed
   * at that moment, so a host that saves for the sheet takes that one as the
   * version the edit started from.
   */
  onEditStart?: () => void;

  /** Called each time the editor closes, back to the sheet as it is read. */
  onEditEnd?: () => void;

  /**
   * Whether the editor offers a token picture to upload; true unless said
   * otherwise. A template's sheet passes false: an upload is the user's own
   * picture, and a template's has to be a global one.
   */
  allowTokenPicture?: boolean;
}

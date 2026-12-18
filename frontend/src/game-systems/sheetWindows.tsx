/**
 * The sheet each game system is read on and the one it is edited on, in the
 * windows over a character: one of each for every system, the Flexible pair
 * for a character with no system, and an installed package's pair, laid out
 * by its definition, which the entry holds. Each is handed what its sheet
 * takes and nothing else.
 *
 * Apart from registry.ts so that asking a system's entry loads no sheet.
 */

import type { ComponentProps, ReactNode } from 'react';
import { GameSystem } from '@/types/gameSystem';
import { FifthEditionCharacterView } from '@/components/character-sheets/fifth-edition/FifthEditionCharacterView';
import FantasyD20CharacterView from '@/components/character-sheets/fantasy-d20/FantasyD20CharacterView';
import HorrorD100CharacterView from '@/components/character-sheets/horror-d100/HorrorD100CharacterView';
import { FlexibleCharacterSheetView } from '@/components/character-sheets/flexible/FlexibleCharacterSheetView';
import FifthEditionCharacterEditor from '@/components/character-sheets/fifth-edition/FifthEditionCharacterEditor';
import FantasyD20CharacterEditor from '@/components/character-sheets/fantasy-d20/FantasyD20CharacterEditor';
import HorrorD100CharacterEditor from '@/components/character-sheets/horror-d100/HorrorD100CharacterEditor';
import { FlexibleCharacterSheetEdit } from '@/components/character-sheets/flexible/FlexibleCharacterSheetEdit';
import { PackageSheetView } from '@/components/character-sheets/package/PackageSheetView';
import { PackageSheetEditor } from '@/components/character-sheets/package/PackageSheetEditor';
import type { DiscardRetired } from '@/components/character-sheets/package/RetiredValues';
import type { SheetSave } from '@/components/character-sheets/types';
import type { SystemEntry } from './entry';

type FifthEditionViewProps = ComponentProps<typeof FifthEditionCharacterView>;

/** Everything the window a character is read in can hand a sheet. */
export interface SheetViewProps {
  character: FifthEditionViewProps['character'];
  /** Opens the editor; absent for a reader who may not edit. */
  onEdit: FifthEditionViewProps['onEdit'];
  /** Rolls at the table; absent where the reader may not roll or there is no table. */
  onRoll: FifthEditionViewProps['onRoll'];
  /** The roll mode chosen in the window's header. */
  rollMode: FifthEditionViewProps['rollMode'];
  /** Spends a hit die; absent as onRoll is. */
  onSpendHitDie: FifthEditionViewProps['onSpendHitDie'];
  /**
   * Whether this reader is shown the values a sheet keeps for reference: a
   * converted Horror d100 sheet's original values, and a package sheet's
   * values no longer on the sheet.
   */
  showOriginalValues: ComponentProps<typeof HorrorD100CharacterView>['showOriginalValues'];
  /** Whether the reader is the GM of the character's campaign, from the campaign role; a package's sheet reads it. */
  readerIsGm: boolean;
  /** Discards a value a package's sheet keeps no longer on it; absent for a reader who may not. */
  onDiscardRetired: DiscardRetired | undefined;
  /** Hears how a package sheet's roll set its numbers back, and how a number changed on it in place was saved (PackageSheetView's `afterRoll`); absent for a reader who may not save the character, who is offered no such change. */
  afterRoll?: ComponentProps<typeof PackageSheetView>['afterRoll'];
}

/** What the window a character is edited in hands a sheet. */
export type SheetEditorProps = Pick<
  ComponentProps<typeof FlexibleCharacterSheetEdit>,
  'character' | 'onCancel' | 'onDirtyChange' | 'onDone'
> & {
  /** Saves the sheet; a package's names the checksum of the definition it was drawn with. */
  onSave: SheetSave;
  /** Whether the editor is the GM of the character's campaign, from the campaign role; a package's sheet reads it. */
  readerIsGm: boolean;
  /** As SheetViewProps' onDiscardRetired. */
  onDiscardRetired: DiscardRetired | undefined;
};

const VIEWS: Readonly<Record<GameSystem, (props: SheetViewProps) => ReactNode>> = {
  [GameSystem.FIFTH_EDITION]: ({ character, onEdit, onRoll, rollMode, onSpendHitDie }) => (
    <FifthEditionCharacterView character={character} onEdit={onEdit} onRoll={onRoll} rollMode={rollMode} onSpendHitDie={onSpendHitDie} />
  ),
  [GameSystem.FANTASY_D20]: ({ character, onEdit, onRoll, rollMode }) => (
    <FantasyD20CharacterView character={character} onEdit={onEdit} onRoll={onRoll} rollMode={rollMode} />
  ),
  [GameSystem.HORROR_D100]: ({ character, onEdit, onRoll, showOriginalValues }) => (
    <HorrorD100CharacterView character={character} onEdit={onEdit} onRoll={onRoll} showOriginalValues={showOriginalValues} />
  ),
};

const EDITORS: Readonly<Record<GameSystem, (props: SheetEditorProps) => ReactNode>> = {
  [GameSystem.FIFTH_EDITION]: ({ character, onSave, onCancel, onDirtyChange, onDone }) => (
    <FifthEditionCharacterEditor character={character} onSave={onSave} onCancel={onCancel} onDirtyChange={onDirtyChange} onDone={onDone} />
  ),
  [GameSystem.FANTASY_D20]: ({ character, onSave, onCancel, onDirtyChange, onDone }) => (
    <FantasyD20CharacterEditor character={character} onSave={onSave} onCancel={onCancel} onDirtyChange={onDirtyChange} onDone={onDone} />
  ),
  [GameSystem.HORROR_D100]: ({ character, onSave, onCancel, onDirtyChange, onDone }) => (
    <HorrorD100CharacterEditor character={character} onSave={onSave} onCancel={onCancel} onDirtyChange={onDirtyChange} onDone={onDone} />
  ),
};

/**
 * The sheet a character whose system's entry is `entry` is read on: the
 * system's own, the Flexible one for no system, and a package's laid out by
 * its definition, which the entry must hold. A value that is no system the
 * page holds never gets here: the window shows it as unsupported first
 * (InstalledSystemSheet).
 */
export function renderSheetView(entry: SystemEntry, props: SheetViewProps): ReactNode {
  switch (entry.kind) {
    case 'builtIn':
      return VIEWS[entry.id](props);
    case 'package': {
      const { character, onEdit, onRoll, rollMode, readerIsGm, showOriginalValues, onDiscardRetired, afterRoll } = props;
      return (
        <PackageSheetView
          character={character} entry={entry} onEdit={onEdit} onRoll={onRoll} rollMode={rollMode} readerIsGm={readerIsGm} showRetiredValues={showOriginalValues}
          onDiscardRetired={onDiscardRetired} afterRoll={afterRoll}
        />
      );
    }
    case 'none':
      return <FlexibleCharacterSheetView character={props.character} onEdit={props.onEdit} />;
  }
}

/** The sheet a character whose system's entry is `entry` is edited on, as renderSheetView's. */
export function renderSheetEditor(entry: SystemEntry, props: SheetEditorProps): ReactNode {
  const { character, onSave, onCancel, onDirtyChange, onDone, readerIsGm, onDiscardRetired } = props;
  switch (entry.kind) {
    case 'builtIn':
      return EDITORS[entry.id](props);
    case 'package':
      return (
        <PackageSheetEditor
          character={character}
          entry={entry}
          onSave={onSave}
          onCancel={onCancel}
          onDirtyChange={onDirtyChange}
          onDone={onDone}
          readerIsGm={readerIsGm}
          onDiscardRetired={onDiscardRetired}
        />
      );
    case 'none':
      return <FlexibleCharacterSheetEdit character={character} onSave={onSave} onCancel={onCancel} onDirtyChange={onDirtyChange} onDone={onDone} />;
  }
}

/**
 * The sheet each game system is read on and the one it is edited on, in the
 * windows over a character: one of each for every system, and the Flexible
 * pair for a character with no system. Each is handed what its sheet takes
 * and nothing else.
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
import { isBuiltInSystem } from './registry';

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
  /** Whether this reader is shown the values a converted sheet held before. */
  showOriginalValues: ComponentProps<typeof HorrorD100CharacterView>['showOriginalValues'];
}

/** What the window a character is edited in hands a sheet. */
export type SheetEditorProps = Pick<
  ComponentProps<typeof FlexibleCharacterSheetEdit>,
  'character' | 'onSave' | 'onCancel' | 'onDirtyChange' | 'onDone'
>;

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
 * The sheet a character of `system` is read on: the Flexible one for no
 * system, and for a value that is no system CozyVTT knows, which the window
 * shows as unsupported before it asks.
 */
export function renderSheetView(system: string | null | undefined, props: SheetViewProps): ReactNode {
  if (isBuiltInSystem(system)) return VIEWS[system](props);
  return <FlexibleCharacterSheetView character={props.character} onEdit={props.onEdit} />;
}

/** The sheet a character of `system` is edited on; the Flexible one as renderSheetView's. */
export function renderSheetEditor(system: string | null | undefined, props: SheetEditorProps): ReactNode {
  if (isBuiltInSystem(system)) return EDITORS[system](props);
  const { character, onSave, onCancel, onDirtyChange, onDone } = props;
  return <FlexibleCharacterSheetEdit character={character} onSave={onSave} onCancel={onCancel} onDirtyChange={onDirtyChange} onDone={onDone} />;
}

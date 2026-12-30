/**
 * The editor of a character's sheet on a game system an administrator
 * installed as a package: a box of its kind for each field the package lays
 * out, in the order and columns the view draws them, with Save, Cancel and
 * the token picture, as every sheet editor has.
 *
 * - The sheet is stored flat, by field and section id, and the server's
 *   schema for the package decides what is kept. Each box is held to what
 *   that schema takes. A value a formula works out is read out, by the
 *   shared rules the server works it out by, and never sent. Every key the
 *   editor does not draw is sent back as it was, for the schema to keep or
 *   drop (sheetEdits.ts).
 * - A part for the GM alone is drawn and sent where the view draws it: for
 *   the GM of the character's campaign (`readerIsGm`, from the campaign
 *   role), and wherever the sheet handed in holds its key, which the server
 *   sends to that GM alone. A player's sheet holds none, so a player neither
 *   sees one nor sends one; the server keeps them as stored.
 * - Like the other editors it tells its host when it has unsaved changes,
 *   keeps what is typed while a save is in flight, and calls `onDone` only
 *   once a save went through with nothing typed meanwhile. The host asks
 *   before discarding changes, and handles a save refused because the
 *   character changed.
 * - The sheet's values no longer on the sheet are listed under the boxes
 *   (RetiredValues), read-only, so one can be copied back into its box.
 *   The record is never sent (sheetEdits.ts): the server keeps the stored
 *   one whatever a save sends.
 * - Everything the package names is drawn as text, or read out as a box's
 *   or a button's name; none of it is markup, a class, a style or a link.
 */

import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Save, Upload, User, X } from 'lucide-react';
import type { Character } from '@/types';
import type { SheetSave } from '../types';
import type { PackageSystemEntry } from '@/game-systems/entry';
import type { PackageSection, SystemPackage } from '@/utils/rules/packageDefinition';
import type { PackageSheet } from '@/utils/rules/packageSheet';
import { useServerConfigQuery } from '@/hooks/queries';
import { tokenPictureProblem, uploadTokenPicture } from '@/utils/tokenPicture';
import { apiErrorMessage, errorSummary } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';
import { sameValue } from '@/utils/reapplyEdits';
import Button from '@/components/ui/Button';
import PortraitNotes from '../PortraitNotes';
import PortraitPicker from '../PortraitPicker';
import { ownKeys, partsShown, sectionsDrawn, storedText, type SheetReading } from './sheetValues';
import { Anchored, SECTION_LINKS_FROM, SectionLinks, anchorId } from './SectionLinks';
import { ownValue, sheetSent, withKey, type EditedSheet, type SheetEditing } from './sheetEdits';
import { GroupEditor } from './sections/GroupEditor';
import { TableEditor } from './sections/TableEditor';
import { ListSectionEditor } from './sections/ListSectionEditor';
import { LongTextSectionEditor } from './sections/LongTextSectionEditor';
import { ResourceSectionEditor } from './sections/ResourceSectionEditor';
import { RetiredNotice, RetiredValues, type DiscardRetired } from './RetiredValues';

interface PackageSheetEditorProps {
  character: Character;
  /** The entry of the character's game system, with its definition held. */
  entry: PackageSystemEntry;
  onSave: SheetSave;
  onCancel: () => void;
  /** Told whenever the sheet gains or loses unsaved changes. */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Called once a save has gone through and nothing was changed while it was
   * in flight, so its host can close the editor. Otherwise the editor stays
   * open with those changes.
   */
  onDone?: () => void;
  /** Whether to offer a token picture to upload; see CharacterSheetProps. */
  allowTokenPicture?: boolean;
  /**
   * Whether the editor is the GM of the character's campaign, from the
   * campaign role: the parts for the GM alone are then drawn and sent, the
   * ones nothing is written in yet too. Without it, those the sheet handed
   * in holds are. It decides only what is drawn and sent; the server
   * decides who is sent them and who may change them.
   */
  readerIsGm?: boolean;
  /**
   * Discards a value no longer on the sheet; absent where the editor may
   * not. What is typed stays: the record is not part of what is sent.
   */
  onDiscardRetired?: DiscardRetired;
}

const CANCEL = 'flex items-center gap-2 px-4 py-2 bg-stone-gray/10 text-stone-gray rounded-lg hover:bg-stone-gray/20 hover:text-ink transition-colors';

function sectionEditor(section: PackageSection, editing: SheetEditing) {
  if (section.type !== 'group' && !editing.reading.shown(section)) return null;
  switch (section.type) {
    case 'group': return <GroupEditor key={section.id} section={section} editing={editing} />;
    case 'table': return <TableEditor key={section.id} section={section} editing={editing} />;
    case 'list': return <ListSectionEditor key={section.id} section={section} editing={editing} />;
    case 'longtext': return <LongTextSectionEditor key={section.id} section={section} editing={editing} />;
    case 'resource': return <ResourceSectionEditor key={section.id} section={section} editing={editing} />;
    default: return null;
  }
}

interface LoadedEditorProps extends PackageSheetEditorProps {
  definition: SystemPackage;
  formulas: PackageSheet;
}

const LoadedEditor: React.FC<LoadedEditorProps> = ({
  character,
  entry,
  definition,
  formulas,
  onSave,
  onCancel,
  onDirtyChange,
  onDone,
  allowTokenPicture = true,
  readerIsGm = false,
  onDiscardRetired,
}) => {
  // Which parts are drawn and sent, by the sheet as it was handed in: a part
  // the GM empties stays drawn.
  const [handedIn] = useState(() => ownKeys(character.data));
  const shown = useMemo(() => partsShown(definition, handedIn, readerIsGm), [definition, handedIn, readerIsGm]);
  const [sheet, setSheet] = useState<EditedSheet>(() => sheetSent(definition, character.data, shown));
  // What the sheet was when last saved, or opened. Changes are measured against it.
  const [cleanSheet, setCleanSheet] = useState<EditedSheet>(sheet);
  // Always the current sheet, for reading once a save has finished.
  const latestSheetRef = useRef(sheet);
  latestSheetRef.current = sheet;
  const [isSaving, setIsSaving] = useState(false);
  const [nameMissing, setNameMissing] = useState(false);
  const [tokenImageFile, setTokenImageFile] = useState<File | null>(null);
  const [tokenImagePreview, setTokenImagePreview] = useState<string | null>(character.tokenImageUrl);
  const [tokenError, setTokenError] = useState('');
  const latestPictureRef = useRef(tokenImageFile);
  latestPictureRef.current = tokenImageFile;
  const { data: serverConfig } = useServerConfigQuery();
  const tokenInputId = useId();
  const linkPrefix = useId();
  const retiredId = useId();

  // Unsaved means the sheet differs from what it opened with or was last
  // saved as, or a new token picture is waiting to be uploaded.
  const dirtyRef = useRef(false);
  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;
  // As the change is drawn, as in useSheetChanges.
  useLayoutEffect(() => {
    const dirty = tokenImageFile !== null || !sameValue(sheet, cleanSheet);
    if (dirty !== dirtyRef.current) {
      dirtyRef.current = dirty;
      onDirtyChangeRef.current?.(dirty);
    }
  }, [sheet, tokenImageFile, cleanSheet]);
  // The editor closes once a save is done or the edits are discarded; either
  // way nothing it held is waiting any more.
  useEffect(() => () => {
    if (dirtyRef.current) onDirtyChangeRef.current?.(false);
  }, []);

  const nameField = definition.sheet.nameField;
  // The package's reader holds the name field to a text field of a group.
  const nameLabel = definition.sheet.sections.flatMap((section) => (section.type === 'group' ? section.fields : [])).find((field) => field.id === nameField)?.label ?? 'Name';
  const typedName = storedText(ownValue(sheet, nameField)).trim();
  // Said once Save finds the name empty, until a name is typed.
  const askForName = nameMissing && typedName === '';

  const change = useCallback((id: string, next: (current: unknown) => unknown) => {
    setSheet((current) => withKey(current, id, next(ownValue(current, id))));
  }, []);
  const values = useMemo(() => formulas.over(sheet), [formulas, sheet]);
  const stored = useMemo(() => ownKeys(sheet), [sheet]);
  const reading: SheetReading = { stored, values, shown, roll: null };
  const editing: SheetEditing = { reading, change, nameField, nameMissing: askForName };
  // On a phone a sheet of many sections starts with a button for each.
  const drawn = sectionsDrawn(definition.sheet.sections, shown);
  const links = drawn.length >= SECTION_LINKS_FROM;

  const handleTokenImageChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const problem = tokenPictureProblem(file, serverConfig);
    if (problem) {
      setTokenError(problem);
      return;
    }
    setTokenImageFile(file);
    setTokenError('');
    const reader = new FileReader();
    reader.onloadend = () => setTokenImagePreview(reader.result as string);
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    const savedSheet = sheet;
    // The server keeps the name as the character's own, and refuses an empty one.
    const name = ownValue(savedSheet, nameField);
    const missing = typeof name === 'string' && name.trim() === '';
    setNameMissing(missing);
    if (missing) return;
    const uploadedPicture = tokenImageFile;
    setIsSaving(true);
    setTokenError('');
    try {
      let newTokenImageUrl: string | undefined;
      if (uploadedPicture) {
        try {
          newTokenImageUrl = await uploadTokenPicture(uploadedPicture, typedName || character.name, character.campaignId);
        } catch (uploadError: unknown) {
          console.error('Error uploading token image:', errorSummary(uploadError));
          if (!saidByNotice(uploadError)) setTokenError(apiErrorMessage(uploadError) || 'Failed to upload token image. Try again.');
          return;
        }
      }

      // What the editor holds is what is sent, but never a key it does not send.
      await onSave(sheetSent(definition, savedSheet, shown), true, newTokenImageUrl, entry.checksum);

      // A picture that went up with this save is on the character now. Leave
      // the editor only if nothing else was changed while the save was in
      // flight; otherwise stay with those changes, still unsaved.
      setCleanSheet(savedSheet);
      if (uploadedPicture) setTokenImageFile((current) => (current === uploadedPicture ? null : current));
      const changedMeanwhile = !sameValue(latestSheetRef.current, savedSheet) || latestPictureRef.current !== uploadedPicture;
      if (!changedMeanwhile) onDone?.();
    } catch (error) {
      // Whoever hosts the sheet says why; the sheet stays as typed.
      console.error('Error saving character:', errorSummary(error));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="bg-paper border border-ink/10 rounded-cozy shadow-lg p-3 sm:p-6 wrap-anywhere">
      {/* Header with Save and Cancel, which go under the name where the row is too narrow for both */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-moss-green/20 mb-6">
        <div className="flex items-center gap-4 min-w-0">
          {allowTokenPicture && (
            <div className="relative group w-16 shrink-0">
              <PortraitPicker inputId={tokenInputId} onChange={handleTokenImageChange} disabled={isSaving} labelClassName="cursor-pointer block relative">
                {tokenImagePreview ? (
                  <img src={tokenImagePreview} alt={character.name} className="w-16 h-16 rounded-full border-2 border-moss-green/30 object-cover" />
                ) : (
                  <div className="w-16 h-16 rounded-full border-2 border-moss-green/30 bg-moss-green/10 flex items-center justify-center">
                    <User className="w-8 h-8 text-brand-ink/40" />
                  </div>
                )}
                <div className="absolute inset-0 rounded-full bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                  <Upload className="w-6 h-6 text-white" />
                </div>
              </PortraitPicker>
              <PortraitNotes error={tokenError} personal={!character.campaignId} errorClassName="text-danger-ink" noteClassName="text-warning-ink" />
            </div>
          )}
          <div className="min-w-0">
            <h2 className="text-2xl font-bold text-brand-ink">{`Editing: ${typedName || character.name}`}</h2>
            <p className="text-sm text-stone-gray">{entry.label}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button onClick={handleSave} busy={isSaving} icon={Save}>
            {isSaving ? 'Saving...' : 'Save'}
          </Button>
          <button type="button" onClick={onCancel} className={CANCEL}>
            <X className="w-4 h-4" aria-hidden="true" />
            Cancel
          </button>
        </div>
        {askForName && (
          <p role="alert" className="basis-full text-sm text-danger-ink">{`${nameLabel} is required.`}</p>
        )}
      </div>

      <div className="space-y-4">
        <RetiredNotice sheet={character.data} readerIsGm={readerIsGm} targetId={retiredId} />
        {links && <SectionLinks sections={drawn} prefix={linkPrefix} />}
        {drawn.map((section, index) => (links ? <Anchored key={section.id} id={anchorId(linkPrefix, index)}>{sectionEditor(section, editing)}</Anchored> : sectionEditor(section, editing)))}
        <RetiredValues anchorId={retiredId} sheet={character.data} definition={definition} readerIsGm={readerIsGm} onDiscard={onDiscardRetired} />
      </div>
    </div>
  );
};

/** The definition an edit works to, and its formulas read. */
interface EditedDefinition {
  readonly definition: SystemPackage;
  readonly formulas: PackageSheet;
}

export const PackageSheetEditor: React.FC<PackageSheetEditorProps> = (props) => {
  const { entry, character, onCancel } = props;
  // The definition the editor opened with, kept for the whole edit. The page
  // drops a package's definition when the list names it under a new
  // checksum, and holds the new one once it is fetched; the editor goes on
  // with the one it opened with, so nothing typed is lost and the host's
  // guard still sees it unsaved. The new one reaches the player through the
  // server's answer to the save, or the next time the sheet opens.
  const openedWith = useRef<EditedDefinition | null>(null);
  if (openedWith.current === null && entry.definition !== null && entry.sheet !== null) {
    openedWith.current = { definition: entry.definition, formulas: entry.sheet };
  }
  const held = openedWith.current;
  if (held !== null) {
    return <LoadedEditor {...props} definition={held.definition} formulas={held.formulas} />;
  }
  return (
    <div className="bg-paper border border-ink/10 rounded-cozy shadow-lg p-3 sm:p-6 wrap-anywhere">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-moss-green/20 mb-6">
        <div className="min-w-0">
          <h2 className="text-2xl font-bold text-brand-ink">{`Editing: ${character.name}`}</h2>
          <p className="text-sm text-stone-gray">{entry.label}</p>
        </div>
        <button type="button" onClick={onCancel} className={CANCEL}>
          <X className="w-4 h-4" aria-hidden="true" />
          Cancel
        </button>
      </div>
      <p className="text-center py-12 text-stone-gray">This game system&apos;s sheet has not loaded yet.</p>
    </div>
  );
};

export default PackageSheetEditor;

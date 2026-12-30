/**
 * CharacterTemplateEditorModal
 * Edits a template's sheet using the same editor a character uses.
 *
 * A template holds the same `data` blob a Character does for the same game
 * system, so rather than build a second set of per-system forms, this wraps the
 * template in a Character-shaped object and hands it to CharacterSheetRouter.
 * The sheet cannot tell the difference, and every system is supported for free.
 */

import { useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import api from '@/services/api';
import { useToast } from '@/contexts/ToastContext';
import { useUnsavedWorkGuard } from '@/hooks/useUnsavedWorkGuard';
import { apiErrorMessage } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';
import { sheetNotSaved } from '@/utils/sheetSaveRefusal';
import type { Character, CharacterData, CharacterTemplate } from '@/types';
import { TEMPLATE_PICTURE_NOT_USED } from '@/utils/templatePicture';
import { useLeaveQuestion } from '@/hooks/useLeaveQuestion';
import Modal from '@/components/ui/Modal';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import SignedOutNotice from '@/components/common/SignedOutNotice';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input, Textarea } from '@/components/ui/Input';
import { CharacterSheetRouter } from '@/components/character-sheets/CharacterSheetRouter';
import { isOutdatedSave, isStaleCharacterSave } from '@/utils/staleCharacter';
import { useStaleSaveReapply } from './StaleSaveDialog';
import { sheetPathLabels } from '@/components/character-sheets/package/pathLabels';
import { discardKeepsForm, packageStaleSaveKeys } from '@/components/character-sheets/package/staleSaveKeys';
import { SHEET_NAME_MAX, TEMPLATE_DESCRIPTION_MAX } from '@/constants/sheetLimits';

interface CharacterTemplateEditorModalProps {
  template: CharacterTemplate;
  onClose: () => void;
  onSaved: () => void;
}

export default function CharacterTemplateEditorModal({
  template: opened,
  onClose,
  onSaved,
}: CharacterTemplateEditorModalProps) {
  const { showToast } = useToast();
  // The template as last saved from here. The dialog stays open after a save,
  // and its sheet shows what was saved, not the version it opened with.
  const [template, setTemplate] = useState(opened);

  const [name, setName] = useState(template.name);
  const [description, setDescription] = useState(template.description ?? '');
  const [savingDetails, setSavingDetails] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Whether the sheet holds edits not saved yet, as the sheet reports it.
  const [sheetDirty, setSheetDirty] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  // The version the sheet's form was made from, sent with each save so that
  // a save over someone else's newer one is refused, and the sheet as it was
  // then, what a refused save's changes are measured from. As in the
  // character editor, they move on only with a save made from them.
  const [loadedAt, setLoadedAt] = useState(opened.updatedAt);
  const openedSheetRef = useRef(opened.data as CharacterData);
  // The name and description as last loaded or saved: a refused details save
  // goes ahead over a newer version only when these are still what it holds.
  const detailsBaseRef = useRef({ name: opened.name, description: opened.description ?? null });
  const staleSave = useStaleSaveReapply();

  const detailsDirty = name.trim() !== template.name.trim() || description.trim() !== (template.description ?? '').trim();

  // Ask before closing, or leaving the page, only when something would be lost.
  const unsaved = sheetDirty || detailsDirty;
  const signedOut = useUnsavedWorkGuard(unsaved);
  const leaving = useLeaveQuestion(unsaved);
  const requestClose = () => {
    if (unsaved) {
      setConfirmClose(true);
      return;
    }
    onClose();
  };

  /**
   * The template dressed as a Character so the existing sheets can render it.
   * Ids are the template's own — nothing here is ever persisted as a character.
   */
  const asCharacter: Character = {
    id: template.id,
    userId: template.createdById ?? '',
    campaignId: null,
    gameSystem: template.gameSystem,
    name: template.name,
    data: template.data as CharacterData,
    tokenImageUrl: template.tokenImageUrl,
    createdAt: template.createdAt,
    updatedAt: template.updatedAt,
  };

  // Discards a value no longer on the sheet. What is typed stays, and the
  // sheet's form goes on from the version answered where that holds what
  // it was made from.
  const handleDiscardRetired = async (partId: string) => {
    try {
      const answered = await api.discardCharacterTemplateRetired(template.id, partId);
      if (discardKeepsForm(openedSheetRef.current, answered.data)) {
        setLoadedAt(answered.updatedAt);
        openedSheetRef.current = answered.data as CharacterData;
      }
      setTemplate(answered);
      onSaved();
    } catch (err) {
      showToast(apiErrorMessage(err) || 'The value could not be discarded. Please try again.', 'error');
    }
  };

  const handleSaveDetails = async () => {
    if (!name.trim()) {
      setError('A template name is required');
      return;
    }
    setSavingDetails(true);
    setError(null);
    const details = { name: name.trim(), description: description.trim() || null };
    try {
      let updated: CharacterTemplate;
      try {
        updated = await api.updateCharacterTemplate(template.id, { ...details, updatedAt: loadedAt });
        // Made from the sheet's version, so the stored sheet is still the one
        // the form was made from.
        setLoadedAt(updated.updatedAt);
      } catch (err) {
        if (!isStaleCharacterSave(err)) throw err;
        // Saved meanwhile by someone else. Only a change to the name or
        // description is theirs to lose; a sheet change is left alone.
        const latest = await api.getCharacterTemplate(template.id);
        const base = detailsBaseRef.current;
        if (latest.name !== base.name || (latest.description ?? null) !== base.description) {
          detailsBaseRef.current = { name: latest.name, description: latest.description ?? null };
          setError(
            `Someone else changed this template's name or description after you opened it. It is now named "${latest.name}". Press Save Details again to save yours in its place.`
          );
          return;
        }
        updated = await api.updateCharacterTemplate(template.id, { ...details, updatedAt: latest.updatedAt });
      }
      detailsBaseRef.current = { name: updated.name, description: updated.description ?? null };
      setTemplate(updated);
      showToast('Template updated', 'success');
      onSaved();
      // Closing now would drop sheet edits not saved yet, so the dialog stays
      // open for them.
      if (!sheetDirty) onClose();
    } catch (err) {
      if (saidByNotice(err)) return;
      setError(
        apiErrorMessage(err) ??
          'Failed to update the template. Try again.'
      );
    } finally {
      setSavingDetails(false);
    }
  };

  /**
   * Sheet edits save straight through to the template's data blob.
   *
   * A refused save is thrown on, so the sheet stays in its editor with the
   * edits; caught here, the sheet took it as saved, went back to its view of
   * the unchanged template and lost them.
   */
  const handleSheetSave = async (data: CharacterData, _showToast?: boolean, tokenImageUrl?: string, systemChecksum?: string) => {
    let saved: CharacterTemplate;
    let carriedOver = false;
    // What the sheet was drawn on: its game system, and for a package the
    // checksum of the definition, which its sheet passes.
    const { gameSystem } = template;
    try {
      try {
        saved = await api.updateCharacterTemplate(template.id, { data, updatedAt: loadedAt, gameSystem, systemChecksum });
      } catch (error) {
        // Saving over someone else's newer version, or one of the game
        // system the sheet was not drawn with, would undo it. The sheet
        // stays in its editor, the changes are carried onto the newest
        // version, and that is saved once the user says so.
        if (!isOutdatedSave(error)) throw error;
        const stored = await staleSave.reapply({
          refused: error,
          opened: openedSheetRef.current,
          edited: data,
          withNewPicture: false,
          subject: 'template',
          gameSystem,
          labels: sheetPathLabels(gameSystem),
          sheetKeys: packageStaleSaveKeys(gameSystem),
          fetchLatest: () => api.getCharacterTemplate(template.id),
          save: (merged, updatedAt, systemVersion) =>
            api.updateCharacterTemplate(template.id, { data: merged, updatedAt, gameSystem, systemChecksum: systemVersion ?? systemChecksum }),
        });
        if (!stored) throw error;
        saved = stored;
        carriedOver = true;
      }
    } catch (err) {
      // The user chose to keep editing and the dialog has said why, or the notice has.
      if (isOutdatedSave(err) || saidByNotice(err)) throw err;
      // Name each box the server refused, as the character editors do, so
      // whoever is over a limit knows what to shorten.
      showToast(sheetNotSaved(err, 'The sheet could not be saved. Please try again.'), 'error');
      throw err;
    }
    setTemplate(saved);
    // After changes were carried over, the form is still the older version's,
    // so its next save is refused and carried over in turn.
    if (!carriedOver) {
      setLoadedAt(saved.updatedAt);
      openedSheetRef.current = saved.data as CharacterData;
    }
    // The sheet here has no token picker: it uploads the picture as the user's
    // own asset, and a template's picture must be a global one. Should a
    // picture come anyway, it is not sent, and the toast says so.
    if (tokenImageUrl !== undefined) {
      showToast(TEMPLATE_PICTURE_NOT_USED, 'warning');
    } else {
      showToast('Template sheet saved', 'success');
    }
    onSaved();
  };

  return (
    <>
    <Modal
      open
      onClose={confirmClose || leaving.asking || staleSave.asking ? () => {} : requestClose}
      title="Edit Template"
      icon={FileText}
      size="xl"
      closeDisabled={savingDetails}
    >
      {signedOut && <SignedOutNotice then="then come back and save again." />}
      <div className="space-y-6">
        <div className="space-y-4">
          <Field label="Template name" required error={error}>
            {(props) => (
              <Input
                {...props}
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={SHEET_NAME_MAX}
              />
            )}
          </Field>

          <Field label="Description">
            {(props) => (
              <Textarea
                {...props}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                maxLength={TEMPLATE_DESCRIPTION_MAX}
              />
            )}
          </Field>

          <div className="flex justify-end">
            <Button onClick={handleSaveDetails} loading={savingDetails}>
              Save Details
            </Button>
          </div>
        </div>

        <div className="border-t border-ink/10 pt-4">
          <h3 className="text-sm font-semibold text-brand-ink mb-3">Sheet</h3>
          <CharacterSheetRouter
            character={asCharacter}
            mode="edit"
            onSave={handleSheetSave}
            onDirtyChange={setSheetDirty}
            allowTokenPicture={false}
            // A template is in no campaign, so it has no GM to draw the GM's parts for.
            readerIsGm={false}
            // The window is opened only for whoever may edit the template.
            onDiscardRetired={handleDiscardRetired}
            isTemplate
          />
        </div>
      </div>
    </Modal>
    <ConfirmDialog
      isOpen={confirmClose || leaving.asking}
      title="Discard Changes?"
      message="The template has changes you haven't saved. Close it and lose them?"
      confirmLabel="Discard"
      cancelLabel="Keep Editing"
      variant="warning"
      onConfirm={() => (leaving.asking ? leaving.answer(true) : onClose())}
      onCancel={() => (leaving.asking ? leaving.answer(false) : setConfirmClose(false))}
    />
    {staleSave.dialog}
    </>
  );
}

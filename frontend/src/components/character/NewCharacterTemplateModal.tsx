/**
 * NewCharacterTemplateModal
 * Publishes a new shareable starter sheet.
 *
 * The sheet itself starts from the same blank the character-creation flow uses,
 * fetched from the backend so it arrives with every field its game system
 * requires. The author then fills it in through the normal sheet editor.
 */

import { useState } from 'react';
import GameSystemsNotLoaded from '@/components/common/GameSystemsNotLoaded';
import { FileText } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import api from '@/services/api';
import { useToast } from '@/contexts/ToastContext';
import { useUnsavedWorkGuard } from '@/hooks/useUnsavedWorkGuard';
import { refetchGameSystemsAfterRefusal } from '@/hooks/queries';
import { canNamePackage, gameSystemName } from '@/constants/game-systems';
import { packageSheetWithoutRetired } from '@/utils/rules/packageRetired';
import { offeredSystems } from '@/game-systems/registry';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';
import SignedOutNotice from '@/components/common/SignedOutNotice';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input, Textarea, Select } from '@/components/ui/Input';
import { saidByNotice } from '@/utils/signedOut';
import { pictureForTemplate, TEMPLATE_PUBLISHED_WITHOUT_PICTURE } from '@/utils/templatePicture';
import { SHEET_NAME_MAX, TEMPLATE_DESCRIPTION_MAX } from '@/constants/sheetLimits';
import { apiErrorMessage } from '@/utils/errors';

interface NewCharacterTemplateModalProps {
  onClose: () => void;
  onCreated: () => void;
  /** Prefill from an existing sheet — used by "Save as Template". */
  initial?: {
    name?: string;
    gameSystem?: string | null;
    data?: unknown;
    tokenImageUrl?: string | null;
  };
}

export default function NewCharacterTemplateModal({
  onClose,
  onCreated,
  initial,
}: NewCharacterTemplateModalProps) {
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  // The systems offered change as the list of installed ones arrives or is fetched again.
  useInstalledSystems();
  const offered = offeredSystems();

  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState('');
  const [gameSystem, setGameSystem] = useState(initial?.gameSystem ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const typed = name !== (initial?.name ?? '') || description !== '';
  const signedOut = useUnsavedWorkGuard(typed);

  // When prefilled from an existing sheet the system is fixed — the data only
  // makes sense against the system it was written for.
  const systemLocked = initial?.data !== undefined;
  // The server takes a new template only on a system offered for one: a
  // sheet of a disabled package, say, cannot be saved as a template.
  const lockedSystemRefused = systemLocked && !!gameSystem && !offered.some((entry) => entry.id === gameSystem);

  const handleSubmit = async () => {
    if (!name.trim()) {
      setError('A template name is required');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      // A package sheet's values no longer on the sheet are its own: a template takes none.
      let data = canNamePackage(gameSystem) ? packageSheetWithoutRetired(initial?.data) : initial?.data;

      // No sheet supplied: start from the backend's blank for this system so
      // every required field is present, exactly as character creation does.
      if (data === undefined) {
        const systemParam = gameSystem || 'null';
        const starter = await api.getStarterSheet(systemParam, 'blank');
        data = starter.data ?? {};
      }

      // A character's picture goes with it only when everyone can load it.
      const tokenImageUrl = await pictureForTemplate(initial?.tokenImageUrl);

      await api.createCharacterTemplate({
        name: name.trim(),
        description: description.trim() || null,
        gameSystem: gameSystem || null,
        tokenImageUrl,
        data,
      });

      if (initial?.tokenImageUrl && !tokenImageUrl) {
        showToast(TEMPLATE_PUBLISHED_WITHOUT_PICTURE, 'warning');
      } else {
        showToast('Template published', 'success');
      }
      onCreated();
    } catch (err) {
      if (saidByNotice(err)) return;
      const message =
        apiErrorMessage(err) ??
        'Failed to create the template. Try again.';
      setError(message);
      // A package disabled or updated meanwhile: the list is fetched again,
      // and a package it no longer offers is no longer chosen, unless the
      // sheet being saved holds it. The server's message stays shown.
      const tried = gameSystem;
      await refetchGameSystemsAfterRefusal(queryClient, err, tried);
      if (!systemLocked && tried && !offeredSystems().some((entry) => entry.id === tried)) setGameSystem('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={initial?.data !== undefined ? 'Save as Template' : 'New Character Template'}
      icon={FileText}
      closeDisabled={saving}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} loading={saving} disabled={lockedSystemRefused}>
            Publish Template
          </Button>
        </>
      }
    >
      {signedOut && typed && (
        <SignedOutNotice kept="What you typed is still here, but it can't be published until you sign in again." then="then come back and press Publish Template." />
      )}
      <div className="space-y-4">
        <p className="text-sm text-ink-secondary">
          Templates are visible to everyone on this instance. Anyone can copy one into a character
          of their own; only you can edit or remove it.
        </p>

        <Field label="Template name" required error={error}>
          {(props) => (
            <Input
              {...props}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Novice Fighter"
              maxLength={SHEET_NAME_MAX}
            />
          )}
        </Field>

        <Field
          label="Description"
          hint="What this template is for, and who it suits - shown on the card."
        >
          {(props) => (
            <Textarea
              {...props}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              maxLength={TEMPLATE_DESCRIPTION_MAX}
              placeholder="A straightforward melee character, good for a first session."
            />
          )}
        </Field>

        <Field
          label="Game system"
          hint={
            systemLocked
              ? 'Taken from the sheet this template was made from.'
              : 'Fixed once published, the same way a character works.'
          }
          error={lockedSystemRefused
            ? 'This sheet\'s game system is not offered for new templates on this server, so it cannot be saved as a template.'
            : undefined}
        >
          {(props) => (
            <Select
              {...props}
              value={gameSystem ?? ''}
              disabled={systemLocked}
              onChange={(e) => setGameSystem(e.target.value)}
            >
              <option value="">Flexible (No System)</option>
              {offered.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
              {/* The system of the sheet saved as a template, when it is offered no longer: the server says whether it takes it. */}
              {gameSystem && !offered.some((entry) => entry.id === gameSystem) && (
                <option value={gameSystem}>{gameSystemName(gameSystem)}</option>
              )}
            </Select>
          )}
        </Field>
        {!systemLocked && <GameSystemsNotLoaded />}
      </div>
    </Modal>
  );
}

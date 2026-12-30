// ============================================
// Create Campaign Modal
// Modal dialog for creating a new campaign
// ============================================

import { useState, useCallback, FormEvent } from 'react';
import ErrorLine from '@/components/common/ErrorLine';
import GameSystemsNotLoaded from '@/components/common/GameSystemsNotLoaded';
import { Plus } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import campaignService from '@/services/campaign.service';
import type { Campaign, SystemId } from '@/types';
import { gameSystemName } from '@/constants/game-systems';
import { offeredSystems, systemEntry } from '@/game-systems/registry';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';
import { refetchGameSystemsAfterRefusal } from '@/hooks/queries';
import GameSystemBadge from '@/components/common/GameSystemBadge';
import SignedOutNotice from '@/components/common/SignedOutNotice';
import { useUnsavedWorkGuard } from '@/hooks/useUnsavedWorkGuard';
import { Button, Modal, Field, Input, Textarea, Select } from '@/components/ui';
import { apiErrorMessage } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';
import { CAMPAIGN_LIMITS } from '@/constants/campaignLimits';

interface CreateCampaignModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (campaign: Campaign) => void;
}

export default function CreateCampaignModal({
  isOpen,
  onClose,
  onSuccess,
}: CreateCampaignModalProps) {
  const [name, setName] = useState('');
  // The systems offered change as the list of installed ones arrives or is fetched again.
  useInstalledSystems();
  const queryClient = useQueryClient();
  const [gameSystem, setGameSystem] = useState<SystemId | null>(null);
  const [description, setDescription] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const signedOut = useUnsavedWorkGuard(isOpen && (name.trim() !== '' || description.trim() !== ''));

  const offered = offeredSystems();
  const chosen = systemEntry(gameSystem);

  const handleClose = useCallback(() => {
    if (!loading) {
      setName('');
      setGameSystem(null);
      setDescription('');
      setError('');
      onClose();
    }
  }, [loading, onClose]);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');

    // The box stops at the server's longest name; an empty one is refused here.
    if (!name.trim()) {
      setError('Campaign name is required');
      return;
    }

    setLoading(true);

    try {
      const campaign = await campaignService.createCampaign({
        name: name.trim(),
        gameSystem: gameSystem || undefined,
        description: description.trim() || undefined,
      });

      // Reset form
      setName('');
      setGameSystem(null);
      setDescription('');

      // Notify parent
      onSuccess(campaign);

      // Close modal
      onClose();
    } catch (err) {
      if (saidByNotice(err)) return;
      setError(apiErrorMessage(err) || 'Failed to create campaign. Try again.');
      // A package refused here may have been disabled since the list was
      // fetched: the list is fetched again, and a package it no longer
      // offers is no longer chosen. The server's message stays shown.
      const tried = gameSystem;
      await refetchGameSystemsAfterRefusal(queryClient, err, tried);
      if (tried && !offeredSystems().some((entry) => entry.id === tried)) setGameSystem(null);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal open={isOpen} onClose={handleClose} title="Create Campaign" icon={Plus} closeDisabled={loading}>
      {signedOut && <SignedOutNotice kept="What you have written is still here, but the campaign can't be created until you sign in again." then="then come back and press Create Campaign." />}

      {/* Error Alert */}
      {error && (
        <ErrorLine
          className="mb-4 bg-danger/10 border border-danger/30 rounded-lg p-4"
        >
          <p className="text-sm text-danger-ink font-medium">{error}</p>
        </ErrorLine>
      )}

      {/* Form */}
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label="Campaign Name" required hint={`Give your campaign a memorable name (up to ${CAMPAIGN_LIMITS.maxNameLength} characters)`}>
          {(field) => (
            <Input
              {...field}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="The Lantern Road"
              maxLength={CAMPAIGN_LIMITS.maxNameLength}
              disabled={loading}
              data-autofocus
              required
            />
          )}
        </Field>

        <Field label="Game System" hint="Select the game system for this campaign. This determines character sheet layouts and validation.">
          {(field) => (
            <Select
              {...field}
              value={gameSystem || ''}
              onChange={(e) => setGameSystem(e.target.value || null)}
              disabled={loading}
            >
              <option value="">Flexible (No System)</option>
              {offered.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
              {/* A package chosen and then left out of the list: the server says why when it is sent. */}
              {gameSystem && !offered.some((entry) => entry.id === gameSystem) && (
                <option value={gameSystem}>{gameSystemName(gameSystem)}</option>
              )}
            </Select>
          )}
        </Field>
        <GameSystemsNotLoaded />

        {chosen.kind === 'package' && (
          <div className="rounded-lg p-3 border border-ink/10 space-y-2">
            <GameSystemBadge gameSystem={chosen.id} showFull />
            {chosen.description && (
              <p className="text-sm text-ink-muted whitespace-pre-wrap">{chosen.description}</p>
            )}
            <p className="text-xs text-ink-muted">
              A campaign on a game system an administrator installed keeps it: it cannot be changed to another game system later.
            </p>
          </div>
        )}

        <Field label="Description" hint="Brief overview of your campaign's story and setting">
          {(field) => (
            <Textarea
              {...field}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="A classic fantasy adventure where heroes search for a forgotten temple..."
              maxLength={CAMPAIGN_LIMITS.maxDescriptionLength}
              rows={4}
              disabled={loading}
            />
          )}
        </Field>

        {/* Info Box */}
        <div className="rounded-lg p-4 bg-brand/10 border border-brand/30">
          <p className="text-sm text-ink">
            <strong className="text-brand-ink">Note:</strong> You will be automatically assigned
            as the game master (GM) for this campaign. You can invite players from the campaign
            settings page.
          </p>
        </div>

        {/* Actions */}
        <div className="flex gap-3 pt-2">
          <Button
            type="button"
            onClick={handleClose}
            disabled={loading}
            variant="secondary"
            className="flex-1"
          >
            Cancel
          </Button>

          <Button
            type="submit"
            disabled={!name.trim()}
            loading={loading}
            icon={Plus}
            className="flex-1"
          >
            {loading ? 'Creating...' : 'Create Campaign'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

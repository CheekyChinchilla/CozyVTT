/**
 * Campaign Invitation Modal
 */

import { useState, useEffect } from 'react';
import { Check, XCircle, Users } from 'lucide-react';
import { api } from '@/services/api';
import Toast, { useToast } from '@/components/Toast';
import { CampaignRole } from '@/types';
import type { CampaignInvitation, CharacterSummary } from '@/types';
import { CAMPAIGN_ROLE_LABEL } from '@/utils/campaignRoles';
import { Modal } from '@/components/ui';
import { apiErrorMessage } from '@/utils/errors';
import { campaignCharacterSystem, gameSystemName } from '@/constants/game-systems';
import { systemsCompatible } from '@/utils/gameSystemCompatibility';
import { unlessBusy } from '@/utils/unlessBusy';

interface InvitationModalProps {
  invitation: CampaignInvitation;
  onClose: () => void;
  onAccept: () => void;
  onDecline: () => void;
}

export default function InvitationModal({
  invitation,
  onClose,
  onAccept,
  onDecline,
}: InvitationModalProps) {
  const [characters, setCharacters] = useState<CharacterSummary[]>([]);
  const [selectedCharacterIds, setSelectedCharacterIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  // Why the characters could not be loaded, so none is not taken for none owned.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const { toast, showToast, hideToast } = useToast();

  // Fetch user's characters
  useEffect(() => {
    const fetchCharacters = async () => {
      try {
        setLoading(true);
        const response = await api.listCharacters();

        // Unassigned characters the server will let join this campaign
        const compatible = response.characters.filter(
          (char: CharacterSummary) => !char.campaignId && systemsCompatible(char.gameSystem, campaignCharacterSystem(invitation.campaign?.gameSystem))
        );

        setCharacters(compatible);
      } catch (error) {
        setLoadError(apiErrorMessage(error) || 'Please try again later');
      } finally {
        setLoading(false);
      }
    };

    fetchCharacters();
  }, [invitation.campaign?.gameSystem]);

  // Toggle character selection
  const toggleCharacter = (characterId: string) => {
    setSelectedCharacterIds((prev) =>
      prev.includes(characterId)
        ? prev.filter((id) => id !== characterId)
        : [...prev, characterId]
    );
  };

  // Handle accept invitation
  const handleAccept = async () => {
    try {
      setProcessing(true);
      await api.acceptInvitation(invitation.id, selectedCharacterIds);
      onAccept();
    } catch (error) {
      showToast(apiErrorMessage(error) || 'Failed to accept invitation. Try again.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  // Handle decline invitation
  const handleDecline = async () => {
    try {
      setProcessing(true);
      await api.declineInvitation(invitation.id);
      onDecline();
    } catch (error) {
      showToast(apiErrorMessage(error) || 'Failed to decline invitation. Try again.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <>
      <Modal open onClose={onClose} title="Campaign Invitation" icon={Users} size="lg" closeDisabled={processing}>
          <p className="text-sm text-ink-muted -mt-4 mb-4">
            You've been invited to join a campaign
          </p>

          {/* Campaign Details */}
          <div className="mb-6 p-4 rounded-lg bg-parchment/50 border border-moss-green/20">
            <h3 className="text-lg font-semibold text-brand-ink mb-2">
              {invitation.campaign?.name}
            </h3>
            {invitation.campaign?.description && (
              <p className="text-sm text-warm-gray mb-3">
                {invitation.campaign.description}
              </p>
            )}
            <div className="flex items-center gap-4 text-sm">
              <div>
                <span className="text-warm-gray">Game System:</span>{' '}
                <span className="font-medium text-stone-gray">
                  {gameSystemName(invitation.campaign?.gameSystem || null)}
                </span>
              </div>
              {invitation.campaign?.gm && (
                <div>
                  <span className="text-warm-gray">{CAMPAIGN_ROLE_LABEL[CampaignRole.GM]}:</span>{' '}
                  <span className="font-medium text-stone-gray">
                    {invitation.campaign.gm.displayName}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Character Selection */}
          <div className="mb-6">
            <h3 className="text-lg font-semibold text-brand-ink mb-3">
              Select Characters (Optional)
            </h3>
            <p className="text-sm text-warm-gray mb-4">
              Choose which characters you'd like to bring to this campaign. You can also join without characters and add them later.
            </p>

            {loading ? (
              <div className="text-center py-8">
                <p className="text-sm text-warm-gray">Loading characters...</p>
              </div>
            ) : loadError ? (
              <div role="alert" className="text-center py-8 px-4 rounded-lg bg-parchment/50">
                <p className="text-sm text-warm-gray mb-2">
                  Your characters could not be loaded: {loadError}
                </p>
                <p className="text-xs text-warm-gray">
                  You can still join without characters and add them later.
                </p>
              </div>
            ) : characters.length === 0 ? (
              <div className="text-center py-8 px-4 rounded-lg bg-parchment/50">
                <p className="text-sm text-warm-gray mb-2">
                  No compatible characters available
                </p>
                <p className="text-xs text-warm-gray">
                  Create a new character or unassign one from another campaign to bring it here.
                </p>
              </div>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {characters.map((character) => (
                  <label
                    key={character.id}
                    className="flex items-center gap-3 p-3 rounded-lg bg-parchment/50 hover:bg-parchment cursor-pointer transition-colors"
                  >
                    <input
                      type="checkbox"
                      checked={selectedCharacterIds.includes(character.id)}
                      onChange={() => toggleCharacter(character.id)}
                      className="w-4 h-4 rounded-sm border-moss-green/30 text-brand-ink"
                    />
                    {character.tokenImageUrl ? (
                      <img
                        src={character.tokenImageUrl}
                        alt={character.name}
                        className="w-10 h-10 rounded-full object-cover border border-moss-green/20"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-moss-green/10 border border-moss-green/20 flex items-center justify-center">
                        <span className="text-sm text-brand-ink font-semibold">
                          {character.name.charAt(0).toUpperCase()}
                        </span>
                      </div>
                    )}
                    <div className="flex-1">
                      <p className="text-sm font-medium text-stone-gray">
                        {character.name}
                      </p>
                      {character.gameSystem && (
                        <p className="text-xs text-warm-gray">
                          {gameSystemName(character.gameSystem)}
                        </p>
                      )}
                    </div>
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-3">
            <button
              onClick={unlessBusy(processing, handleDecline)}
              aria-disabled={processing}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-danger/10 text-danger-ink hover:bg-danger/15 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <XCircle className="w-4 h-4" />
              Decline
            </button>
            <button
              onClick={unlessBusy(processing, handleAccept)}
              aria-disabled={processing}
              className="flex items-center gap-2 px-6 py-2 rounded-lg bg-moss-green text-brand-text hover:bg-brand-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Check className="w-4 h-4" />
              {processing ? 'Processing...' : 'Accept Invitation'}
            </button>
          </div>
      </Modal>

      <Toast message={toast.message} type={toast.type} show={toast.show} onClose={hideToast} />
    </>
  );
}

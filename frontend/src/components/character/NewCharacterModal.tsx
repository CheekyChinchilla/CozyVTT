/**
 * New Character Modal
 * Modal dialog for creating a new character with game system templates
 */

import { useState, FormEvent, useEffect, useRef } from 'react';
import ErrorLine from '@/components/common/ErrorLine';
import GameSystemsNotLoaded from '@/components/common/GameSystemsNotLoaded';
import { Loader2, User, Sparkles } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Modal } from '@/components/ui';
import type { Character, Campaign, ListedCampaign, SystemId } from '@/types';
import { campaignCharacterSystem, canNamePackage, gameSystemName } from '@/constants/game-systems';
import { offeredSystems, type StarterPreset } from '@/game-systems/registry';
import { useInstalledSystem } from '@/hooks/useInstalledSystem';
import { useUnsavedWorkGuard } from '@/hooks/useUnsavedWorkGuard';
import { SHEET_NAME_MAX } from '@/constants/sheetLimits';
import api from '@/services/api';
import { refetchGameSystemsAfterRefusal } from '@/hooks/queries';
import Button from '@/components/ui/Button';
import SignedOutNotice from '@/components/common/SignedOutNotice';
import { apiErrorMessage, apiValidationIssues, errorSummary } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';
import LoadFailed from '@/components/common/LoadFailed';

/** Set when the character was made and publishing it as a template was not. */
export interface TemplatePublishFailure {
  templateFailed: true;
  /** The server's reason, when it gave one. */
  reason?: string;
}

interface NewCharacterModalProps {
  isOpen: boolean;
  onClose: () => void;
  /**
   * The character was created. The second argument is set when Create &
   * Publish as Template made the character and failed to publish it, so the
   * page can say so once this dialog has closed.
   */
  onSuccess: (character: Character, templateFailure?: TemplatePublishFailure) => void;
  /** If provided, character will be assigned to this campaign */
  campaign?: Campaign;
  /** If provided, this game system will be pre-selected and locked */
  preselectedGameSystem?: SystemId | null;
}

export default function NewCharacterModal({
  isOpen,
  onClose,
  onSuccess,
  campaign,
  preselectedGameSystem,
}: NewCharacterModalProps) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(
    campaign?.id || null
  );
  const [gameSystem, setGameSystem] = useState<SystemId | null>(
    preselectedGameSystem || campaignCharacterSystem(campaign?.gameSystem)
  );
  const [selectedTemplate, setSelectedTemplate] = useState<string>('blank');
  const [availableCampaigns, setAvailableCampaigns] = useState<ListedCampaign[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingCampaigns, setLoadingCampaigns] = useState(false);
  const [campaignsFailed, setCampaignsFailed] = useState(false);
  const [error, setError] = useState('');

  const typed = isOpen && name.trim() !== '';
  const signedOut = useUnsavedWorkGuard(typed);

  // Fetch user's campaigns when modal opens
  useEffect(() => {
    if (isOpen && !campaign) {
      fetchUserCampaigns();
    }
  }, [isOpen, campaign]);

  // The game system follows the chosen campaign's, Flexible for a campaign
  // with none: a 5E campaign and then a Flexible one left 5E chosen, with
  // nothing locking it. A new system starts from its blank sheet. A campaign
  // on an installed package gives its package, a disabled one included; one
  // of a system this server does not have is one with none.
  const chooseCampaign = (campaignId: string | null) => {
    setSelectedCampaignId(campaignId);
    const chosen = availableCampaigns.find((c) => c.id === campaignId);
    if (!chosen) return;
    const system = campaignCharacterSystem(chosen.gameSystem);
    if (system !== gameSystem) {
      setGameSystem(system);
      setSelectedTemplate('blank');
    }
  };

  const fetchUserCampaigns = async () => {
    setLoadingCampaigns(true);
    try {
      const response = await api.listCampaigns();
      setAvailableCampaigns(response.campaigns);
      setCampaignsFailed(false);
    } catch (err) {
      console.error('Failed to fetch campaigns:', errorSummary(err));
      setCampaignsFailed(true);
    } finally {
      setLoadingCampaigns(false);
    }
  };

  const isGameSystemLocked = (): boolean => {
    // If preselected (from campaign context), lock it
    if (preselectedGameSystem !== undefined) {
      return true;
    }

    // A chosen campaign decides the system, Flexible for a campaign with none:
    // the server takes only a character of the campaign's own system.
    if (selectedCampaignId && availableCampaigns.length > 0) {
      return availableCampaigns.some((c) => c.id === selectedCampaignId);
    }

    return false;
  };

  // The chosen system's entry, with an installed package's definition
  // fetched: its presets are the starting sheets offered. A package's
  // definition is sent to the members of a campaign on it even once the
  // package is disabled.
  const installed = useInstalledSystem(gameSystem);
  const { entry } = installed;
  const offered = offeredSystems();
  const sheetsLoading = installed.definitionLoading;
  // A package whose definition the page could not have: no starting sheet to offer, so no character.
  const systemUnavailable = !sheetsLoading && (entry.kind === 'unsupported' || (entry.kind === 'package' && entry.definition === null));

  // The starting sheets of the chosen system. They are listed only once a
  // system is chosen.
  const getTemplateOptions = (): readonly StarterPreset[] =>
    entry.kind === 'unsupported' || systemUnavailable ? [] : entry.starterPresets;

  /**
   * When true, the sheet is also published as a shared template after the
   * character is created. Held in a ref rather than state because the second
   * submit button sets it immediately before the form submits, and a state
   * update would not have landed by the time handleSubmit reads it.
   */
  const alsoPublishTemplate = useRef(false);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    // Read once and cleared for every way this submit ends, so a create that
    // fails or is stopped here does not publish on the next plain Create.
    const publishTemplate = alsoPublishTemplate.current;
    alsoPublishTemplate.current = false;

    // Validation
    if (name.trim().length < 2) {
      setError('Character name must be at least 2 characters');
      return;
    }

    // The server and the sheet editors take names up to SHEET_NAME_MAX.
    if (name.trim().length > SHEET_NAME_MAX) {
      setError(`Character name can be at most ${SHEET_NAME_MAX} characters`);
      return;
    }

    setLoading(true);

    try {
      // Always fetch the template from the backend (even for 'blank') so that
      // the character is created with all required schema fields populated.
      let templateData: Record<string, unknown> = {};
      if (selectedTemplate) {
        const systemParam = gameSystem || 'null';
        const starter = await api.getStarterSheet(systemParam, selectedTemplate);
        templateData = starter.data || {};
      }

      // Create character using the api client
      const response = await api.createCharacter({
        name: name.trim(),
        campaignId: selectedCampaignId || undefined,
        gameSystem: gameSystem || undefined,
        data: templateData as unknown as import('@/types').CharacterData,
      });

      // Optionally publish the character's sheet as a shared template: the
      // sheet as the server stored it, with the name and anything else it
      // filled in, and not the starter sheet sent. Done after the character
      // exists, and failing softly: the character is the thing the user asked
      // for, so a template error must not lose it. The dialog closes either
      // way, so the failure goes to the page to say.
      let templateFailure: TemplatePublishFailure | undefined;
      if (publishTemplate) {
        try {
          await api.createCharacterTemplate({
            name: name.trim(),
            gameSystem: response.character.gameSystem ?? null,
            data: response.character.data,
          });
        } catch (templateErr) {
          void refetchGameSystemsAfterRefusal(queryClient, templateErr, response.character.gameSystem);
          const reason = apiErrorMessage(templateErr);
          templateFailure = reason ? { templateFailed: true, reason } : { templateFailed: true };
        }
      }

      // Reset form
      setName('');
      setSelectedCampaignId(campaign?.id || null);
      setGameSystem(preselectedGameSystem || campaignCharacterSystem(campaign?.gameSystem));
      setSelectedTemplate('blank');

      // Notify parent
      if (templateFailure) {
        onSuccess(response.character, templateFailure);
      } else {
        onSuccess(response.character);
      }

      // Close modal
      onClose();
    } catch (err) {
      if (saidByNotice(err)) return;
      // Show detailed validation errors if available
      const issues = apiValidationIssues(err);
      if (issues) {
        const errorList = issues
          .map((e) => `• ${e.path}: ${e.message}`)
          .join('\n');
        setError(`${apiErrorMessage(err) || 'Failed to create character. Change what is listed here and try again.'}\n\n${errorList}`);
        console.error('Validation errors:', issues);
      } else {
        setError(apiErrorMessage(err) || 'Failed to create character. Try again.');
      }
      // A package disabled or updated meanwhile: the list is fetched again,
      // and outside a campaign a package it no longer offers is no longer
      // chosen. The server's message stays shown.
      const tried = gameSystem;
      const locked = isGameSystemLocked();
      await refetchGameSystemsAfterRefusal(queryClient, err, tried);
      if (!locked && canNamePackage(tried) && !offeredSystems().some((option) => option.id === tried)) {
        setGameSystem(null);
        setSelectedTemplate('blank');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleClose = () => {
    if (!loading) {
      setName('');
      setSelectedCampaignId(campaign?.id || null);
      setGameSystem(preselectedGameSystem || campaignCharacterSystem(campaign?.gameSystem));
      setSelectedTemplate('blank');
      setError('');
      onClose();
    }
  };

  const isFormValid = name.trim().length >= 2 && !sheetsLoading && !systemUnavailable;

  return (
    <Modal open={isOpen} onClose={handleClose} title="Create New Character" icon={User} size="lg" closeDisabled={loading}>
      {signedOut && typed && (
        <SignedOutNotice kept="What you typed is still here, but the character can't be created until you sign in again." then="then come back and press Create Character." />
      )}

      {/* Error Alert */}
      {error && (
                <ErrorLine className="mb-4 bg-spirit-red/10 border border-spirit-red/30 rounded-lg p-4 max-h-60 overflow-y-auto">
                  <p className="text-sm text-danger-ink font-medium whitespace-pre-wrap font-mono">
                    {error}
                  </p>
                </ErrorLine>
              )}

              {/* Form */}
              <form onSubmit={handleSubmit} className="space-y-5">
                {/* Character Name */}
                <div>
                  <label
                    htmlFor="characterName"
                    className="block text-sm font-semibold text-ink mb-2"
                  >
                    Character Name <span className="text-danger-ink">*</span>
                  </label>
                  <input
                    type="text"
                    id="characterName"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Aria Moonshadow"
                    disabled={loading}
                    maxLength={SHEET_NAME_MAX}
                    className="input-cozy w-full disabled:opacity-50 disabled:cursor-not-allowed"
                    data-autofocus
                    required
                  />
                  <p className="mt-1 text-xs text-ink-muted">
                    Give your character a memorable name (2-{SHEET_NAME_MAX} characters)
                  </p>
                </div>

                {/* Campaign Selection (if not from campaign context) */}
                {!campaign && (
                  <div>
                    <label
                      htmlFor="campaign"
                      className="block text-sm font-semibold text-ink mb-2"
                    >
                      Campaign <span className="text-ink-muted">(optional)</span>
                    </label>
                    <select
                      id="campaign"
                      value={selectedCampaignId || ''}
                      onChange={(e) => chooseCampaign(e.target.value || null)}
                      disabled={loading || loadingCampaigns}
                      className="input-cozy w-full disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <option value="">Unassigned Character</option>
                      {availableCampaigns.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                          {c.gameSystem && ` (${gameSystemName(c.gameSystem)})`}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-xs text-ink-muted">
                      Assign to a campaign now, or leave unassigned for later
                    </p>
                    {campaignsFailed && (
                      <LoadFailed onRetry={fetchUserCampaigns} className="mt-2">
                        Your campaigns could not be loaded, so none is offered here.
                      </LoadFailed>
                    )}
                  </div>
                )}

                {/* Game System Selection */}
                <div>
                  <label
                    htmlFor="gameSystem"
                    className="block text-sm font-semibold text-ink mb-2"
                  >
                    Game System{' '}
                    {isGameSystemLocked() ? (
                      <span className="text-ink-muted">(from campaign)</span>
                    ) : (
                      <span className="text-ink-muted">(optional)</span>
                    )}
                  </label>
                  <select
                    id="gameSystem"
                    value={gameSystem || ''}
                    onChange={(e) => {
                      setGameSystem(e.target.value || null);
                      setSelectedTemplate('blank'); // Reset template when game system changes
                    }}
                    disabled={loading || isGameSystemLocked()}
                    className="input-cozy w-full disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <option value="">Flexible (No System)</option>
                    {/* The built-in systems, then each enabled package the server lists. */}
                    {offered.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                    {/* A package no longer listed (a disabled one), which only a chosen campaign gives here. */}
                    {gameSystem && !offered.some((option) => option.id === gameSystem) && (
                      <option value={gameSystem}>{gameSystemName(gameSystem)}</option>
                    )}
                  </select>
                  <p className="mt-1 text-xs text-ink-muted">
                    {isGameSystemLocked()
                      ? 'Game system is inherited from the selected campaign'
                      : 'Select a game system to use pre-built templates'}
                  </p>
                  <GameSystemsNotLoaded className="mt-2" />
                </div>

                {/* It stays in the page, so that a screen reader reads what comes into it. */}
                <p role="status" className={gameSystem && sheetsLoading ? 'text-sm text-ink-muted flex items-center gap-2' : 'empty:no-room'}>
                  {gameSystem && sheetsLoading && (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Loading starting sheets...
                    </>
                  )}
                </p>

                {gameSystem && systemUnavailable && (
                  <ErrorLine className="rounded-lg p-4 bg-danger/10 border border-danger/30 space-y-2">
                    <p className="text-sm text-danger-ink font-medium">
                      {isGameSystemLocked()
                        ? 'The game system of this campaign could not be loaded, so no character can be made in it here.'
                        : 'This game system could not be loaded, so no character can be made on it here.'}
                    </p>
                    {installed.definitionError && (
                      <Button type="button" variant="secondary" onClick={installed.retryDefinition}>
                        Try again
                      </Button>
                    )}
                  </ErrorLine>
                )}

                {/* Template Selection (only if game system is selected) */}
                {gameSystem && getTemplateOptions().length > 0 && (
                  <div>
                    <label
                      htmlFor="template"
                      className="block text-sm font-semibold text-ink mb-2"
                    >
                      Character Template
                    </label>
                    <div className="space-y-3">
                      {getTemplateOptions().map((template) => (
                        <label
                          key={template.value}
                          className={`flex items-start p-4 rounded-lg border-2 cursor-pointer transition-all ${
                            selectedTemplate === template.value
                              ? 'border-brand-ink bg-moss-green/5'
                              : 'border-field-edge hover:border-brand-ink'
                          } ${loading ? 'opacity-50 cursor-not-allowed' : ''}`}
                        >
                          <input
                            type="radio"
                            name="template"
                            value={template.value}
                            checked={selectedTemplate === template.value}
                            onChange={(e) => setSelectedTemplate(e.target.value)}
                            disabled={loading}
                            className="mt-1 mr-3"
                          />
                          <div className="flex-1">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-ink">
                                {template.label}
                              </span>
                              {template.value !== 'blank' && (
                                <Sparkles className="w-4 h-4 text-accent-ink" />
                              )}
                            </div>
                            <p className="text-sm text-ink-muted mt-1">
                              {template.description}
                            </p>
                          </div>
                        </label>
                      ))}
                    </div>
                    <p className="mt-2 text-xs text-ink-muted">
                      Templates pre-fill the character sheet with example data
                    </p>
                  </div>
                )}

                {/* Info Box */}
                <div className="rounded-lg p-4 bg-moss-green/10 border border-moss-green/30">
                  <p className="text-sm text-ink">
                    <strong className="text-brand-ink">Note:</strong> After
                    creation, the character appears in your list. Choose Edit
                    Character from its card&apos;s menu to fill in the rest of
                    its sheet.
                  </p>
                </div>

                {/* Actions */}
                <div className="flex gap-3 pt-2">
                  <Button
                    type="button"
                    onClick={handleClose}
                    disabled={loading}
                    variant="secondary" className="flex-1 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Cancel
                  </Button>

                  <Button
                    type="submit"
                    busy={loading}
                    disabled={!isFormValid}
                    className="flex-1 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin inline-block mr-2" />
                        Creating...
                      </>
                    ) : (
                      <>
                        <User className="w-4 h-4 inline-block mr-2" />
                        Create Character
                      </>
                    )}
                  </Button>
                </div>

                {/* Publish the same sheet for others to copy, in one step. */}
                <div className="pt-1">
                  <Button
                    type="submit"
                    variant="secondary"
                    busy={loading}
                    disabled={!isFormValid}
                    onClick={() => { alsoPublishTemplate.current = true; }}
                    title="Create this character and also publish it as a template others can copy"
                    className="w-full disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Create &amp; Publish as Template
                  </Button>
                </div>
              </form>
    </Modal>
  );
}

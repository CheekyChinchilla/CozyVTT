// ============================================
// Characters Page
// Character library management for players
// ============================================

import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { Plus, LogOut, Loader2, RefreshCw, Upload } from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import characterService from '@/services/character.service';
import { useStableHandler } from '@/hooks/useStableHandler';
import { useCampaignsQuery, useCharactersQuery, queryKeys, refetchGameSystemsAfterRefusal, toCharacterSummary } from '@/hooks/queries';
import CharacterCard from '@/components/character/CharacterCard';
import NewCharacterModal, { type TemplatePublishFailure } from '@/components/character/NewCharacterModal';
import DeleteCharacterModal from '@/components/character/DeleteCharacterModal';
import AssignCharacterModal from '@/components/character/AssignCharacterModal';
import ImportCharacterModal from '@/components/character/ImportCharacterModal';
import CharacterSheetViewerModal from '@/components/character/CharacterSheetViewerModal';
import ErrorLine from '@/components/common/ErrorLine';
import EmptyState from '@/components/common/EmptyState';
import type { Character, CharacterSummary, ListedCampaign } from '@/types';
import Button from '@/components/ui/Button';
import { downloadFailure } from '@/utils/downloadFailure';
import { apiErrorMessage } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';
import { canEditCharacterIn } from '@/services/permissions';
import type { CharacterData } from '@/types';
import { namesApart } from '@/utils/namesApart';

export default function CharactersPage() {
  const { logout, user } = useAuth();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { mascotUrl } = useTheme();

  // Modal states
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [selectedCharacter, setSelectedCharacter] = useState<CharacterSummary | null>(null);

  // Server resources via react-query (shared cache with DashboardPage)
  const queryClient = useQueryClient();
  const charactersQuery = useCharactersQuery();
  const campaignsQuery = useCampaignsQuery();

  const characters = charactersQuery.data ?? [];
  const campaigns = campaignsQuery.data ?? [];
  const loading = charactersQuery.isPending || campaignsQuery.isPending;
  const queryError = charactersQuery.error || campaignsQuery.error;
  const error = queryError
    ? (apiErrorMessage(queryError) || 'Failed to load characters. Reload the page to try again.')
    : '';

  const loadData = () => {
    charactersQuery.refetch();
    campaignsQuery.refetch();
  };

  // Local cache mutations mirror the previous setState behavior. The list
  // holds no sheets, as the server lists it.
  const setCharactersData = (updater: (prev: CharacterSummary[]) => CharacterSummary[]) => {
    queryClient.setQueryData<CharacterSummary[]>(queryKeys.characters, (prev) => updater(prev ?? []));
  };

  const handleCharacterCreated = (newCharacter: Character, templateFailure?: TemplatePublishFailure) => {
    setCharactersData((prev) => [toCharacterSummary(newCharacter), ...prev]);
    if (templateFailure) {
      // The dialog has closed, so the page says the half that did not happen.
      const reason = templateFailure.reason?.trim();
      let because = '.';
      if (reason) because = /[.!?]$/.test(reason) ? `: ${reason}` : `: ${reason}.`;
      showToast(
        `${newCharacter.name} was created, but it was not published as a template${because} You can retry with "Save as Template" in the editor.`,
        'warning'
      );
      return;
    }
    showSuccess('Character created successfully!');
  };

  const [viewingCharacter, setViewingCharacter] = useState<Character | null>(null);

  // Clicking a card opens the sheet to READ. Editing is a deliberate second
  // step from the Edit button on the sheet — the same shape as opening a
  // character from the campaign roster, and it means glancing at your own
  // character can no longer drop you into a form you have to back out of.
  //
  // The list carries no sheets, so the sheet is fetched each time it opens,
  // which also means it always shows the character as last saved.
  const handleView = async (character: CharacterSummary) => {
    try {
      setViewingCharacter(await characterService.getCharacter(character.id));
    } catch (err) {
      showToast(apiErrorMessage(err) || 'Failed to open the character. Try again.', 'error');
    }
  };

  const handleEdit = (character: CharacterSummary) => {
    navigate(`/characters/${character.id}/edit`);
  };

  const handleCopy = async (character: CharacterSummary) => {
    try {
      const copiedCharacter = await characterService.copyCharacter(character.id);
      setCharactersData((prev) => [toCharacterSummary(copiedCharacter), ...prev]);
      showSuccess(`${character.name} copied successfully`);
    } catch (err) {
      showToast(apiErrorMessage(err) || 'Failed to copy character. Try again.', 'error');
      void refetchGameSystemsAfterRefusal(queryClient, err, character.gameSystem);
    }
  };

  const handleDeleteClick = (character: CharacterSummary) => {
    setSelectedCharacter(character);
    setShowDeleteModal(true);
  };

  const handleDeleteConfirm = async (characterId: string) => {
    // Errors propagate to the modal, which handles the display
    await characterService.deleteCharacter(characterId);
    setCharactersData((prev) => prev.filter((c) => c.id !== characterId));
    showSuccess('Character deleted successfully');
    setShowDeleteModal(false);
    setSelectedCharacter(null);
  };

  const handleAssignClick = (character: CharacterSummary) => {
    setSelectedCharacter(character);
    setShowAssignModal(true);
  };

  const handleAssignConfirm = async (characterId: string, campaignId: string | null) => {
    // Errors propagate to the modal, which handles the display
    let updatedCharacter: Character;

    if (campaignId) {
      updatedCharacter = await characterService.assignCharacter(characterId, campaignId);
      const campaign = campaigns.find((c) => c.id === campaignId);
      showSuccess(`Assigned to ${campaign?.name || 'campaign'}`);
    } else {
      updatedCharacter = await characterService.unassignCharacter(characterId);
      showSuccess('Character unassigned');
    }

    // Update character in list
    setCharactersData((prev) =>
      prev.map((c) => (c.id === characterId ? toCharacterSummary(updatedCharacter) : c))
    );

    setShowAssignModal(false);
    setSelectedCharacter(null);
  };

  // The sheet is fetched for the export, since the list carries none.
  const handleExport = async (character: CharacterSummary) => {
    try {
      await characterService.exportCharacterJSON(await characterService.getCharacter(character.id));
      showSuccess(`Exported ${character.name}`);
    } catch (err) {
      if (saidByNotice(err)) return;
      showToast(downloadFailure(err, 'export the character'), 'error');
    }
  };

  const handleImport = async (data: { name: string; gameSystem: string | null; data: CharacterData; packageVersion?: string }) => {
    // Errors propagate to the modal, which handles the display
    const importedCharacter = await characterService.createCharacter({
      name: data.name,
      data: data.data,
      gameSystem: data.gameSystem as import('@/types').GameSystem | null,
      ...(data.packageVersion !== undefined ? { packageVersion: data.packageVersion } : {}),
    });

    setCharactersData((prev) => [toCharacterSummary(importedCharacter), ...prev]);
    showSuccess(`${data.name} imported successfully`);
    return importedCharacter.data;
  };

  const handleLogout = async () => {
    await logout();
  };

  const showSuccess = (message: string) => {
    showToast(message, 'success');
  };

  // Get campaign for a character
  const getCharacterCampaign = (character: CharacterSummary): ListedCampaign | null => {
    if (!character.campaignId) return null;
    return campaigns.find((c) => c.id === character.campaignId) || null;
  };

  // The same functions at each draw, so a card is drawn again only for its own character.
  const viewCard = useStableHandler(handleView);
  const editCard = useStableHandler(handleEdit);
  const copyCard = useStableHandler(handleCopy);
  const deleteCard = useStableHandler(handleDeleteClick);
  const assignCard = useStableHandler(handleAssignClick);
  const exportCard = useStableHandler(handleExport);

  const called = namesApart(characters.map((character) => character.name));

  return (
    <div className="min-h-page bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20">
      {/* Header */}
      <header className="bg-moss-green/10 border-b border-moss-green/20 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* Wraps so the buttons drop below the title on a phone narrower
              than both, as the dashboard's header does. */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 py-6">
            {/* Left: Logo + Title */}
            <div className="flex items-center gap-4">
              <button
                onClick={() => navigate('/dashboard')}
                className="p-2 rounded-lg bg-moss-green/10 hover:bg-moss-green/20 transition-colors"
              >
                <img src={mascotUrl} alt="CozyVTT" className="w-10 h-10 object-contain" />
              </button>
              <div>
                <h1 className="text-3xl font-bold text-brand-ink font-heading">
                  My Characters
                </h1>
                <p className="text-sm text-warm-gray">
                  Manage your character library
                </p>
              </div>
            </div>

            {/* Right: Actions */}
            <div className="flex items-center gap-3">
              <Button
                onClick={() => navigate('/dashboard')}
                variant="secondary" className="flex items-center gap-2"
              >
                <span className="hidden sm:inline">Back to Dashboard</span>
                <span className="sm:hidden">Dashboard</span>
              </Button>

              <Button
                onClick={loadData}
                busy={loading}
                variant="secondary" className="flex items-center gap-2"
                aria-label={loading ? 'Refreshing characters' : 'Refresh characters'}
                aria-busy={loading}
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span className="hidden sm:inline">Refresh</span>
              </Button>

              <Button
                onClick={handleLogout}
                variant="danger" className="flex items-center gap-2"
                aria-label="Log out of CozyVTT"
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
                <span className="hidden sm:inline">Logout</span>
              </Button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main id="main-content" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="space-y-8">


          {/* Create Character Section */}
          <section>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 mb-6">
              <h2 className="text-2xl font-semibold text-brand-ink font-heading">
                Your Characters
                {!loading && (
                  <span className="text-lg text-warm-gray ml-2">
                    ({characters.length})
                  </span>
                )}
              </h2>
              <div className="flex items-center gap-3">
                <Button
                  onClick={() => setShowImportModal(true)}
                  variant="secondary" className="flex items-center gap-2"
                >
                  <Upload className="w-5 h-5" />
                  Import
                </Button>
                <Button
                  onClick={() => setShowCreateModal(true)}
                  className="flex items-center gap-2"
                >
                  <Plus className="w-5 h-5" />
                  Create Character
                </Button>
              </div>
            </div>

            {/* Error Message */}
            {error && (
              <ErrorLine className="mb-6 bg-spirit-red/10 border border-spirit-red/30 rounded-lg p-4">
                <p className="text-sm text-danger-ink font-medium">{error}</p>
              </ErrorLine>
            )}

            {/* Loading State */}
            {loading && (
              <div className="flex flex-col items-center justify-center py-16">
                <Loader2 className="w-12 h-12 text-brand-ink animate-spin mb-4" />
                <p className="text-stone-gray">Loading your characters...</p>
              </div>
            )}

            {/* Empty State */}
            {!loading && !charactersQuery.isError && characters.length === 0 && (
              <EmptyState
                title="No characters yet"
                description="Create your first character to get started! You can create characters for any of your campaigns or prepare them for future adventures."
                action={
                  <Button
                    onClick={() => setShowCreateModal(true)}
                    className="inline-flex items-center gap-2"
                  >
                    <Plus className="w-5 h-5" />
                    Create Your First Character
                  </Button>
                }
              />
            )}

            {/* Character Grid */}
            {!loading && characters.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {characters.map((character, index) => (
                  <CharacterCard
                    key={character.id}
                    character={character}
                    called={called[index]}
                    campaign={getCharacterCampaign(character)}
                    onView={viewCard}
                    onEdit={editCard}
                    canEdit={user ? canEditCharacterIn(user, character, getCharacterCampaign(character)) : false}
                    onCopy={copyCard}
                    onDelete={deleteCard}
                    onAssign={assignCard}
                    onExport={exportCard}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Character Stats (if characters exist) */}
          {!loading && characters.length > 0 && (
            <section className="glass-panel p-6">
              <h3 className="text-lg font-semibold text-brand-ink mb-4">
                Quick Stats
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="text-center p-4 rounded-lg bg-moss-green/5">
                  <p className="text-3xl font-bold text-brand-ink">
                    {characters.filter((c) => c.campaignId).length}
                  </p>
                  <p className="text-sm text-warm-gray mt-1">Assigned to Campaigns</p>
                </div>
                <div className="text-center p-4 rounded-lg bg-spirit-purple/5">
                  <p className="text-3xl font-bold text-spirit-ink">
                    {characters.filter((c) => !c.campaignId).length}
                  </p>
                  <p className="text-sm text-warm-gray mt-1">Unassigned</p>
                </div>
                <div className="text-center p-4 rounded-lg bg-warm-amber/5">
                  <p className="text-3xl font-bold text-accent-ink">
                    {characters.filter((c) => c.gameSystem).length}
                  </p>
                  <p className="text-sm text-warm-gray mt-1">With Game System</p>
                </div>
              </div>
            </section>
          )}
        </div>
      </main>

      {/* Modals */}
      {viewingCharacter && (
        <CharacterSheetViewerModal
          character={viewingCharacter}
          campaign={getCharacterCampaign(viewingCharacter)}
          onClose={() => setViewingCharacter(null)}
          onCharacterChanged={(stored) =>
            setCharactersData((prev) => prev.map((c) => (c.id === stored.id ? toCharacterSummary(stored) : c)))
          }
        />
      )}

      <NewCharacterModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onSuccess={handleCharacterCreated}
      />

      <DeleteCharacterModal
        isOpen={showDeleteModal}
        character={selectedCharacter}
        campaign={selectedCharacter ? getCharacterCampaign(selectedCharacter) : null}
        onClose={() => {
          setShowDeleteModal(false);
          setSelectedCharacter(null);
        }}
        onConfirm={handleDeleteConfirm}
      />

      <AssignCharacterModal
        isOpen={showAssignModal}
        character={selectedCharacter}
        currentCampaign={selectedCharacter ? getCharacterCampaign(selectedCharacter) : null}
        onClose={() => {
          setShowAssignModal(false);
          setSelectedCharacter(null);
        }}
        onConfirm={handleAssignConfirm}
      />

      {showImportModal && (
        <ImportCharacterModal
          onClose={() => setShowImportModal(false)}
          onImport={handleImport}
          existingCharacterNames={characters.map((c) => c.name)}
        />
      )}
    </div>
  );
}

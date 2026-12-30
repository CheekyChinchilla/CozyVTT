/**
 * CharacterTemplatesPage
 * Browse, publish and copy shareable starter sheets.
 *
 * Every template on the instance is visible to every user — that is the point
 * of the feature. What varies is who may *edit* one: its author, an admin, or
 * a user holding the templateEditor permission.
 */

import { memo, useState } from 'react';
import GameSystemsNotLoaded from '@/components/common/GameSystemsNotLoaded';
import { useNavigate } from 'react-router';
import { Home, Plus, Loader2, Pencil, Trash2, Copy, Upload, User as UserIcon } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { useCharacterTemplatesQuery, refetchGameSystemsAfterRefusal, storeCharacterInList } from '@/hooks/queries';
import { useToast } from '@/contexts/ToastContext';
import api from '@/services/api';
import type { CharacterTemplate, CharacterTemplateSummary } from '@/types';
import { canModifyTemplate } from '@/utils/templatePermissions';
import { apiErrorMessage } from '@/utils/errors';
import { FLEXIBLE_SYSTEM_LABEL, UNSUPPORTED_SYSTEM_LABEL, isSupportedOrNoSystem } from '@/constants/game-systems';
import { isKnownSystem, offeredSystems, systemEntry } from '@/game-systems/registry';
import { useStableHandler } from '@/hooks/useStableHandler';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';
import Button from '@/components/ui/Button';
import SearchIcon from '@/components/ui/SearchIcon';
import ClearSearch from '@/components/common/ClearSearch';
import EmptyState from '@/components/common/EmptyState';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import NewCharacterTemplateModal from '@/components/character/NewCharacterTemplateModal';
import CharacterTemplateEditorModal from '@/components/character/CharacterTemplateEditorModal';
import ImportCharacterModal from '@/components/character/ImportCharacterModal';
import { namesApart } from '@/utils/namesApart';

interface TemplateCardProps {
  template: CharacterTemplateSummary;
  /** Its name for its controls, told apart from another of the same name. */
  called: string;
  canModify: boolean;
  using: boolean;
  opening: boolean;
  onUse: (template: CharacterTemplateSummary) => void;
  onEdit: (template: CharacterTemplateSummary) => void;
  onDelete: (template: CharacterTemplateSummary) => void;
}

/** One template, drawn again only when something of its own changes. */
const TemplateCard = memo(function TemplateCard({ template, called, canModify, using, opening, onUse, onEdit, onDelete }: TemplateCardProps) {
  // Named by its game system, which a package's list may bring later.
  useInstalledSystems();
  return (
    <article
      className="bg-parchment/50 border border-moss-green/20 rounded-xl p-4 shadow-md hover:shadow-xl transition-shadow flex flex-col"
    >
      <div className="flex items-start gap-3 mb-3">
        <div className="w-12 h-12 rounded-lg bg-moss-green/10 border border-moss-green/30 flex items-center justify-center overflow-hidden shrink-0">
          {template.tokenImageUrl ? (
            <img
              src={template.tokenImageUrl}
              alt=""
              className="w-full h-full object-cover"
            />
          ) : (
            <UserIcon className="w-5 h-5 text-brand-ink/40" />
          )}
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="font-semibold text-brand-ink truncate">{template.name}</h2>
          <p className="text-xs text-warm-gray truncate">
            {template.gameSystem
              ? isKnownSystem(template.gameSystem) ? systemEntry(template.gameSystem).shortLabel : UNSUPPORTED_SYSTEM_LABEL
              : FLEXIBLE_SYSTEM_LABEL}
            {' · '}
            {template.createdBy?.displayName ?? 'Unknown author'}
          </p>
        </div>
      </div>

      {template.description && (
        <p className="text-sm text-stone-gray mb-4 line-clamp-3">{template.description}</p>
      )}

      <div className="flex items-center gap-2 mt-auto pt-2">
        {/* A template of a system CozyVTT no longer supports makes no character. */}
        {isSupportedOrNoSystem(template.gameSystem) && (
          <Button
            onClick={() => onUse(template)}
            aria-label={`Use ${called}`}
            loading={using}
            className="flex items-center gap-1.5 flex-1"
          >
            <Copy className="w-4 h-4" />
            Use
          </Button>
        )}

        {canModify && (
          <>
            <Button
              onClick={() => onEdit(template)}
              loading={opening}
              variant="secondary"
              iconOnly
              aria-label={`Edit ${called}`}
              title="Edit this template"
            >
              <Pencil className="w-4 h-4" />
            </Button>
            <Button
              onClick={() => onDelete(template)}
              variant="secondary"
              iconOnly
              aria-label={`Delete ${called}`}
              title="Delete this template"
            >
              <Trash2 className="w-4 h-4" />
            </Button>
          </>
        )}
      </div>
    </article>
  );
});

// Not kept here: what is typed finds things in a list, and is sent nowhere.
export default function CharacterTemplatesPage() {
  // Names an installed package's templates, and filters by it, once the list of systems arrives.
  useInstalledSystems();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [systemFilter, setSystemFilter] = useState('');
  const [mineOnly, setMineOnly] = useState(false);

  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [editing, setEditing] = useState<CharacterTemplate | null>(null);
  const [deleting, setDeleting] = useState<CharacterTemplateSummary | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [usingId, setUsingId] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  const templatesQuery = useCharacterTemplatesQuery({
    search: search || undefined,
    gameSystem: systemFilter || undefined,
    mine: mineOnly || undefined,
  });

  const templates = templatesQuery.data?.templates ?? [];

  /** Mirrors the server rule — see utils/templatePermissions. */
  const canModify = (template: CharacterTemplateSummary) => canModifyTemplate(user, template);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['character-templates'] });

  /** Open the editor on a template, fetched with its sheet: the list carries none. */
  const handleEdit = async (summary: CharacterTemplateSummary) => {
    setOpeningId(summary.id);
    try {
      setEditing(await api.getCharacterTemplate(summary.id));
    } catch {
      showToast('Failed to open the template. Try again.', 'error');
    } finally {
      setOpeningId(null);
    }
  };

  /** Copy a template into a character owned by the current user. */
  const handleUse = async (summary: CharacterTemplateSummary) => {
    setUsingId(summary.id);
    try {
      // The list carries no sheets, so the template is fetched with its own.
      const template = await api.getCharacterTemplate(summary.id);
      const created = await api.createCharacter({
        name: template.name,
        gameSystem: template.gameSystem ?? undefined,
        data: systemEntry(template.gameSystem).sheetForNewCharacter(template.data) as never,
        tokenImageUrl: template.tokenImageUrl ?? undefined,
      });
      storeCharacterInList(queryClient, created.character);
      showToast(`Created "${created.character.name}" from this template`, 'success');
      navigate(`/characters/${created.character.id}/edit`);
    } catch (err) {
      // The server says why, such as an account already at its most characters.
      showToast(apiErrorMessage(err) || 'Failed to create a character from this template. Try again.', 'error');
      void refetchGameSystemsAfterRefusal(queryClient, err, summary.gameSystem);
    } finally {
      setUsingId(null);
    }
  };

  const copyTemplate = useStableHandler(handleUse);
  const openTemplate = useStableHandler(handleEdit);

  const handleDelete = async () => {
    if (!deleting) return;
    setIsDeleting(true);
    try {
      await api.deleteCharacterTemplate(deleting.id);
      showToast('Template deleted', 'success');
      setDeleting(null);
      refresh();
    } catch {
      showToast('Failed to delete the template. Try again.', 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  const called = namesApart(templates.map((template) => template.name));

  return (
    <div className="min-h-page bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20">
      <div className="bg-moss-green/10 border-b border-moss-green/20">
        <div className="max-w-7xl mx-auto px-6 py-6">
          {/* Wraps so the buttons drop below the heading on a phone too
              narrow for both. */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <Button
                onClick={() => navigate('/dashboard')}
                variant="secondary"
                className="flex items-center gap-2"
                title="Back to Dashboard"
              >
                <Home className="w-5 h-5" />
                <span className="hidden sm:inline">Dashboard</span>
              </Button>
              <div>
                <h1 className="text-3xl font-bold text-brand-ink mb-2">Character Templates</h1>
                <p className="text-stone-gray">
                  Starter sheets shared across this instance - copy one, or publish your own
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {/* A character export is a sheet plus a game system, which is
                  exactly what a template holds — including one exported from a
                  different instance. */}
              <Button
                onClick={() => setShowImport(true)}
                variant="secondary"
                className="flex items-center gap-2"
                title="Publish a character JSON as a template"
              >
                <Upload className="w-5 h-5" />
                <span className="hidden sm:inline">Import</span>
              </Button>
              <Button onClick={() => setShowCreate(true)} className="flex items-center gap-2">
                <Plus className="w-5 h-5" />
                <span className="max-sm:sr-only">New Template</span>
              </Button>
            </div>
          </div>
        </div>
      </div>

      <main id="main-content" className="max-w-7xl mx-auto px-6 py-8">
        {/* Filters */}
        <div className="bg-parchment/50 border border-moss-green/20 rounded-xl p-4 mb-6">
          <div className="flex flex-col lg:flex-row gap-4">
            <div className="relative flex-1">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search templates..."
                aria-label="Search templates"
                className="input-cozy w-full pl-9 pr-9"
              />
              <SearchIcon className="left-3" />
              {search && (
                <ClearSearch onClear={() => setSearch('')} />
              )}
            </div>

            <select
              value={systemFilter}
              onChange={(e) => setSystemFilter(e.target.value)}
              aria-label="Filter by game system"
              className="input-cozy lg:w-64"
            >
              <option value="">All game systems</option>
              {/* The built-in systems, then each enabled package the server lists. */}
              {offeredSystems().map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
              <option value="flexible">Flexible (No System)</option>
            </select>

            <label className="flex items-center gap-2 text-sm text-stone-gray cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={mineOnly}
                onChange={(e) => setMineOnly(e.target.checked)}
              />
              Only mine
            </label>
          </div>
          <GameSystemsNotLoaded className="mt-3" />
        </div>

        {templatesQuery.isPending ? (
          <div className="flex items-center justify-center py-16 text-stone-gray">
            <Loader2 className="w-5 h-5 animate-spin mr-2" />
            Loading templates...
          </div>
        ) : templatesQuery.error ? (
          <div role="alert">
            <EmptyState
              title="Failed to load templates"
              description="Check your connection and try again."
              action={<Button onClick={() => templatesQuery.refetch()}>Try Again</Button>}
            />
          </div>
        ) : templates.length === 0 ? (
          <EmptyState
            title={search || systemFilter || mineOnly ? 'No templates match your filters' : 'No templates yet'}
            description={
              search || systemFilter || mineOnly
                ? 'Try clearing the search or filters.'
                : 'Publish a starter sheet so others can build a character from it - useful for players who are new to the system, or who have not joined your campaign yet.'
            }
            action={
              !(search || systemFilter || mineOnly) && (
                <Button onClick={() => setShowCreate(true)} className="inline-flex items-center gap-2">
                  <Plus className="w-4 h-4" />
                  New Template
                </Button>
              )
            }
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {templates.map((template, index) => (
              <TemplateCard
                key={template.id}
                template={template}
                called={called[index]}
                canModify={canModify(template)}
                using={usingId === template.id}
                opening={openingId === template.id}
                onUse={copyTemplate}
                onEdit={openTemplate}
                onDelete={setDeleting}
              />
            ))}
          </div>
        )}
      </main>

      {showCreate && (
        <NewCharacterTemplateModal
          onClose={() => setShowCreate(false)}
          onCreated={() => {
            setShowCreate(false);
            refresh();
          }}
        />
      )}

      {showImport && (
        <ImportCharacterModal
          mode="template"
          existingCharacterNames={templates.map((t) => t.name)}
          onClose={() => setShowImport(false)}
          onImport={async ({ name, gameSystem, data, description, packageVersion }) => {
            const created = await api.createCharacterTemplate({ name, gameSystem, data, description, packageVersion });
            showToast('Template published from the imported file', 'success');
            refresh();
            return created.data;
          }}
        />
      )}

      {editing && (
        <CharacterTemplateEditorModal
          template={editing}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      )}

      <ConfirmDialog
        isOpen={deleting !== null}
        title="Delete this template?"
        message={
          deleting
            ? `"${deleting.name}" will be removed for everyone. Characters already created from it are unaffected.`
            : ''
        }
        confirmLabel="Delete"
        isLoading={isDeleting}
        onConfirm={handleDelete}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

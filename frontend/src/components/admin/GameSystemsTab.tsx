/**
 * The Admin Panel's Game Systems tab: the systems this instance holds, the
 * three CozyVTT ships first and then each package an administrator
 * installed, with what is on each; importing a package from its file; and
 * enabling, disabling, updating and removing one.
 *
 * The list is React Query's (useAdminGameSystemsQuery). After each change it
 * is fetched again, with the list every picker reads and the changed
 * package's definition, so this page offers at once what the server now
 * does. What may be done is the server's to decide: each control asks, and
 * each refusal is shown as it was sent.
 *
 * Loaded only when the tab is opened (pages/AdminPage.tsx).
 */

import { useQueryClient } from '@tanstack/react-query';
import { Loader2, Package, RefreshCw } from 'lucide-react';
import ErrorLine from '@/components/common/ErrorLine';
import Button from '@/components/ui/Button';
import { refetchAfterGameSystemChange, useAdminGameSystemsQuery } from '@/hooks/queries';
import { apiErrorMessage } from '@/utils/errors';
import { GameSystemRow, shownSystemName } from './game-systems/GameSystemRow';
import { PackageFilePanel } from './game-systems/PackageFilePanel';
import { namesApart } from '@/utils/namesApart';

/** The guide for writing a package, on the project's repository. */
const PACKAGE_GUIDE = 'https://github.com/CheekyChinchilla/CozyVTT/blob/main/docs/GAME_SYSTEM_PACKAGES.md';

interface GameSystemsTabProps {
  /** Opens the Admin Panel's Backups tab, which a removal's confirmation offers before anything is converted. */
  onOpenBackups?: () => void;
}

export default function GameSystemsTab({ onOpenBackups }: GameSystemsTabProps = {}) {
  const client = useQueryClient();
  const { data: systems, isLoading, isFetching, error, refetch } = useAdminGameSystemsQuery();
  const onChanged = (id: string) => { void refetchAfterGameSystemChange(client, id); };

  const called = namesApart((systems ?? []).map(shownSystemName));

  return (
    <div className="max-w-4xl space-y-6">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xl font-semibold text-brand-ink">Game Systems</h2>
        <Button
          onClick={() => { void refetch(); }}
          disabled={isFetching}
          variant="secondary" className="flex items-center gap-2 text-sm py-1.5 px-3"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </Button>
      </div>

      <p className="text-sm text-stone-gray">
        A game system package is a file that adds a game system beyond the three CozyVTT comes with: its character
        sheet, its starting sheets and its rolls. Once imported and enabled, GMs can choose it for a new campaign.{' '}
        <a href={PACKAGE_GUIDE} target="_blank" rel="noopener noreferrer" className="underline hover:text-brand-ink">
          How to write a game system package
        </a>
      </p>

      <div className="glass-panel p-4">
        <PackageFilePanel mode={{ kind: 'import' }} onChanged={onChanged} />
      </div>

      <section className="glass-panel overflow-hidden" aria-labelledby="game-systems-installed">
        <div className="px-4 py-3 border-b border-warm-gray/20 flex items-center gap-2">
          <Package className="w-4 h-4 text-brand-ink" aria-hidden="true" />
          <h3 id="game-systems-installed" className="font-semibold text-brand-ink text-sm">Installed game systems</h3>
        </div>
        {error ? (
          <ErrorLine className="m-4 bg-danger/10 border border-danger/30 text-danger-ink rounded-lg p-3 text-sm">
            {apiErrorMessage(error) || 'Failed to list the game systems. Reload the page to try again.'}
          </ErrorLine>
        ) : isLoading || !systems ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-6 h-6 text-brand-ink animate-spin" aria-label="Loading" />
          </div>
        ) : (
          <ul aria-label="Game systems">
            {systems.map((system, index) => <GameSystemRow key={system.id} system={system} called={called[index]} onChanged={onChanged} onOpenBackups={onOpenBackups} />)}
          </ul>
        )}
      </section>
    </div>
  );
}

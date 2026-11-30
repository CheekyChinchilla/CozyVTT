/**
 * What the creature editors show in place of a stat block they cannot edit
 * (statBlockEditing's `notHeld`): one that names an installed package whose
 * definition the page does not hold, or one holding values its package,
 * held without a `creatures` block, no longer reads.
 *
 * It asks for the package's definition (useInstalledSystem, which shares
 * the page's cache), and says the game system is loading while that is
 * fetched. Once it comes, the editor that asked draws the package's own
 * editor in its place. Where the server has none for this user (a package
 * removed, or one this campaign is not on), the page cannot read it, or the
 * package no longer describes creatures, it says the stat block cannot be
 * edited here, with **Try again** where the fetch failed. Nothing is
 * offered to edit, so nothing can be written over the creature's values in
 * another system's shape.
 */

import { useInstalledSystem } from '@/hooks/useInstalledSystem';
import Button from '@/components/ui/Button';

interface StatBlockNotHeldProps {
  /** The package the stat block names. */
  id: string;
}

export const NOT_HELD_LOADING = 'Loading game system…';
export const NOT_HELD_NOTICE = "This creature's stat block can't be edited here: its game system isn't available, or no longer describes creatures.";

export default function StatBlockNotHeld({ id }: StatBlockNotHeldProps) {
  const { definitionLoading, definitionError, retryDefinition } = useInstalledSystem(id);
  return (
    <div className="space-y-2">
      <p role="status" className="text-sm text-stone-gray italic wrap-anywhere">
        {definitionLoading ? NOT_HELD_LOADING : NOT_HELD_NOTICE}
      </p>
      {definitionError && <TryAgain onRetry={retryDefinition} />}
    </div>
  );
}

/** Fetches a definition that could not be fetched or read once more. */
export function TryAgain({ onRetry }: { onRetry: () => void }) {
  return (
    <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
      Try again
    </Button>
  );
}

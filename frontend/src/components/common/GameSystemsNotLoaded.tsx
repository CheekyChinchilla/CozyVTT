import LoadFailed from '@/components/common/LoadFailed';
import { useListedSystemsFailure } from '@/hooks/queries';

/**
 * Under a choice of game systems, while the list of those installed on this
 * server has not come: the choice holds the built-in ones alone.
 */
export default function GameSystemsNotLoaded({ className }: { className?: string }) {
  const { failed, retry } = useListedSystemsFailure();
  if (!failed) return null;
  return (
    <LoadFailed onRetry={retry} className={className}>
      Game systems added to this server could not be loaded, so they are not listed.
    </LoadFailed>
  );
}

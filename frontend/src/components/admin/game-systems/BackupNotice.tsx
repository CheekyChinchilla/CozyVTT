/**
 * The line that asks an administrator to download a backup before a change
 * nothing undoes: a removal, an update and a restore of a game system
 * package. The sentence is the change's own; the way to the Backups tab is
 * the same for each. Without `onOpenBackups` it names the tab alone.
 */

import { HardDrive } from 'lucide-react';
import Button from '@/components/ui/Button';

interface BackupNoticeProps {
  /** What to say about the change, which begins "Download a backup first:". */
  children: string;
  /** Opens the Admin Panel's Backups tab. */
  onOpenBackups?: () => void;
  disabled?: boolean;
}

export function BackupNotice({ children, onOpenBackups, disabled = false }: BackupNoticeProps) {
  return (
    <div className="space-y-2">
      <p className="font-semibold text-danger-ink">{children}</p>
      <p className="flex flex-wrap items-center gap-2">
        <span>Make one in the Admin Panel&apos;s Backups tab.</span>
        {onOpenBackups && (
          <Button type="button" variant="secondary" onClick={onOpenBackups} disabled={disabled} className="flex items-center gap-1.5 text-xs py-1 px-2">
            <HardDrive className="w-3.5 h-3.5" aria-hidden="true" />
            Open Backups
          </Button>
        )}
      </p>
    </div>
  );
}

export default BackupNotice;

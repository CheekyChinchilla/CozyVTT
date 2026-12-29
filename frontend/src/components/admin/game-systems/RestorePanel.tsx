/**
 * Restoring the version of a package its last update replaced: what the
 * server says the restore would install and change (its preview, asked for
 * when the panel opens), then **Restore** once the administrator has read
 * it. A restore is an update back to that version, held to the same rules,
 * so the preview is shown as an update's is (ChangesFromInstalled) and a
 * refusal as the server sent it. Afterwards the version it replaced is the
 * one a restore puts back, so a second restore goes forward again: the
 * sentence about what restoring does is shown with the preview only, and the
 * result names the version installed now.
 */

import { useEffect, useState } from 'react';
import { History, Loader2 } from 'lucide-react';
import Button from '@/components/ui/Button';
import { adminService } from '@/services/admin.service';
import type { AdminGameSystem, CreatureValueCounts, PackageChangeReport, PackageSummary, RetiredValueCounts } from '@/types/adminGameSystems';
import { readChangeReport, readCreatureValues, readRefusal, readRetiredValues, type GameSystemRefusal } from './answers';
import { BackupNotice } from './BackupNotice';
import { ChangeReport } from './ChangeReport';
import { ChangesFromInstalled, listIsStale } from './PackageFilePanel';
import { RefusalNotice, creatureMovedSentences, movedSentences } from './RefusalNotice';

interface RestorePanelProps {
  system: AdminGameSystem;
  /** The package's name as the row shows it. */
  name: string;
  /** The version a restore puts back, as the list gives it. */
  version: string;
  onChanged: (id: string) => void;
  /** Opens the Admin Panel's Backups tab, which the preview offers. */
  onOpenBackups?: () => void;
}

type Preview = { kind: 'loading' } | { kind: 'ready'; summary: PackageSummary } | { kind: 'refused'; refusal: GameSystemRefusal };

export function RestorePanel({ system, name, version, onChanged, onOpenBackups }: RestorePanelProps) {
  // The version this panel was opened to put back: after the restore the list names the one it replaced.
  const [putBack] = useState(version);
  const [preview, setPreview] = useState<Preview>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<GameSystemRefusal | null>(null);
  const [result, setResult] = useState<{ message: string; installed: string; changes: PackageChangeReport | null; moved: RetiredValueCounts | null; creatureValues: CreatureValueCounts | null } | null>(null);

  useEffect(() => {
    let current = true;
    adminService.previewGameSystemRestore(system.id).then(
      (summary) => { if (current) setPreview({ kind: 'ready', summary }); },
      (err: unknown) => { if (current) setPreview({ kind: 'refused', refusal: readRefusal(err, 'Failed to read the earlier version. Try again.') }); },
    );
    return () => { current = false; };
  }, [system.id]);

  const restore = async () => {
    if (busy) return;
    setRefusal(null);
    setBusy(true);
    try {
      const answer = await adminService.restoreGameSystem(system.id);
      setResult({
        message: answer.message, installed: answer.system.version ?? putBack, changes: readChangeReport(answer.changes), moved: readRetiredValues(answer.retiredValues), creatureValues: readCreatureValues(answer.creatureValues),
      });
      onChanged(system.id);
    } catch (err) {
      setRefusal(readRefusal(err, 'Failed to restore the game system. Try again.'));
      if (listIsStale(err)) onChanged(system.id);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label={`Restore ${name}`} className="space-y-3 text-xs">
      {result === null && (
        <p className="text-stone-gray wrap-anywhere">
          {`Restoring puts back version ${putBack}, the version the last update replaced. It is an update to that version: the characters and templates on ${name} are brought to it, and the version installed now becomes the one a restore puts back.`}
        </p>
      )}
      {/* Always on the page, so a screen reader hears the reading start and finish and the answer arrive. */}
      <div role="status" className="space-y-3 empty:hidden">
        {preview.kind === 'loading' && (
          <p className="flex items-center gap-2 text-warm-gray">
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            Reading the earlier version…
          </p>
        )}
        {preview.kind === 'ready' && result === null && <p className="sr-only">The preview is ready.</p>}
        {result && (
          <div className="bg-moss-green/10 border border-moss-green/30 rounded-lg p-3 space-y-2 text-stone-gray">
            <p className="text-brand-ink">{result.message}</p>
            <p className="wrap-anywhere">{`Version ${result.installed} is installed now.`}</p>
            {result.changes !== null && <ChangeReport report={result.changes} />}
            {result.moved !== null && movedSentences(result.moved).map((line) => <p key={line}>{line}</p>)}
            {result.creatureValues !== null && creatureMovedSentences(result.creatureValues).map((line) => <p key={line}>{line}</p>)}
          </div>
        )}
      </div>
      {preview.kind === 'refused' && <RefusalNotice refusal={preview.refusal} />}
      {preview.kind === 'ready' && preview.summary.installed !== null && result === null && (
        <>
          <ChangesFromInstalled installed={preview.summary.installed} version={preview.summary.version} restoring />
          <BackupNotice onOpenBackups={onOpenBackups} disabled={busy}>
            Download a backup first: a restore changes what characters and creatures hold, and it cannot be undone except by restoring a backup.
          </BackupNotice>
          <Button onClick={() => { void restore(); }} aria-label={`Restore ${name}`} disabled={busy} className="flex items-center gap-2 text-sm py-1.5 px-3">
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <History className="w-3.5 h-3.5" aria-hidden="true" />}
            Restore
          </Button>
        </>
      )}
      {refusal && <RefusalNotice refusal={refusal} />}
    </section>
  );
}

export default RestorePanel;

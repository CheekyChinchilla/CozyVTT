/**
 * Choosing a package file, previewing it and sending it: to import a new
 * game system, or to update an installed one with a new version of its file.
 * A campaign archive exported from a campaign on a package may be chosen in
 * its place: the server takes the package file out of it, and that file is
 * previewed and sent as one chosen on its own would be.
 *
 * Preview sends the file to the server, which reads it and installs nothing,
 * and shows what it answers: the file's issues, or what the file holds and
 * its blank sheet, and for an installed id what the file would change on the
 * sheets already stored and how many of them would have values moved to, or
 * brought back from, their values no longer on the sheet, and how many
 * creatures would have values written into their notes (ChangesFromInstalled,
 * which a restore's preview shows too). Import or Update then sends the same bytes the
 * preview read, so what is installed is what was previewed. Every refusal
 * is shown as the server sent it, with the issues, change report and counts
 * it carries.
 */

import { useId, useRef, useState } from 'react';
import { PACKAGE_MAX_BYTES } from '@/constants/sheetLimits';
import { apiErrorStatus } from '@/utils/errors';
import { Eye, Loader2, Upload } from 'lucide-react';
import Button from '@/components/ui/Button';
import { useToast } from '@/contexts/ToastContext';
import { adminService } from '@/services/admin.service';
import type {
  AdminGameSystem, CreatureValueCounts, InstalledComparison, PackageChangeReport, PackagePreview as Preview, PackageSummary, RetiredValueCounts,
} from '@/types/adminGameSystems';
import { readChangeReport, readCreatureValues, readCreaturesOnSystem, readIssues, readRefusal, readRetiredValues, type GameSystemRefusal } from './answers';
import { ChangeReport } from './ChangeReport';
import { PackageIssues } from './PackageIssues';
import { PackagePreview } from './PackagePreview';
import { BackupNotice } from './BackupNotice';
import { OverLimitSheets, RefusalNotice, creatureMovedSentences, creaturesSentence, movedSentences, overLimitSentence } from './RefusalNotice';

export type PackageFileMode = { kind: 'import' } | { kind: 'update'; system: AdminGameSystem; name: string };

interface Previewed {
  /** The bytes sent for the preview, sent again on Import or Update. */
  file: File;
  /** The file's text, read only once the server accepted it; null when it could not be read. */
  text: string | null;
  preview: Preview;
}

/**
 * The bytes to send for a chosen file, held so that Import or Update sends
 * what the preview read. A file past the package limit is cut one byte past
 * it without being read, and the server answers it with its own issue.
 */
async function bytesToSend(chosen: File): Promise<File> {
  const type = chosen.type || 'application/json';
  if (chosen.size > PACKAGE_MAX_BYTES) return new File([chosen.slice(0, PACKAGE_MAX_BYTES + 1)], chosen.name, { type });
  return new File([await chosen.arrayBuffer()], chosen.name, { type });
}

/** The name the package file taken out of a campaign archive is sent under, which the server does not read. */
const FROM_ARCHIVE = 'game-system.json';

/** Whether a chosen file is a ZIP archive, as a campaign archive is: its first bytes are "PK". A package's text never starts so. */
async function isArchive(chosen: File): Promise<boolean> {
  const start = new Uint8Array(await chosen.slice(0, 2).arrayBuffer());
  return start.length === 2 && start[0] === 0x50 && start[1] === 0x4b;
}

/** The package file a campaign archive carries, which the server takes out of it, to send as a package file. */
async function packageOutOf(archive: File): Promise<File> {
  const { packageFile } = await adminService.packageFromArchive(archive);
  return new File([packageFile], FROM_ARCHIVE, { type: 'application/json' });
}

/** The text of a file the server accepted, as the server reads it: UTF-8, a byte order mark dropped. Null when it cannot be read. */
async function textOf(file: File): Promise<string | null> {
  try {
    return new TextDecoder().decode(await file.arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * Whether a refusal says the list the tab shows is out of date: the
 * package is gone (404), or something on it or another of its id changed
 * meanwhile (409).
 */
export const listIsStale = (err: unknown): boolean => {
  const status = apiErrorStatus(err);
  return status === 404 || status === 409;
};

/** Whether the file can be sent under the panel's action: a file of the row's own id to Update, one of an id not installed to Import. */
function canSend(summary: PackageSummary, mode: PackageFileMode): boolean {
  return mode.kind === 'update' ? summary.id === mode.system.id : summary.installed === null;
}

/** What a file would change for the installed package of its id. */
function Comparison({ summary, mode }: { summary: PackageSummary; mode: PackageFileMode }) {
  const installed = summary.installed;
  if (mode.kind === 'update' && summary.id !== mode.system.id) {
    return (
      <p className="text-xs text-warning-ink wrap-anywhere">
        {`This file is a different game system: its id is ${summary.id}, not ${mode.system.id}.`}
      </p>
    );
  }
  if (installed === null) {
    return mode.kind === 'update'
      ? <p className="text-xs text-warm-gray">No game system with this file&apos;s id is installed.</p>
      : null;
  }
  if (mode.kind === 'import') {
    return (
      <p className="text-xs text-warm-gray wrap-anywhere">
        {`A game system with this id is installed already, version ${installed.version ?? 'unknown'}. Use Update on its row to replace it.`}
      </p>
    );
  }
  return <ChangesFromInstalled installed={installed} version={summary.version} />;
}

/**
 * What a new version would change for the installed package: the parts it
 * adds, takes away and changes, how many characters and templates would
 * have values moved to or brought back from their values no longer on the
 * sheet, how many creatures would have values written into their notes,
 * and why the server would refuse it as things stand. A restore's preview
 * is the update back to the version it puts back (`restoring`), and always
 * says that what an update wrote into creatures' notes stays there.
 */
export function ChangesFromInstalled({ installed, version, restoring = false }: { installed: InstalledComparison; version: string; restoring?: boolean }) {
  const changes = readChangeReport(installed.changes);
  const moved = readRetiredValues(installed.retiredValues);
  const creatures = readCreaturesOnSystem({ ...installed });
  const creatureValues = readCreatureValues(installed.creatureValues);
  return (
    <section aria-label={restoring ? 'What restoring changes' : 'What this file changes'} className="space-y-2 text-xs">
      <p className="text-warm-gray wrap-anywhere">
        {`Installed: version ${installed.version ?? 'unknown'}. ${restoring ? 'Restoring' : 'This file'}: version ${version}.`}
      </p>
      {changes === null
        ? <p className="text-stone-gray">The installed version cannot be read, so this file cannot be compared with it. Every value a sheet holds that the new version has no place for moves to Values no longer on the sheet, and every such value a creature holds is written into its notes. Each is kept under the name it was stored by, as the old version is not there to give its label.</p>
        : <ChangeReport report={changes} />}
      {moved !== null && movedSentences(moved).map((line) => <p key={line} className="text-stone-gray">{line}</p>)}
      {creatures !== null && <p className="text-stone-gray">{creaturesSentence(creatures)}</p>}
      {creatureValues !== null && creatureMovedSentences(creatureValues).map((line) => <p key={line} className="text-stone-gray">{line}</p>)}
      {/* Any restore may meet values an update wrote into notes: a part given back, a bound widened back, a type put back. */}
      {restoring && (
        <p className="text-stone-gray">Values an earlier update wrote into the notes of creatures, token templates and tokens stay in their notes: a restore never takes them back out, and the parts they came from start empty. A GM copies back the values they want.</p>
      )}
      {installed.updateRefused && (
        <p className="text-warning-ink">
          {`As things stand, the server would refuse this ${restoring ? 'restore' : 'update'}: ${heldBackBy(installed)}`}
        </p>
      )}
      {installed.refusal === 'retiredFull' && moved !== null && <OverLimitSheets counts={moved} />}
    </section>
  );
}

/** What the server would refuse an update for: the sheets' records past their limit. */
function heldBackBy(installed: InstalledComparison): string {
  return overLimitSentence(readRetiredValues(installed.retiredValues)?.overLimit ?? 0);
}

interface PackageFilePanelProps {
  mode: PackageFileMode;
  onChanged: (id: string) => void;
  /** Opens the Admin Panel's Backups tab, which an update's preview offers. */
  onOpenBackups?: () => void;
}

export function PackageFilePanel({ mode, onChanged, onOpenBackups }: PackageFilePanelProps) {
  const { showToast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [chosen, setChosen] = useState<File | null>(null);
  const [previewed, setPreviewed] = useState<Previewed | null>(null);
  const [busy, setBusy] = useState<'preview' | 'send' | null>(null);
  const [refusal, setRefusal] = useState<GameSystemRefusal | null>(null);
  const [result, setResult] = useState<{ message: string; changes: PackageChangeReport | null; moved: RetiredValueCounts | null; creatureValues: CreatureValueCounts | null } | null>(null);
  /** Counts the files chosen, so an answer for one no longer chosen is not shown. */
  const choice = useRef(0);

  const reset = () => {
    setPreviewed(null);
    setRefusal(null);
    setResult(null);
  };

  const preview = async () => {
    if (!chosen || busy) return;
    reset();
    setBusy('preview');
    const asked = choice.current;
    try {
      const file = (await isArchive(chosen)) ? await packageOutOf(chosen) : await bytesToSend(chosen);
      if (asked !== choice.current) return;
      const answer = await adminService.previewGameSystem(file);
      const text = answer.ok ? await textOf(file) : null;
      if (asked !== choice.current) return;
      setPreviewed({ file, text, preview: answer.ok ? answer : { ok: false, issues: readIssues(answer.issues) ?? [] } });
    } catch (err) {
      if (asked === choice.current) setRefusal(readRefusal(err, 'Failed to read the package. Choose the file again to try again.'));
    } finally {
      setBusy(null);
    }
  };

  const send = async () => {
    if (!previewed || busy) return;
    setRefusal(null);
    setResult(null);
    setBusy('send');
    try {
      if (mode.kind === 'import') {
        const { message, system } = await adminService.importGameSystem(previewed.file);
        showToast(message, 'success');
        setChosen(null);
        setPreviewed(null);
        if (inputRef.current) inputRef.current.value = '';
        onChanged(system.id);
      } else {
        const answer = await adminService.updateGameSystem(mode.system.id, previewed.file);
        setResult({
          message: answer.message, changes: readChangeReport(answer.changes), moved: readRetiredValues(answer.retiredValues), creatureValues: readCreatureValues(answer.creatureValues),
        });
        setPreviewed(null);
        onChanged(mode.system.id);
      }
    } catch (err) {
      setRefusal(readRefusal(err, mode.kind === 'import' ? 'Failed to import the game system. Try again.' : 'Failed to update the game system. Try again.'));
      const sentId = mode.kind === 'update' ? mode.system.id : previewed.preview.ok ? previewed.preview.summary.id : null;
      if (listIsStale(err) && sentId !== null) onChanged(sentId);
    } finally {
      setBusy(null);
    }
  };

  const accepted = previewed?.preview.ok ? previewed.preview.summary : null;
  const action = mode.kind === 'import' ? 'Import' : 'Update';
  /** Each installed package's row may have this panel open under it. */
  const ofRow = mode.kind === 'import' ? '' : `: ${mode.name}`;

  return (
    <section
      aria-labelledby={mode.kind === 'import' ? titleId : undefined}
      aria-label={mode.kind === 'update' ? `Update ${mode.name}` : undefined}
      className="space-y-3"
    >
      {mode.kind === 'import' && (
        <h3 id={titleId} className="font-semibold text-brand-ink text-sm">Import a game system</h3>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={inputRef}
          type="file"
          accept=".json,application/json,.cozyvtt,.zip"
          aria-label="Package file or campaign archive"
          className="hidden"
          onChange={(e) => {
            choice.current += 1;
            setChosen(e.target.files?.[0] ?? null);
            reset();
          }}
        />
        <Button
          onClick={() => inputRef.current?.click()}
          aria-label={`${chosen ? 'Change File' : 'Choose File'}${ofRow}`}
          disabled={busy !== null}
          variant="secondary" className="flex items-center gap-2 text-sm py-1.5 px-3"
        >
          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
          {chosen ? 'Change File' : 'Choose File'}
        </Button>
        <Button
          onClick={() => { void preview(); }}
          aria-label={`Preview${ofRow}`}
          busy={busy !== null}
          disabled={!chosen}
          variant="secondary" className="flex items-center gap-2 text-sm py-1.5 px-3"
        >
          {busy === 'preview' ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Eye className="w-3.5 h-3.5" aria-hidden="true" />}
          Preview
        </Button>
        {chosen && <span className="text-xs text-warm-gray font-mono min-w-0 wrap-anywhere">{chosen.name}</span>}
      </div>
      {!chosen && (
        <p className="text-xs text-warm-gray">
          A package&apos;s <span className="font-mono">.json</span> file, or a campaign archive (<span className="font-mono">.cozyvtt</span>) exported from a campaign on the game system.
        </p>
      )}

      {previewed && !previewed.preview.ok && (
        <div className="bg-danger/10 border border-danger/30 text-danger-ink rounded-lg p-3 text-xs space-y-2">
          <p>CozyVTT cannot read this file as a game system package:</p>
          <PackageIssues issues={previewed.preview.issues} />
        </div>
      )}

      {previewed && accepted && (
        <div className="space-y-3 border border-moss-green/20 rounded-lg p-3">
          <Comparison summary={accepted} mode={mode} />
          <PackagePreview summary={accepted} text={previewed.text} />
          {canSend(accepted, mode) && mode.kind === 'update' && (
            <div className="text-xs">
              <BackupNotice onOpenBackups={onOpenBackups} disabled={busy !== null}>
                Download a backup first: an update changes what characters and creatures hold, and it cannot be undone except by restoring a backup.
              </BackupNotice>
            </div>
          )}
          {canSend(accepted, mode) && (
            <Button onClick={() => { void send(); }} busy={busy !== null} className="flex items-center gap-2 text-sm py-1.5 px-3">
              {busy === 'send' && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
              {action}
            </Button>
          )}
        </div>
      )}

      {refusal && <RefusalNotice refusal={refusal} />}

      {/* Always on the page, so a screen reader hears a preview start, a preview finish and an answer arrive:
          out of sight while empty, since a hidden one is not listened at. */}
      <div role="status" className="space-y-3 empty:no-room">
        {busy === 'preview' && <p className="sr-only">Reading the file.</p>}
        {previewed && !busy && <p className="sr-only">{previewed.preview.ok ? 'The preview is ready.' : 'The file cannot be read as a game system package.'}</p>}
        {result && (
          <div className="bg-moss-green/10 border border-moss-green/30 rounded-lg p-3 text-xs space-y-2 text-stone-gray">
            <p className="text-brand-ink">{result.message}</p>
            {result.changes !== null && <ChangeReport report={result.changes} />}
            {result.moved !== null && movedSentences(result.moved).map((line) => <p key={line}>{line}</p>)}
            {result.creatureValues !== null && creatureMovedSentences(result.creatureValues).map((line) => <p key={line}>{line}</p>)}
          </div>
        )}
      </div>
    </section>
  );
}

export default PackageFilePanel;

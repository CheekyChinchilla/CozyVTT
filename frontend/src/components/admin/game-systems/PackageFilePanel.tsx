/**
 * Choosing a package file, previewing it and sending it: to import a new
 * game system, or to update an installed one with a new version of its file.
 *
 * Preview sends the file to the server, which reads it and installs nothing,
 * and shows what it answers: the file's issues, or what the file holds and
 * its blank sheet, and for an installed id what the file would change on the
 * sheets already stored. Import or Update then sends the same bytes the
 * preview read, so what is installed is what was previewed. Every refusal
 * is shown as the server sent it, with the issues, change report and counts
 * it carries.
 */

import { useId, useRef, useState } from 'react';
import { Eye, Loader2, Upload } from 'lucide-react';
import Button from '@/components/ui/Button';
import { useToast } from '@/contexts/ToastContext';
import { adminService } from '@/services/admin.service';
import type { AdminGameSystem, PackageChangeReport, PackagePreview as Preview, PackageSummary } from '@/types/adminGameSystems';
import { readChangeReport, readIssues, readRefusal, type GameSystemRefusal } from './answers';
import { ChangeReport } from './ChangeReport';
import { PackageIssues } from './PackageIssues';
import { PackagePreview } from './PackagePreview';
import { RefusalNotice, sheetsSentence } from './RefusalNotice';

export type PackageFileMode = { kind: 'import' } | { kind: 'update'; system: AdminGameSystem; name: string };

interface Previewed {
  /** The bytes sent for the preview, sent again on Import or Update. */
  file: File;
  text: string;
  preview: Preview;
}

/** What a file would change for the installed package of its id. */
function Comparison({ summary, mode }: { summary: PackageSummary; mode: PackageFileMode }) {
  const installed = summary.installed;
  if (installed === null) {
    return mode.kind === 'update'
      ? <p className="text-xs text-warm-gray">No game system with this file&apos;s id is installed.</p>
      : null;
  }
  if (mode.kind === 'import') {
    return (
      <p className="text-xs text-warm-gray wrap-anywhere">
        {`A game system with this id is installed, version ${installed.version ?? 'unknown'}. Use Update on its row to replace it.`}
      </p>
    );
  }
  const changes = readChangeReport(installed.changes);
  return (
    <section aria-label="What this file changes" className="space-y-2 text-xs">
      <p className="text-warm-gray wrap-anywhere">
        {`Installed: version ${installed.version ?? 'unknown'}. This file: version ${summary.version}.`}
      </p>
      {changes === null
        ? <p className="text-stone-gray">The installed package cannot be read, so what this file changes cannot be shown.</p>
        : <ChangeReport report={changes} />}
      {installed.updateRefused && (
        <p className="text-warning-ink">
          {`As things stand, the server would refuse this update: ${sheetsSentence(installed)}`}
        </p>
      )}
    </section>
  );
}

export function PackageFilePanel({ mode, onChanged }: { mode: PackageFileMode; onChanged: (id: string) => void }) {
  const { showToast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [chosen, setChosen] = useState<File | null>(null);
  const [previewed, setPreviewed] = useState<Previewed | null>(null);
  const [busy, setBusy] = useState<'preview' | 'send' | null>(null);
  const [refusal, setRefusal] = useState<GameSystemRefusal | null>(null);
  const [result, setResult] = useState<{ message: string; changes: PackageChangeReport | null } | null>(null);

  const reset = () => {
    setPreviewed(null);
    setRefusal(null);
    setResult(null);
  };

  const preview = async () => {
    if (!chosen || busy) return;
    reset();
    setBusy('preview');
    try {
      const bytes = await chosen.arrayBuffer();
      const file = new File([bytes], chosen.name, { type: chosen.type || 'application/json' });
      const answer = await adminService.previewGameSystem(file);
      // The server reads the file as UTF-8 and drops a byte order mark, as the decoder does.
      const text = new TextDecoder().decode(bytes);
      setPreviewed({ file, text, preview: answer.ok ? answer : { ok: false, issues: readIssues(answer.issues) ?? [] } });
    } catch (err) {
      setRefusal(readRefusal(err, 'Failed to read the package'));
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
        setResult({ message: answer.message, changes: readChangeReport(answer.changes) });
        setPreviewed(null);
        onChanged(mode.system.id);
      }
    } catch (err) {
      setRefusal(readRefusal(err, mode.kind === 'import' ? 'Failed to import the game system' : 'Failed to update the game system'));
    } finally {
      setBusy(null);
    }
  };

  const accepted = previewed?.preview.ok ? previewed.preview.summary : null;
  const action = mode.kind === 'import' ? 'Import' : 'Update';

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
          accept=".json,application/json"
          aria-label="Package file"
          className="hidden"
          onChange={(e) => {
            setChosen(e.target.files?.[0] ?? null);
            reset();
          }}
        />
        <Button onClick={() => inputRef.current?.click()} variant="secondary" className="flex items-center gap-2 text-sm py-1.5 px-3">
          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
          {chosen ? 'Change File' : 'Choose File'}
        </Button>
        <Button
          onClick={() => { void preview(); }}
          disabled={!chosen || busy !== null}
          variant="secondary" className="flex items-center gap-2 text-sm py-1.5 px-3"
        >
          {busy === 'preview' ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Eye className="w-3.5 h-3.5" aria-hidden="true" />}
          Preview
        </Button>
        {chosen && <span className="text-xs text-warm-gray font-mono min-w-0 wrap-anywhere">{chosen.name}</span>}
      </div>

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
          <Button onClick={() => { void send(); }} disabled={busy !== null} className="flex items-center gap-2 text-sm py-1.5 px-3">
            {busy === 'send' && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
            {action}
          </Button>
        </div>
      )}

      {refusal && <RefusalNotice refusal={refusal} />}

      {result && (
        <div role="status" className="bg-moss-green/10 border border-moss-green/30 rounded-lg p-3 text-xs space-y-2 text-stone-gray">
          <p className="text-brand-ink">{result.message}</p>
          {result.changes !== null && <ChangeReport report={result.changes} />}
        </div>
      )}
    </section>
  );
}

export default PackageFilePanel;

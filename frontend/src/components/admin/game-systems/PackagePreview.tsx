/**
 * A package file the server accepted, before it is imported or installed
 * as an update: what the server read from it, its starting sheets, and its
 * blank sheet drawn by the sheet a player sees (PackageSheetView),
 * read-only.
 *
 * The preview's answer carries no definition, so the sheet is drawn from
 * the file's own text: the same bytes the server read and will be sent
 * again on Import or Update, read only once the server accepted them, and
 * built into an entry that nothing holds (previewEntry). If the text cannot
 * be built into one, the sheet is not drawn and the rest is shown.
 *
 * Everything the package names is drawn as text.
 */

import { useMemo } from 'react';
import type { Character, CharacterData } from '@/types';
import type { PackageSummary } from '@/types/adminGameSystems';
import type { SystemPackage } from '@/utils/rules/packageDefinition';
import { previewEntry } from '@/game-systems/installedSystems';
import ErrorBoundary from '@/components/common/ErrorBoundary';
import { PackageSheetView } from '@/components/character-sheets/package/PackageSheetView';

/** The starting sheet the server adds first, by the key it answers it under. */
const BLANK = 'blank';

/**
 * Whether the text writes any key with an escape (`"\u0061"`). The browser's
 * JSON.parse can read such a key as another one, as the server's does
 * (backend/src/utils/jsonExact.ts, which reads them one by one); the page
 * does not draw such a file's sheet. Read once, a character at a time: a
 * key is a string followed by a colon, past any spaces.
 */
export function holdsEscapedKey(text: string): boolean {
  let i = 0;
  while (i < text.length) {
    if (text[i] !== '"') {
      i++;
      continue;
    }
    let escaped = false;
    i++;
    while (i < text.length && text[i] !== '"') {
      if (text[i] === '\\') {
        escaped = true;
        i += 2;
      } else {
        i++;
      }
    }
    i++;
    let next = i;
    while (next < text.length && ' \t\n\r'.includes(text[next])) next++;
    if (escaped && text[next] === ':') return true;
  }
  return false;
}

/** The file's text as a package of the summary's id, or null when it is not one or a key in it is written with an escape. */
function definitionOf(text: string | null, id: string): SystemPackage | null {
  if (text === null || holdsEscapedKey(text)) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    // The server read these same bytes and accepted them as a package of this id.
    return (parsed as { id?: unknown }).id === id ? parsed as SystemPackage : null;
  } catch {
    return null;
  }
}

function BlankSheet({ summary, text }: { summary: PackageSummary; text: string | null }) {
  const entry = useMemo(() => {
    const definition = definitionOf(text, summary.id);
    if (definition === null) return null;
    try {
      return previewEntry(definition, summary.checksum);
    } catch {
      return null;
    }
  }, [text, summary.id, summary.checksum]);
  const character = useMemo<Character>(() => ({
    id: 'preview', userId: '', campaignId: null, gameSystem: summary.id, name: 'Blank sheet', tokenImageUrl: null,
    data: (summary.startingSheets.find((sheet) => sheet.key === BLANK)?.data ?? {}) as CharacterData,
    createdAt: '', updatedAt: '',
  }), [summary]);

  const notDrawn = <p className="text-xs text-warm-gray">The blank sheet cannot be drawn here.</p>;
  if (entry === null) return notDrawn;
  return (
    <section aria-label="Blank sheet" className="relative max-h-[32rem] overflow-y-auto rounded-lg">
      <ErrorBoundary fallback={notDrawn}>
        {/* The administrator sees every part, the GM's included, as the GM of a campaign on it would. */}
        <PackageSheetView character={character} entry={entry} readerIsGm />
      </ErrorBoundary>
    </section>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2">
      <dt className="text-warm-gray shrink-0">{label}</dt>
      <dd className="text-stone-gray min-w-0 wrap-anywhere">{value}</dd>
    </div>
  );
}

export function PackagePreview({ summary, text }: { summary: PackageSummary; text: string | null }) {
  return (
    <div className="space-y-3">
      <div className="space-y-1 text-xs">
        <p className="text-sm font-semibold text-brand-ink wrap-anywhere">{summary.name}</p>
        <dl className="space-y-0.5">
          <Detail label="Id" value={summary.id} />
          <Detail label="Version" value={summary.version} />
          {summary.authors.length > 0 && <Detail label="Authors" value={summary.authors.join(', ')} />}
          <Detail label="Licence" value={summary.licenceName} />
        </dl>
        {summary.description !== null && <p className="text-stone-gray whitespace-pre-wrap wrap-anywhere">{summary.description}</p>}
      </div>
      <div className="text-xs">
        <p className="text-warm-gray">Starting sheets</p>
        <ul className="list-disc pl-5 text-stone-gray wrap-anywhere">
          {summary.startingSheets.map((sheet) => <li key={sheet.key}>{sheet.name}</li>)}
        </ul>
      </div>
      <BlankSheet summary={summary} text={text} />
    </div>
  );
}

export default PackagePreview;

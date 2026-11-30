/**
 * A refusal from the administrator's game system routes, as the server sent
 * it, with what it carries: a refused file's issues, an update's change
 * report and the sheets on the system, and what is on a system whose
 * removal was refused.
 */

import { AlertCircle } from 'lucide-react';
import type { CreatureValueCounts, GameSystemCounts, HeavyAccount, OverLimitSheet, RetiredValueCounts } from '@/types/adminGameSystems';
import type { CreaturesOnSystem, GameSystemRefusal } from './answers';
import { ChangeReport } from './ChangeReport';
import { PackageIssues } from './PackageIssues';
import { removalSentences } from './RemovalDialog';

export const COUNT_LABELS: readonly [keyof GameSystemCounts, string][] = [
  ['campaigns', 'Campaigns'],
  ['characters', 'Characters'],
  ['characterTemplates', 'Templates'],
  ['creatures', 'Creatures'],
];

const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** How many sheets are on a system, as a sentence. */
export function sheetsSentence({ characters, characterTemplates }: { characters: number; characterTemplates: number }): string {
  return `${count(characters, 'character', 'characters')} and ${count(characterTemplates, 'character template', 'character templates')} are on this game system.`;
}

/**
 * What a new version does to the values on a system's sheets, a sentence
 * for the values moved to "Values no longer on the sheet" and one for those
 * brought back; none for what does not happen.
 */
export function movedSentences({ characters, characterTemplates }: RetiredValueCounts): string[] {
  const sheets = (characterCount: number, templateCount: number) =>
    `${count(characterCount, 'character', 'characters')} and ${count(templateCount, 'character template', 'character templates')}`;
  return [
    ...(characters.moved + characterTemplates.moved > 0
      ? [`Values this version has no place for move to Values no longer on the sheet on ${sheets(characters.moved, characterTemplates.moved)}.`]
      : []),
    ...(characters.back + characterTemplates.back > 0
      ? [`Values come back from Values no longer on the sheet on ${sheets(characters.back, characterTemplates.back)}.`]
      : []),
  ];
}

/**
 * What a new version does to the values the creatures on a system keep: a
 * sentence for the creatures, token templates and tokens whose values it
 * has no place for, which are written into their notes, and one for those
 * whose notes and traits cannot hold all of it; none for what does not
 * happen.
 */
export function creatureMovedSentences({ creatures, tokenTemplates, tokens }: CreatureValueCounts): string[] {
  const kinds = (pick: (moves: { moved: number; cut: number }) => number) =>
    `${count(pick(creatures), 'creature', 'creatures')}, ${count(pick(tokenTemplates), 'token template', 'token templates')} and ${count(pick(tokens), 'token', 'tokens')}`;
  const moved = creatures.moved + tokenTemplates.moved + tokens.moved;
  const cut = creatures.cut + tokenTemplates.cut + tokens.cut;
  return [
    ...(moved > 0
      ? [`Values this version has no place for are written into the notes of ${kinds((moves) => moves.moved)}, under the names they had; the values that fit stay where they are.`]
      : []),
    ...(cut > 0
      ? [`The notes and traits of ${count(cut, 'creature, token template or token', 'creatures, token templates or tokens')} cannot hold all of it, and the rest is cut.`]
      : []),
  ];
}

/** How many sheets already keep as many values no longer on the sheet as one can, as a sentence. */
export function overLimitSentence(overLimit: number): string {
  return `${count(overLimit, 'character or character template already keeps', 'characters and character templates already keep')} as many values no longer on the sheet as a sheet can.`;
}

const KIND_NAMES: Record<OverLimitSheet['kind'], string> = { character: 'Character', characterTemplate: 'Character template' };

/** One sheet past its limit, as a line: its kind, its name, a character's owner and its id. */
function overLimitLine({ kind, id, name, owner }: OverLimitSheet): string {
  const owned = owner === null ? '' : `, owned by ${owner.displayName} (${owner.email})`;
  return `${KIND_NAMES[kind]}: ${name}${owned}, id ${id}`;
}

/** The sheets past their limit an answer names, and how many more there are. Every text is shown as text. */
export function OverLimitSheets({ counts }: { counts: RetiredValueCounts }) {
  if (counts.overLimitSheets.length === 0) return null;
  const more = counts.overLimit - counts.overLimitSheets.length;
  return (
    <div className="space-y-1">
      <ul aria-label="Sheets that keep as many values no longer on the sheet as they can" className="list-disc pl-5 space-y-0.5 wrap-anywhere">
        {counts.overLimitSheets.map((sheet) => <li key={`${sheet.kind}:${sheet.id}`}>{overLimitLine(sheet)}</li>)}
      </ul>
      {more > 0 && <p>{`and ${more.toLocaleString()} more`}</p>}
    </div>
  );
}

/** How many creatures, token templates and tokens carry a system's stat blocks, as a sentence. */
export function creaturesSentence({ creatures, tokenTemplates, creatureTokens }: CreaturesOnSystem): string {
  return `${count(creatures, 'creature', 'creatures')}, ${count(tokenTemplates, 'token template', 'token templates')} and ${count(creatureTokens, 'token', 'tokens')} with its stat blocks are on this game system.`;
}

/** A stored size in plain words. */
function sizeText(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toLocaleString(undefined, { maximumFractionDigits: 1 })} MB`;
  return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString()} KB`;
}

/** Who holds the most on the package, from a change or a preview that ran out of time, and what the administrator can do. Every text is shown as text. */
export function HeaviestAccounts({ accounts }: { accounts: HeavyAccount[] }) {
  if (accounts.length === 0) return null;
  return (
    <div className="space-y-1">
      <p>These accounts hold the most on this game system. Ask them to trim or delete characters and templates they no longer need, or delete an account in the Users tab, then try again.</p>
      <ul aria-label="Accounts that hold the most on this game system" className="list-disc pl-5 space-y-0.5 wrap-anywhere">
        {accounts.map((account) => (
          <li key={account.email}>{`${account.displayName} (${account.email}): ${count(account.sheets, 'sheet', 'sheets')}, ${sizeText(account.bytes)}`}</li>
        ))}
      </ul>
    </div>
  );
}

export function RefusalNotice({ refusal }: { refusal: GameSystemRefusal }) {
  return (
    <div role="alert" className="bg-danger/10 border border-danger/30 text-danger-ink rounded-lg p-3 text-xs space-y-2 wrap-anywhere">
      <p className="flex items-start gap-2">
        <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
        <span>{refusal.message}</span>
      </p>
      {refusal.issues !== null && refusal.issues.length > 0 && <PackageIssues issues={refusal.issues} />}
      {refusal.changes !== null && <ChangeReport report={refusal.changes} />}
      {refusal.sheets !== null && <p>{sheetsSentence(refusal.sheets)}</p>}
      {refusal.retiredValues !== null && refusal.retiredValues.overLimit > 0 && (
        <>
          <p>{overLimitSentence(refusal.retiredValues.overLimit)}</p>
          <OverLimitSheets counts={refusal.retiredValues} />
        </>
      )}
      <HeaviestAccounts accounts={refusal.heaviestAccounts} />
      {refusal.removal !== null && (
        <ul className="list-disc pl-5 space-y-0.5">
          {removalSentences(refusal.removal).map((sentence) => <li key={sentence}>{sentence}</li>)}
        </ul>
      )}
    </div>
  );
}

export default RefusalNotice;

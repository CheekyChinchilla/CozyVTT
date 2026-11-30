/**
 * The confirmation of removing a game system package that something is on.
 * The server converts everything on it in one go (DELETE
 * /api/admin/game-systems/:id with `confirmId`), and nothing undoes that,
 * so before the administrator confirms this says every count the server
 * gave (GET .../removal) in words, asks for a backup first with a way to
 * the Backups tab, and takes the package's id typed in a box: **Remove**
 * is offered only once it matches. One the server would refuse (its
 * package cannot be read) says why and offers no **Remove**.
 *
 * A package's name and id are its author's text, shown as text.
 */

import { useId, useState } from 'react';
import { HardDrive, Loader2, Trash2 } from 'lucide-react';
import { Button, Modal } from '@/components/ui';
import type { RemovalCounts, RemovalPreview } from '@/types/adminGameSystems';

const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Each count the server gave, as a sentence saying what the removal does with it. */
export function removalSentences(counts: RemovalCounts): string[] {
  const {
    campaigns, characters, characterTemplates, creatureTemplates, tokenTemplates, tokens, gmOnlyToNotes, gmOnlyDropped, creatureValuesCut,
    restToGmNotes, restToFurtherSheets, everyValueToGmNotes,
  } = counts;
  // Said only where there is one: most removals have none.
  const sheetsTooFull = [
    restToGmNotes === 0 ? null : `${count(restToGmNotes, 'character in a campaign holds', 'characters in a campaign hold')} more than a Flexible sheet can. What does not fit will go to a personal note of the campaign's GM, and the sheet will say so; the player cannot read that note.`,
    restToFurtherSheets === 0 ? null : `${count(restToFurtherSheets, 'character in no campaign or character template holds', 'characters in no campaign or character templates hold')} more than a Flexible sheet can. What does not fit will go onto further sheets of the same name, numbered from part 2.`,
    everyValueToGmNotes === 0 ? null : `${count(everyValueToGmNotes, 'character in a campaign', 'characters in a campaign')} cannot be converted part by part, so which values only the GM reads cannot be told. Every value will go to a personal note of the campaign's GM.`,
  ].filter((sentence): sentence is string => sentence !== null);
  return [
    `${count(campaigns, 'campaign', 'campaigns')} will have no game system, and go on as before.`,
    `${count(characters, 'character', 'characters')} and ${count(characterTemplates, 'character template', 'character templates')} will become Flexible sheets holding every value; worked-out values and roll buttons are not kept.`,
    `${count(creatureTemplates, 'creature', 'creatures')}, ${count(tokenTemplates, 'token template', 'token templates')} and ${count(tokens, 'token', 'tokens')} will name no game system, with their values written into their notes, and past them into further traits.`,
    `${count(gmOnlyToNotes, 'value', 'values')} only the GM reads will go to the notes of the GM of the character's campaign.`,
    `${count(gmOnlyDropped, 'value', 'values')} only the GM reads will be deleted: they are on characters in no campaign, or on templates, so there is no GM to keep them.`,
    creatureValuesCut === 1
      ? '1 creature, token template or token holds more values than its stat block has room for, even past its notes, so what does not fit will be cut.'
      : `${creatureValuesCut.toLocaleString()} creatures, token templates or tokens hold more values than their stat block has room for, even past their notes, so what does not fit will be cut.`,
    ...sheetsTooFull,
  ];
}

/** Why the server would refuse the removal as things stand; null when it would not. */
export function removalRefusal(preview: RemovalPreview): string | null {
  if (preview.unreadable) return 'The installed package cannot be read, so what is on it cannot be converted. It cannot be removed while anything is on it.';
  return null;
}

interface RemovalDialogProps {
  /** The package's name, as the list shows it. */
  name: string;
  /** Its id, which the administrator types to confirm. */
  id: string;
  preview: RemovalPreview;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** Opens the Admin Panel's Backups tab; without it, the dialog names the tab alone. */
  onOpenBackups?: () => void;
}

export function RemovalDialog({ name, id, preview, busy, onConfirm, onCancel, onOpenBackups }: RemovalDialogProps) {
  const [typed, setTyped] = useState('');
  const boxId = useId();
  const refusal = removalRefusal(preview);
  // Exactly, as the server compares confirmId with the id.
  const matches = typed === id;
  const cancel = () => { if (!busy) onCancel(); };

  return (
    <Modal
      open
      onClose={cancel}
      title={`Remove ${name}`}
      icon={Trash2}
      size="md"
      layer="overlay"
      closeDisabled={busy}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={cancel} disabled={busy}>Cancel</Button>
          {refusal === null && (
            <Button
              type="button"
              variant="danger"
              onClick={onConfirm}
              disabled={!matches || busy}
              aria-busy={busy}
              className="flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              Remove
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-3 text-sm text-ink-secondary wrap-anywhere">
        <p>
          {name} is in use. Removing it converts everything on it to what CozyVTT keeps without a game system. Nothing
          else on it is deleted.
        </p>
        <ul className="list-disc pl-5 space-y-1" aria-label="What the removal does">
          {removalSentences(preview.counts).map((sentence) => <li key={sentence}>{sentence}</li>)}
        </ul>
        <p className="font-semibold text-danger-ink">
          Download a backup first: a removal cannot be undone, and a backup is the only way back.
        </p>
        <p className="flex flex-wrap items-center gap-2">
          <span>Make one in the Admin Panel&apos;s Backups tab.</span>
          {onOpenBackups && (
            <Button type="button" variant="secondary" onClick={onOpenBackups} disabled={busy} className="flex items-center gap-1.5 text-xs py-1 px-2">
              <HardDrive className="w-3.5 h-3.5" aria-hidden="true" />
              Open Backups
            </Button>
          )}
        </p>
        {refusal !== null ? (
          <p role="alert" className="bg-danger/10 border border-danger/30 text-danger-ink rounded-lg p-3">{refusal}</p>
        ) : (
          <div>
            <label htmlFor={boxId} className="block font-semibold text-danger-ink mb-1.5">
              Type <span className="font-mono bg-danger/10 px-1 rounded-sm">{id}</span> to confirm:
            </label>
            <input
              id={boxId}
              type="text"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              disabled={busy}
              className="input-cozy w-full pointer-coarse:min-h-11 border-danger/30 focus:border-danger/60 focus:ring-danger/20"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        )}
      </div>
    </Modal>
  );
}

export default RemovalDialog;

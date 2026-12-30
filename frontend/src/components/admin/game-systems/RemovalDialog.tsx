/**
 * The confirmation of removing a game system package that something is on.
 * The server converts everything on it in one go (DELETE
 * /api/admin/game-systems/:id with `confirmId`), and nothing undoes that,
 * so before the administrator confirms this says what happens to each kind
 * of thing the server counted on the package (GET .../removal), leaving out
 * a kind there is none of; that importing the package again does not turn
 * it back; asks for a backup first with a way to the Backups tab, and says
 * a restored backup takes the whole server back; and takes the package's id
 * typed in a box: **Remove** is offered only once it matches, and a line
 * beside it says so while it is off. Where the installed package cannot be
 * read, it says how what is on it is converted all the same.
 *
 * A package's name and id are its author's text, shown as text.
 */

import { useId, useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import KeptWhileSignedOut from '@/components/common/KeptWhileSignedOut';
import { Button, Modal } from '@/components/ui';
import type { RemovalCounts, RemovalPreview } from '@/types/adminGameSystems';
import { BackupNotice } from './BackupNotice';
import { count, countList, joinAnd } from './wording';

/**
 * What the removal does with each thing on the package, one sentence for
 * each kind there is something of and none for a kind there is none of, in
 * the words a person uses ("Flexible sheet" is glossed where it first
 * comes).
 */
export function removalSentences(counts: RemovalCounts): string[] {
  const {
    campaigns, characters, characterTemplates, creatureTemplates, tokenTemplates, tokens, gmOnlyToNotes, gmOnlyDropped, creatureValuesCut,
    restToGmNotes, restToFurtherSheets, everyValueToGmNotes, notesCreated, furtherCharactersCreated, furtherTemplatesCreated,
  } = counts;
  const sheets = characters + characterTemplates;
  const creatures = creatureTemplates + tokenTemplates + tokens;
  const furtherSheets = joinAnd([
    furtherCharactersCreated === 0 ? null : `${count(furtherCharactersCreated, 'further character', 'further characters')} for their owners`,
    furtherTemplatesCreated === 0 ? null : `${count(furtherTemplatesCreated, 'further character template', 'further character templates')} (which everyone sees in the template list)`,
  ].filter((part): part is string => part !== null));
  const lines: (string | null)[] = [
    campaigns === 0 ? null : `${count(campaigns, 'campaign', 'campaigns')} will have no game system, and go on as before.`,
    sheets === 0
      ? null
      : `${countList([[characters, 'character', 'characters'], [characterTemplates, 'character template', 'character templates']])} will become ${sheets === 1 ? 'a Flexible sheet: a free-form sheet' : 'Flexible sheets: free-form sheets'} with no game system that ${sheets === 1 ? 'holds' : 'hold'} every value. Worked-out values and roll buttons are not kept.`,
    creatures === 0
      ? null
      : `${countList([[creatureTemplates, 'creature', 'creatures'], [tokenTemplates, 'token template', 'token templates'], [tokens, 'token', 'tokens']])} will lose ${creatures === 1 ? 'its' : 'their'} game system. ${creatures === 1 ? 'Its values are' : 'Their values are'} kept as text in ${creatures === 1 ? 'its' : 'their'} notes, and what does not fit in the notes is added to ${creatures === 1 ? 'its' : 'their'} traits.`,
    gmOnlyToNotes === 0 ? null : `${count(gmOnlyToNotes, 'value that only the GM can read goes', 'values that only the GM can read go')} into a personal note of the GM of the character's campaign.`,
    gmOnlyDropped === 0
      ? null
      : `${count(gmOnlyDropped, 'value that only the GM can read is', 'values that only the GM can read are')} on characters in no campaign or on templates, which have no GM to keep them, so ${gmOnlyDropped === 1 ? 'it' : 'they'} will be deleted.`,
    creatureValuesCut === 0
      ? null
      : `${count(creatureValuesCut, 'creature, token template or token holds', 'creatures, token templates or tokens hold')} more than ${creatureValuesCut === 1 ? 'its' : 'their'} notes and traits have room for, so what does not fit will be cut.`,
    restToGmNotes === 0 ? null : `${count(restToGmNotes, 'character in a campaign holds', 'characters in a campaign hold')} more than a Flexible sheet can. What does not fit will go into a personal note of the campaign's GM, and the sheet will say so; the player cannot read that note.`,
    restToFurtherSheets === 0 ? null : `${count(restToFurtherSheets, 'character in no campaign or character template holds', 'characters in no campaign or character templates hold')} more than a Flexible sheet can. What does not fit will go onto further sheets named after each, "(rest of the sheet, part 2)" and on.`,
    everyValueToGmNotes === 0 ? null : `${count(everyValueToGmNotes, 'character in a campaign cannot', 'characters in a campaign cannot')} be sorted into what only the GM reads and the rest, so every value will go into a personal note of the campaign's GM.`,
    notesCreated === 0 ? null : `The removal will write ${count(notesCreated, "personal note for the campaigns' GMs", "personal notes for the campaigns' GMs")}.`,
    furtherSheets === '' ? null : `It will make ${furtherSheets} to hold the rest of sheets too long for one.`,
  ];
  return lines.filter((line): line is string => line !== null);
}

/** What importing the package's file again does not do, for what is on it; null where nothing is on it. */
export function reimportSentence({ campaigns, characters, characterTemplates, creatureTemplates, tokenTemplates, tokens }: RemovalCounts): string | null {
  const parts = [
    characters + characterTemplates > 0 ? "turn the Flexible sheets back into the game system's sheets" : null,
    campaigns + creatureTemplates + tokenTemplates + tokens > 0
      ? `give the ${[campaigns > 0 ? 'campaigns' : null, creatureTemplates + tokenTemplates + tokens > 0 ? 'creatures' : null].filter((kind) => kind !== null).join(' and ')} their game system back`
      : null,
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? null : `Importing the package again later does not ${parts.join(', or ')}.`;
}

/** What the removal does differently where the installed package cannot be read; null where it can. */
export function unreadableSentence(preview: RemovalPreview): string | null {
  if (!preview.unreadable) return null;
  return "The installed package cannot be read, so each value is kept under the name it was stored by, as there is no label to show. For a character in a campaign it cannot be told which values only the GM reads, so every value of one goes into a personal note of the campaign's GM.";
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
  const unreadable = unreadableSentence(preview);
  const sentences = removalSentences(preview.counts);
  const reimport = reimportSentence(preview.counts);
  const hintId = useId();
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
          {!matches && <p id={hintId} className="w-full sm:w-auto sm:mr-auto self-center text-xs text-ink-muted">Remove stays off until you type the id above exactly.</p>}
          <Button type="button" variant="secondary" onClick={cancel} disabled={busy}>Cancel</Button>
          <Button
            type="button"
            variant="danger"
            onClick={onConfirm}
            disabled={!matches || busy}
            aria-describedby={matches ? undefined : hintId}
            aria-busy={busy}
            className="flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            Remove
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm text-ink-secondary wrap-anywhere">
        <p>
          {name} is in use. Removing it takes everything on it off the game system and changes nothing else on the server.
          This is what happens to each kind of thing on it:
        </p>
        {unreadable !== null && <p className="text-warning-ink">{unreadable}</p>}
        {sentences.length > 0 && (
          <ul className="list-disc pl-5 space-y-1" aria-label="What the removal does">
            {sentences.map((sentence) => <li key={sentence}>{sentence}</li>)}
          </ul>
        )}
        {reimport !== null && <p>{reimport}</p>}
        <BackupNotice onOpenBackups={onOpenBackups} disabled={busy}>
          Download a backup first: a removal cannot be undone, and a backup is the only way back.
        </BackupNotice>
        <p>Restoring a backup takes the whole server back to when the backup was made, so anything done on it since is lost too.</p>
        <KeptWhileSignedOut typed={typed !== ''} then="then come back and press Remove." />
        <div>
          <label htmlFor={boxId} className="block font-semibold text-danger-ink mb-1.5">
            Type <span className="font-mono bg-danger/10 px-1 rounded-sm">{id}</span> to confirm:
          </label>
          <input
            // No shared limit: it confirms a removal.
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
      </div>
    </Modal>
  );
}

export default RemovalDialog;

/**
 * Session History
 *
 * The notes a GM writes when ending a session, read back.
 *
 * Those notes have always been saved — the end-session dialog said so — but
 * nothing displayed them, so they went into the database and stayed there. This
 * is the panel the dialog was promising. Everyone in the campaign sees it: the
 * notes describe what happened at the table, which is exactly what a player
 * wants before the next game.
 *
 * Which is also why the GM can edit and clear them here. Sessions were being
 * ended with notes for as long as the box has existed, and showing them all at
 * once makes public something a GM may have treated as a private scratchpad.
 * Editing is the way to take that back.
 */

import { memo, useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { ScrollText, ChevronDown, ChevronRight, RefreshCw, Pencil, Check, X } from 'lucide-react';
import { useCampaign } from '@/contexts/CampaignContext';
import SignedOutNotice from '@/components/common/SignedOutNotice';
import { useUnsavedWorkGuard } from '@/hooks/useUnsavedWorkGuard';
import api from '@/services/api';
import { apiErrorMessage } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';
import { formatDuration } from '@/utils/format';
import { useStableHandler } from '@/hooks/useStableHandler';
import ErrorLine from '@/components/common/ErrorLine';
import type { SessionSummary } from '@/types';
import { MAX_SESSION_NOTES_LENGTH } from '@/constants/noteLimits';
import { unlessBusy } from '@/utils/unlessBusy';

/** "8 Jan 2026" — short enough for a side panel, unambiguous about the month. */
function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * "3h 30m", or null when a session has no end recorded.
 *
 * Anything under a minute reads "<1m" rather than "0m" — a session ended by
 * accident right after starting is a real thing, and "0m" looks like a bug.
 */
function sessionLength(startedAt: string, endedAt: string | null): string | null {
  if (!endedAt) return null;
  const ms = new Date(endedAt).getTime() - new Date(startedAt).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return formatDuration(ms, 'hoursMinutes');
}

/** `ids` with `id` in it, or without it. */
const withOrWithout = (ids: ReadonlySet<string>, id: string, isIn: boolean): ReadonlySet<string> => new Set(isIn ? [...ids, id] : [...ids].filter((one) => one !== id));

/** The notes being typed, held here so that a letter draws this box and not the list. */
function NotesEditor({ session, typed, saving, onTyped, onCancel, onSave }: {
  session: SessionSummary;
  /** What was typed for each session, for its box to open on again once the panel was folded away. */
  typed: RefObject<Map<string, string>>;
  saving: boolean;
  onTyped: (session: SessionSummary, notes: string) => void;
  onCancel: () => void;
  onSave: (notes: string) => void;
}) {
  const [draft, setDraft] = useState(() => typed.current.get(session.id) ?? session.notes ?? '');
  return (
    <div className="space-y-2">
      <textarea
        value={draft}
        onChange={(e) => { onTyped(session, e.target.value); setDraft(e.target.value); }}
        maxLength={MAX_SESSION_NOTES_LENGTH}
        rows={5}
        aria-label={`Notes for session ${session.sessionNumber}`}
        placeholder="What happened this session? Leave empty to clear these notes."
        className="w-full px-2 py-1.5 text-xs field-edge rounded-cozy bg-parchment/60 resize-y"
      />
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-warm-gray">
          {draft.trim()
            ? `${draft.length.toLocaleString()} / ${MAX_SESSION_NOTES_LENGTH.toLocaleString()}`
            : 'Saving empty will clear these notes.'}
        </span>
        <div className="flex items-center gap-1">
          <button
            onClick={onCancel}
            disabled={saving}
            className="p-1 rounded-sm border border-warm-amber/30 text-stone-gray hover:text-brand-ink disabled:opacity-50"
            title="Cancel"
            aria-label={`Cancel editing the notes for session ${session.sessionNumber}`}
          >
            <X className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={unlessBusy(saving, () => onSave(draft))}
            aria-disabled={saving}
            className="p-1 rounded-sm border border-moss-green/40 bg-moss-green/10 text-brand-ink hover:bg-moss-green/15 disabled:opacity-50"
            title="Save"
            aria-label={`Save notes for session ${session.sessionNumber}`}
          >
            <Check className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

interface SessionEntryProps {
  session: SessionSummary;
  isGM: boolean;
  /** Its notes are open to be edited. */
  editing: boolean;
  typed: RefObject<Map<string, string>>;
  saving: boolean;
  onTyped: (session: SessionSummary, notes: string) => void;
  /** Opens its notes, or closes them without saving. */
  onEdit: (sessionId: string, open: boolean) => void;
  onSave: (sessionId: string, notes: string) => void;
}

/** One finished session, drawn again only when something of its own changes. */
const SessionEntry = memo(function SessionEntry({ session, isGM, editing, typed, saving, onTyped, onEdit, onSave }: SessionEntryProps) {
  const duration = sessionLength(session.startedAt, session.endedAt);
  return (
    <article
      className="rounded-cozy border border-warm-amber/30 bg-parchment/40 p-3"
    >
      <header className="flex items-baseline justify-between gap-2 mb-1">
        <h4 className="text-xs font-semibold text-brand-ink">
          Session {session.sessionNumber}
        </h4>
        <div className="flex items-baseline gap-2 shrink-0">
          <span className="text-[11px] text-stone-gray">
            {formatDate(session.startedAt)}
            {duration && ` · ${duration}`}
          </span>
          {isGM && !editing && (
            <button
              onClick={() => onEdit(session.id, true)}
              className="p-1 rounded-sm hover:bg-moss-green/10 text-stone-gray hover:text-brand-ink"
              title="Edit these notes"
              aria-label={`Edit notes for session ${session.sessionNumber}`}
            >
              <Pencil className="w-3 h-3" />
            </button>
          )}
        </div>
      </header>

      {editing ? (
        <NotesEditor session={session} typed={typed} saving={saving} onTyped={onTyped} onCancel={() => onEdit(session.id, false)} onSave={(notes) => onSave(session.id, notes)} />
      ) : session.notes ? (
        // `whitespace-pre-wrap` so the GM's own line breaks survive —
        // these are usually written as a short list of what happened.
        <p className="text-xs text-brand-ink whitespace-pre-wrap wrap-break-word">
          {session.notes}
        </p>
      ) : (
        <p className="text-xs text-warm-gray italic">No notes were written.</p>
      )}
    </article>
  );
});

export default function SessionHistory() {
  const { campaign, activeSession, userRole } = useCampaign();
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(true);

  // The sessions whose notes are open for editing. Opening one leaves the
  // others open, with what was typed in them.
  const [editing, setEditing] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const typedNotes = useRef(new Map<string, string>());
  // Those with something typed that is not saved, folded away or not.
  const [unsaved, setUnsaved] = useState<ReadonlySet<string>>(new Set());
  const signedOut = useUnsavedWorkGuard(unsaved.size > 0, { ofCampaign: true });
  const setUnsavedIn = useCallback((sessionId: string, isUnsaved: boolean) => {
    setUnsaved((prev) => (prev.has(sessionId) === isUnsaved ? prev : withOrWithout(prev, sessionId, isUnsaved)));
  }, []);
  const typedNotesOf = useCallback(({ id, notes }: SessionSummary, text: string) => {
    typedNotes.current.set(id, text);
    setUnsavedIn(id, text !== (notes ?? ''));
  }, [setUnsavedIn]);
  const editNotesOf = useCallback((sessionId: string, open: boolean) => {
    typedNotes.current.delete(sessionId);
    setUnsavedIn(sessionId, false);
    setEditing((prev) => withOrWithout(prev, sessionId, open));
  }, [setUnsavedIn]);

  const campaignId = campaign?.id;
  const isGM = userRole === 'GM';

  const load = useCallback(async () => {
    if (!campaignId) return;
    setLoading(true);
    setError(null);
    try {
      const { sessions: fetched } = await api.listSessions(campaignId);
      setSessions(fetched);
    } catch (err) {
      setError(apiErrorMessage(err) ?? 'Could not load past sessions. Reload the page to try again.');
    } finally {
      setLoading(false);
    }
  }, [campaignId]);

  // Reload when the campaign changes, and whenever a session starts or ends —
  // ending one is what adds the notes this panel exists to show.
  useEffect(() => {
    void load();
  }, [load, activeSession?.id]);

  /** Save a session's draft, replacing the row in place rather than refetching. */
  const saveNotes = async (sessionId: string, draft: string) => {
    if (!campaignId) return;
    setSaving((prev) => withOrWithout(prev, sessionId, true));
    setError(null);
    try {
      const { session } = await api.updateSessionNotes(campaignId, sessionId, draft);
      setSessions((prev) => prev.map((s) => (s.id === sessionId ? session : s)));
      editNotesOf(sessionId, false);
    } catch (err) {
      if (saidByNotice(err)) return;
      setError(apiErrorMessage(err) ?? 'Could not save those notes. Try again.');
    } finally {
      setSaving((prev) => withOrWithout(prev, sessionId, false));
    }
  };

  const saveEntry = useStableHandler((sessionId: string, notes: string) => void saveNotes(sessionId, notes));

  if (!campaignId) return null;

  // Only sessions that have finished. The one in progress has nothing written
  // about it yet, and listing it would read as an empty entry.
  const past = sessions.filter((session) => session.endedAt !== null);

  return (
    <div className="glass-panel p-4 space-y-3">
      <div className="flex items-center justify-between">
        <button
          onClick={() => setExpanded(!expanded)}
          className="flex items-center gap-2 text-left"
          aria-expanded={expanded}
        >
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-stone-gray" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-stone-gray" />
          )}
          <ScrollText className="w-4 h-4 text-accent-ink" />
          <h3 className="text-sm font-semibold text-brand-ink">Past Sessions</h3>
          {past.length > 0 && (
            <span className="text-xs text-stone-gray">({past.length})</span>
          )}
        </button>

        <button
          onClick={unlessBusy(loading, () => void load())}
          aria-disabled={loading}
          className="p-1.5 rounded-lg hover:bg-moss-green/10 transition-colors text-stone-gray hover:text-brand-ink disabled:opacity-50"
          title="Refresh"
          aria-label="Refresh past sessions"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {signedOut && <SignedOutNotice className="mb-0" kept="Your notes are still here, but they can't be saved until you sign in again." />}

      {expanded && (
        <div className="space-y-3">
          {error && <ErrorLine className="text-xs text-danger-ink">{error}</ErrorLine>}

          {!error && past.length === 0 && !loading && (
            <p className="text-xs text-warm-gray">
              No finished sessions yet. When the GM ends a session, whatever they write
              about it appears here.
            </p>
          )}

          {past.map((session) => (
            <SessionEntry
              key={session.id}
              session={session}
              isGM={isGM}
              editing={editing.has(session.id)}
              saving={saving.has(session.id)}
              typed={typedNotes}
              onTyped={typedNotesOf}
              onEdit={editNotesOf}
              onSave={saveEntry}
            />
          ))}
        </div>
      )}
    </div>
  );
}

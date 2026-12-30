import { Fragment, useState, useEffect, useEffectEvent, useLayoutEffect, useRef, useCallback, useMemo, FormEvent, KeyboardEvent } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Dices, Send, AlertCircle, RotateCcw, Trash2, EyeOff, Eye, Plus, ChevronDown } from 'lucide-react';
import { useWebSocket } from '@/contexts/WebSocketContext';
import { useOnRejoin } from '@/hooks/useOnRejoin';
import { useCompactLayout } from '@/contexts/LayoutContext';
import { useAuth } from '@/contexts/AuthContext';
import { useCampaign } from '@/contexts/CampaignContext';
import { getDiceRolls } from '@/services/dice.service';
import { isSignedOut } from '@/services/signInEnded';
import api from '@/services/api';
import { mayDisplayRoll, visibleRolls } from '@/utils/secretRolls';
import type { DiceRolledEvent, DiceRolledSecretEvent, DiceMacro } from '@/types';
import { MAX_EXPRESSION_LENGTH, rollDice as rollExpression } from '@/utils/dice-parser';
import { diceExpressionProblem } from '@/utils/diceExpression';
import { CampaignStatus } from '@/types';
import DiceResult from './DiceResult';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import KeptWhileSignedOut from '@/components/common/KeptWhileSignedOut';
import ErrorBoundary from '@/components/common/ErrorBoundary';
import LoadFailed from '@/components/common/LoadFailed';
import Modal from '@/components/ui/Modal';
import DiceMacroManager from './DiceMacroManager';
import JumpToNewest from './JumpToNewest';
import { errorSummary } from '@/utils/errors';
import { isNotSent, notSentWords } from '@/utils/offTable';
import { whyNotRoll } from '@/utils/whyNot';
import { rollLabels, savedRollDetail } from '@/utils/savedRolls';
import { formatRollTime } from '@/utils/format';
import { MAX_ROLL_CHARACTER_NAME_LENGTH, MAX_ROLL_PURPOSE_LENGTH } from '@/constants/diceLimits';
import { cn } from '@/utils/cn';
import { useDiceLogOnScreen } from '@/utils/diceLogOnScreen';
import { namesApart } from '@/utils/namesApart';
import { unlessBusy } from '@/utils/unlessBusy';

/**
 * Stable identity for a roll, used to dedupe the live socket stream against
 * history replayed from the server.
 *
 * Stored rolls carry their database id. A roll made while the session is paused
 * never reaches the server and has none, so it falls back to the roller and
 * timestamp — which is what the whole list keyed on before rolls had ids at all.
 */
function rollKey(roll: DiceRolledEvent): string {
  return roll.id ?? `${roll.userId}-${roll.timestamp}`;
}

/**
 * A roll worked out in the browser, for a paused table: no server, no
 * database, no GM visibility. It uses the server's own parser (the same
 * file, byte for byte), so it reads every expression as a running table
 * would. Call it with an expression `diceExpressionProblem` has passed.
 */
function rollLocally(
  expression: string,
  user: { id: string; displayName: string },
  characterName?: string,
  purpose?: string,
): DiceRolledEvent {
  const breakdown = rollExpression(expression);
  return {
    userId: user.id,
    userName: user.displayName,
    characterName: characterName?.trim() || null,
    expression,
    result: breakdown.total,
    breakdown,
    purpose: purpose?.trim() || null,
    timestamp: new Date().toISOString(),
    secret: false,
  };
}

/** What the log shows in place of a roll that cannot be drawn. */
const UNDRAWABLE_ROLL = (
  <p className="rounded-md border border-ink-muted/20 px-2 py-px text-xs leading-4 text-ink-secondary">
    This roll could not be shown.
  </p>
);

// Quick roll button configurations with whimsical forest colors: a 15% tint,
// 30% under the pointer, on which the theme's ink reads in every theme.
/** The dice, d20 first: the die rolled most. */
const QUICK_ROLLS = [
  { label: 'd20', expression: '1d20', color: 'bg-danger/15 border-danger/50 hover:bg-danger/30' },
  { label: 'd4', expression: '1d4', color: 'bg-warning/15 border-warning/50 hover:bg-warning/30' },
  { label: 'd6', expression: '1d6', color: 'bg-success/15 border-success/50 hover:bg-success/30' },
  { label: 'd8', expression: '1d8', color: 'bg-spirit/15 border-spirit/50 hover:bg-spirit/30' },
  { label: 'd10', expression: '1d10', color: 'bg-warning/15 border-warning/50 hover:bg-warning/30' },
  { label: 'd12', expression: '1d12', color: 'bg-token-friendly/15 border-token-friendly/50 hover:bg-token-friendly/30' },
  { label: 'd100', expression: '1d100', color: 'bg-info/15 border-info/50 hover:bg-info/30' },
];

const SPECIAL_ROLLS = [
  { label: 'Adv', expression: '2d20kh1' },
  { label: 'Dis', expression: '2d20kl1' },
  { label: '4d6kh3', expression: '4d6kh3' },
];

/**
 * Dice roller component with carousel navigation and secret rolls
 */
export default function DiceRoller() {
  const { socket, joinedEpoch, status } = useWebSocket();
  // Joins since the history was first read; see its load below.
  const [rejoins, setRejoins] = useState(0);
  useOnRejoin(joinedEpoch, () => setRejoins((n) => n + 1));
  const { user } = useAuth();
  const { userRole, campaign } = useCampaign();
  // A spectator watches the dice; the server refuses their rolls, and so does this.
  const isSpectator = userRole === 'SPECTATOR';
  const isPaused = campaign?.status === CampaignStatus.PAUSED && userRole !== 'GM' && !isSpectator;

  /**
   * Which campaign members are GMs, so a roll made on someone else's behalf can
   * say so. Taken from the campaign's membership list rather than sent with the
   * roll — the roller does not get to assert their own role.
   */
  const gmUserIds = useMemo(
    () => new Set((campaign?.memberships ?? []).filter((m) => m.role === 'GM').map((m) => m.userId)),
    [campaign?.memberships]
  );

  // Form state
  const [expression, setExpression] = useState('');
  const [characterName, setCharacterName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [isSecret, setIsSecret] = useState(false);
  /** Whether a box was typed in since the last roll that was made: a lost sign-in then keeps the page. */
  const [typed, setTyped] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * The compact layout's footer: the seven dice in one row, Roll beside the
   * expression, and the rest behind More options, so in a short sheet the
   * log keeps its room.
   */
  const compact = useCompactLayout();
  const [moreOptions, setMoreOptions] = useState(false);

  // Roll history state
  const [rolls, setRolls] = useState<DiceRolledEvent[]>([]);
  const [isRolling, setIsRolling] = useState(false);

  /**
   * Whether this viewer wants their own secret rolls in the list.
   *
   * A preference, not a permission — it only hides rolls this viewer is already
   * entitled to see, and turning it on cannot reveal anybody else's. Local to
   * the browser and to this person: nothing about it is sent anywhere or
   * affects what another player sees.
   */
  const [showSecretRolls, setShowSecretRolls] = useState(true);

  /** Scroll anchor, so a new roll brings the list to the bottom. */
  const rollsEndRef = useRef<HTMLDivElement>(null);
  const rollsContainerRef = useRef<HTMLDivElement>(null);
  // A roll from a character sheet says its result while this log is off the screen.
  useDiceLogOnScreen(rollsContainerRef);
  const wasAtBottomRef = useRef(true);
  /** Rolls that arrived live while the history was being read, by key. */
  const liveDuringRead = useRef<Set<string> | null>(null);
  /** A roll arrived below while the reader was scrolled up. */
  const [newBelow, setNewBelow] = useState(false);

  /**
   * End the "Rolling…" state. The roll coming back as `dice.rolled` ends it,
   * and so does the server's answer to the roll, which also comes when the
   * roll was refused or never answered (see `rollDice` in the socket client),
   * so the button cannot stay disabled.
   */
  const clearPendingRoll = useCallback(() => {
    setIsRolling(false);
  }, []);

  // A pending roll cannot be answered while the socket is down.
  useEffect(() => {
    if (status !== 'connected') clearPendingRoll();
  }, [status, clearPendingRoll]);

  // Confirm clear history
  const [confirmClear, setConfirmClear] = useState(false);

  /**
   * Saved rolls, shown as a third row of buttons.
   *
   * Held in the order the server returns them — oldest first — because that is
   * the order of the buttons, and people aim at these without looking. Loaded
   * once when the campaign is known; the dice tab stays mounted, so this does
   * not refetch on tab switches.
   */
  const [macros, setMacros] = useState<DiceMacro[]>([]);
  const [isMacroManagerOpen, setIsMacroManagerOpen] = useState(false);

  // Secret roll popup state
  const [secretRollResult, setSecretRollResult] = useState<DiceRolledEvent | null>(null);
  // The roll list announces new rolls only once the history is in: it
  // arrives as up to 50 rolls at once, which a live region would read out.
  const [historyIn, setHistoryIn] = useState(false);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [historyTries, setHistoryTries] = useState(0);

  // Rate limit state
  const [rateLimitCooldown, setRateLimitCooldown] = useState(0);
  const isInCooldown = useRef(false);

  // ============================================
  // WebSocket Event Handlers
  // ============================================

  /**
   * Load roll history from the server on mount, and again after the page
   * joins the campaign (useOnRejoin): not on the transport's reconnect, which
   * comes before the socket is in the room, so a roll sent in that gap would
   * be missed by a read made then.
   *
   * Rolls have always been stored server-side; nothing read them back, so this
   * panel started empty after every refresh even though the rolls still
   * existed. Mirrors ChatPanel's load-then-resync pattern.
   *
   * Secret rolls are kept: the server has already scoped them — a GM gets every
   * one, anyone else gets only their own — so a roll that arrives here is one
   * this viewer is entitled to. `mayDisplayRoll` re-checks rather than trusting
   * that blindly, because a display bug here would be indistinguishable from a
   * leak. They used to be dropped for everyone but the GM, which meant a player
   * lost sight of their own secret rolls the moment they refreshed.
   */
  useEffect(() => {
    if (!campaign?.id) return;
    let cancelled = false;
    const isRejoin = rejoins > 0;
    liveDuringRead.current = new Set();

    const loadHistory = async () => {
      setHistoryIn(false);
      try {
        const fetched = await getDiceRolls(campaign.id, 50);
        if (cancelled) return;
        setHistoryFailed(false);
        const visible = fetched.filter((r) => mayDisplayRoll(r, user?.id, userRole === 'GM'));
        const arrivedLive = liveDuringRead.current ?? new Set<string>();
        liveDuringRead.current = null;

        setRolls((prev) => {
          // Merged, not replaced, on the first load: a roll can land live
          // between mount and this response, and it must not be lost or
          // duplicated. On a rejoin the server's list is the history: a clear
          // made while this page was away reached only the pages online, and
          // merging kept every cleared roll. Kept beside it are the rolls that
          // arrived while it was being read, and rolls made in this browser
          // during a pause, which the server never had.
          const held = isRejoin ? prev.filter((r) => !r.id || arrivedLive.has(rollKey(r))) : prev;
          const seen = new Set(held.map(rollKey));
          const merged = [...held, ...visible.filter((r) => !seen.has(rollKey(r)))];
          merged.sort(
            (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
          );
          return merged.slice(0, 50);
        });
      } catch (err) {
        console.error('[DiceRoller] Failed to load roll history:', errorSummary(err));
        // Live rolls still arrive over the socket.
        if (!cancelled) setHistoryFailed(true);
      } finally {
        // A frame later, so the history is drawn before the list goes live.
        requestAnimationFrame(() => { if (!cancelled) setHistoryIn(true); });
      }
    };

    loadHistory();
    return () => { cancelled = true; };
  }, [campaign?.id, userRole, rejoins, user?.id, historyTries]);

  // Saved rolls for this campaign. The panel works without them, so a failure
  // takes the place of their buttons only.
  const [macrosFailed, setMacrosFailed] = useState(false);
  const [macroTries, setMacroTries] = useState(0);
  useEffect(() => {
    if (!campaign?.id) return;
    let cancelled = false;
    api
      .listDiceMacros(campaign.id)
      .then(({ macros: fetched }) => {
        if (cancelled) return;
        setMacros(fetched);
        setMacrosFailed(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.error('Failed to load the saved rolls:', errorSummary(err));
        setMacrosFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [campaign?.id, macroTries]);

  // The role at the moment a roll arrives, which a GM handover can change
  // while the listener below stays bound.
  const viewerIsGm = useEffectEvent(() => userRole === 'GM');

  useEffect(() => {
    if (!socket) return;

    console.log('[DiceRoller] Setting up dice.rolled listener');

    const handleDiceRolled = (data: DiceRolledEvent) => {
      console.log('[DiceRoller] Received dice.rolled event:', data);

      const isMine = !!user && data.userId === user.id;

      // Any reply to my own roll ends the pending state, whatever kind of roll
      // it was. Deciding this once up front closes a hole in the old branching:
      // a secret roll arriving while `user` was momentarily unset matched none
      // of the three branches, so the flag was never cleared and the button
      // stayed on "Rolling…".
      if (isMine) {
        clearPendingRoll();
      }

      // My own secret roll still gets its popup — a secret roll is deliberately
      // undramatic in the shared list, and the popup is the confirmation that it
      // landed. It now also joins the list, so it survives being dismissed.
      // One made from a creature some players see was not hidden from them.
      if (data.secret && isMine && !data.heardBySome) {
        setSecretRollResult(data);
      }

      // Someone else's secret roll is not mine to see. The server does not send
      // them, so reaching this is already wrong; drop it rather than draw it.
      if (!mayDisplayRoll(data, user?.id, viewerIsGm())) return;
      liveDuringRead.current?.add(rollKey(data));

      // Newest first in state; the list renders oldest-first, chat style.
      // A roll already listed (sent twice, or loaded with the history while
      // it was on its way) is not added again.
      setRolls((prev) => (prev.some((r) => rollKey(r) === rollKey(data)) ? prev : [data, ...prev].slice(0, 50)));
    };

    socket.onDiceRolled(handleDiceRolled);

    return () => {
      console.log('[DiceRoller] Cleaning up dice.rolled listener');
      socket.off('dice.rolled', handleDiceRolled);
    };
  }, [socket, user, clearPendingRoll]);

  // GM Audit: Listen for secret rolls by other players
  useEffect(() => {
    if (!socket || userRole !== 'GM') return;

    console.log('[DiceRoller] Setting up dice.rolled.secret listener for GM audit');

    const handleSecretRollAudit = (data: DiceRolledSecretEvent) => {
      console.log('[DiceRoller] GM received secret roll audit:', data);

      // Add to history with audit marker (convert to DiceRolledEvent format)
      const auditRoll: DiceRolledEvent = {
        ...data,
        secret: true, // Keep secret flag for styling
      };
      liveDuringRead.current?.add(rollKey(auditRoll));

      setRolls((prev) => (prev.some((r) => rollKey(r) === rollKey(auditRoll)) ? prev : [auditRoll, ...prev].slice(0, 50)));
    };

    socket.onDiceRolledSecret(handleSecretRollAudit);

    return () => {
      console.log('[DiceRoller] Cleaning up dice.rolled.secret listener');
      socket.off('dice.rolled.secret', handleSecretRollAudit);
    };
  }, [socket, userRole]);

  // Countdown timer for rate limit cooldown
  useEffect(() => {
    if (rateLimitCooldown <= 0) {
      isInCooldown.current = false;
      return;
    }

    const timer = setInterval(() => {
      setRateLimitCooldown((prev) => {
        if (prev <= 1) {
          setError(null);
          isInCooldown.current = false;
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [rateLimitCooldown]);

  // Listen for dice history cleared event
  useEffect(() => {
    if (!socket) return;

    const handleHistoryCleared = () => {
      console.log('[DiceRoller] Dice history cleared by GM');
      setRolls([]);
    };

    socket.onDiceHistoryCleared(handleHistoryCleared);

    return () => {
      socket.off('dice.historyCleared', handleHistoryCleared);
    };
  }, [socket]);

  // ============================================
  // Roll Handlers
  // ============================================

  /** Say here why a roll was not made, unless the notice kept with the words typed says already that nobody is signed in. */
  const refuseRoll = (why: string) => {
    if (!(typed && isSignedOut() && isNotSent(why))) setError(why);
  };

  /** `saved` is the saved roll whose button was pressed; see rollLabels for what it changes. */
  const rollDice = (expr: string, saved?: DiceMacro) => {
    const { characterName: rollCharacter, purpose: rollPurpose } = rollLabels({ characterName, purpose }, saved);
    const watching = whyNotRoll({ role: userRole, offTable: null });
    if (watching) {
      setError(watching);
      return;
    }
    // When session is paused, roll entirely client-side — no server, no DB, no GM visibility
    if (isPaused) {
      if (!user) return;
      const validationError = diceExpressionProblem(expr);
      if (validationError) { setError(validationError); return; }
      setError(null);
      setIsRolling(true);
      const localResult = rollLocally(expr, user, rollCharacter, rollPurpose);
      setRolls((prev) => [localResult, ...prev]);
      setTyped(false);
      clearPendingRoll();
      return;
    }

    // Normal online roll via WebSocket
    if (rateLimitCooldown > 0) {
      return;
    }

    if (!socket?.isConnected()) {
      refuseRoll(notSentWords());
      return;
    }

    const validationError = diceExpressionProblem(expr);
    if (validationError) {
      setError(validationError);
      return;
    }

    setError(null);
    setIsRolling(true);

    console.log('[DiceRoller] Rolling dice:', expr, 'secret:', isSecret);

    // Only the answer to this roll is this panel's to show: it used to take
    // every `error` on the socket as a refused roll, chat and token refusals
    // included.
    void socket
      .rollDice({
        expression: expr.trim(),
        characterName: rollCharacter || undefined,
        purpose: rollPurpose || undefined,
        secret: isSecret,
      }, 'caller')
      .then((answer) => {
        clearPendingRoll();
        if (answer.ok) {
          setTyped(false);
          return;
        }
        refuseRoll(answer.error);
        // Pressed again, a secret roll is still one.
        if (isSecret) setIsSecret(true);
        // The server's flood ceiling: wait it out before rolling again.
        if (answer.error.startsWith('Rate limit exceeded') && !isInCooldown.current) {
          isInCooldown.current = true;
          setRateLimitCooldown(20);
        }
      });

    // Reset secret roll checkbox after rolling
    if (isSecret) {
      setIsSecret(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    rollDice(expression);
  };

  const handleQuickRoll = (expr: string, saved?: DiceMacro) => {
    setExpression(expr);
    rollDice(expr, saved);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Enter while an input method is composing confirms the candidate.
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      rollDice(expression);
    }
  };

  const handleClear = () => {
    setTyped(false);
    setExpression('');
    setCharacterName('');
    setPurpose('');
    setError(null);
  };

  /**
   * The rolls actually drawn: what this viewer is entitled to, minus anything
   * their own "show secret rolls" preference hides.
   */
  const shownRolls = visibleRolls(rolls, user?.id, userRole === 'GM', showSecretRolls);

  /** Any secret roll this viewer could see — decides whether to offer the toggle. */
  const hasSecretRolls = rolls.some(
    (roll) => roll.secret && mayDisplayRoll(roll, user?.id, userRole === 'GM')
  );

  /**
   * Follow new rolls to the bottom, unless the reader has scrolled up to look
   * at something; a roll of their own brings them down anyway, as the chat
   * panel does for a message they send. Keyed on the newest roll, not the
   * count: the list keeps 50, so once full its length no longer changes.
   *
   * The jump is instant and made before the browser paints. A smooth scroll
   * passes through positions short of the bottom, and while the oldest roll
   * drops off the top the browser shifts the view to hold the reader's place;
   * either looked like the reader scrolling up, so two rolls arriving together
   * left the list one roll short. Scrolls the container rather than using
   * scrollIntoView, which would drag the whole sidebar with it — same reason
   * the chat panel does.
   */
  const newestRoll = shownRolls[0];
  const newestRollKey = newestRoll ? rollKey(newestRoll) : null;
  const newestIsMine = newestRoll !== undefined && newestRoll.userId === user?.id;
  useLayoutEffect(() => {
    const container = rollsContainerRef.current;
    if (!container || newestRollKey === null) return;
    if (!wasAtBottomRef.current && !newestIsMine) {
      setNewBelow(true);
      return;
    }
    container.scrollTo({ top: container.scrollHeight });
    wasAtBottomRef.current = true;
    setNewBelow(false);
  }, [newestRollKey, newestIsMine]);

  /**
   * A reader at the newest roll stays there as the log's box changes size: a
   * window made shorter, or on a phone the Dice sheet made full height and
   * half again. The browser keeps the scroll position, which put the newest
   * rolls below the view. The chat panel does the same.
   */
  useEffect(() => {
    const container = rollsContainerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      if (wasAtBottomRef.current) container.scrollTo({ top: container.scrollHeight });
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const jumpToNewest = () => {
    rollsContainerRef.current?.scrollTo({ top: rollsContainerRef.current.scrollHeight });
    wasAtBottomRef.current = true;
    setNewBelow(false);
  };

  /**
   * Only scrolling up leaves the bottom, so a position short of it that the
   * reader did not scroll up to (the list growing under them) keeps them there.
   */
  const lastScrollTopRef = useRef(0);
  const handleRollsScroll = () => {
    const container = rollsContainerRef.current;
    if (!container) return;
    const atBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 50;
    if (atBottom) {
      wasAtBottomRef.current = true;
      setNewBelow(false);
    } else if (container.scrollTop < lastScrollTopRef.current) {
      wasAtBottomRef.current = false;
    }
    lastScrollTopRef.current = container.scrollTop;
  };

  const handleClearHistory = () => {
    setConfirmClear(true);
  };

  const handleConfirmClear = () => {
    setConfirmClear(false);
    void socket?.clearDiceHistory().then((answer) => {
      if (!answer.ok && !isNotSent(answer.error)) setError(answer.error);
    });
  };

  // ============================================
  // Render
  // ============================================

  // The footer's controls, laid out below in one of two ways: the desktop's,
  // and the compact layout's, which leaves the log its room in a short sheet.
  const quickRollButtons = QUICK_ROLLS.map((btn) => (
    <button
      key={btn.label}
      onClick={unlessBusy(isRolling, () => handleQuickRoll(btn.expression))}
      aria-disabled={isRolling}
      className={`
        min-w-0 px-0 py-1.5 rounded-md text-xs font-medium transition-all
        disabled:opacity-50 disabled:cursor-not-allowed
        text-ink
        ${btn.color}${compact ? ' touch-target' : ''}
      `}
    >
      {btn.label}
    </button>
  ));

  const specialRollButtons = SPECIAL_ROLLS.map((btn) => (
    <button
      key={btn.label}
      onClick={unlessBusy(isRolling, () => handleQuickRoll(btn.expression))}
      aria-disabled={isRolling}
      className={`
        px-2 py-1 rounded-md border border-warm-amber/30 text-xs font-medium ligatures-none
        bg-warm-amber/10 hover:bg-warm-amber/20 transition-all
        disabled:opacity-50 disabled:cursor-not-allowed
        text-ink${compact ? ' shrink-0 touch-target' : ''}
      `}
    >
      {btn.label}
    </button>
  ));

  const savedRollNames = namesApart(macros.map((macro) => macro.name));
  const savedRollButtons = macros.map((macro, index) => (
    <button
      key={macro.id}
      onClick={unlessBusy(isRolling, () => handleQuickRoll(macro.expression, macro))}
      aria-label={savedRollNames[index]}
      aria-disabled={isRolling}
      title={[`${macro.name} - ${macro.expression}`, savedRollDetail(macro)].filter(Boolean).join(', ')}
      className={`
        px-2 py-1 rounded-md border border-spirit-purple/30 text-xs font-medium
        bg-spirit-purple/10 hover:bg-spirit-purple/20 transition-all
        disabled:opacity-50 disabled:cursor-not-allowed
        text-ink max-w-40 truncate${compact ? ' shrink-0 touch-target' : ''}
      `}
    >
      {macro.name}
    </button>
  ));

  const savedRollsFailed = macrosFailed && (
    <LoadFailed onRetry={() => setMacroTries((n) => n + 1)} className="basis-full text-xs">
      Your saved rolls could not be loaded.
    </LoadFailed>
  );

  const savedButton = (
    <button
      onClick={() => setIsMacroManagerOpen(true)}
      title="Saved rolls - add, edit or delete"
      aria-label="Manage saved rolls"
      className={`
        px-2 py-1 rounded-md border border-dashed border-ink-muted/40 text-xs
        hover:bg-surface transition-all text-ink-secondary
        flex items-center gap-1${compact ? ' shrink-0 touch-target' : ''}
      `}
    >
      <Plus className="w-3 h-3" />
      Saved
    </button>
  );

  const expressionInput = (
    <input
      id="expression"
      type="text"
      value={expression}
      maxLength={MAX_EXPRESSION_LENGTH}
      onChange={(e) => { setExpression(e.target.value); setTyped(true); }}
      onKeyDown={handleKeyDown}
      placeholder="e.g., 2d6+3, 1d20+5, 4d6kh3"
      aria-label="Dice expression"
      // Read-only while a roll is on its way: disabled, it threw keyboard
      // focus to the page after every roll.
      readOnly={isRolling}
      aria-disabled={isRolling}
      className={cn('input-cozy px-2 py-1.5 font-mono text-xs read-only:opacity-50 read-only:cursor-not-allowed', compact && 'flex-1 min-w-0 touch-target')}
    />
  );

  const characterAndPurpose = (
    <div className="grid grid-cols-2 gap-1.5">
      <input
        id="characterName"
        type="text"
        value={characterName}
        onChange={(e) => { setCharacterName(e.target.value); setTyped(true); }}
        placeholder="Character"
        aria-label="Character name"
        // The longest name and purpose the server stores with a roll.
        maxLength={MAX_ROLL_CHARACTER_NAME_LENGTH}
        // Read-only while a roll is on its way: disabled, it threw keyboard
        // focus to the page after every roll.
        readOnly={isRolling}
        aria-disabled={isRolling}
        className={cn('input-cozy px-2 py-1.5 text-xs read-only:opacity-50 read-only:cursor-not-allowed', compact && 'touch-target')}
      />

      <input
        id="purpose"
        type="text"
        value={purpose}
        onChange={(e) => { setPurpose(e.target.value); setTyped(true); }}
        placeholder="Purpose"
        aria-label="Purpose"
        maxLength={MAX_ROLL_PURPOSE_LENGTH}
        // Read-only while a roll is on its way: disabled, it threw keyboard
        // focus to the page after every roll.
        readOnly={isRolling}
        aria-disabled={isRolling}
        className={cn('input-cozy px-2 py-1.5 text-xs read-only:opacity-50 read-only:cursor-not-allowed', compact && 'touch-target')}
      />
    </div>
  );

  // Closed, More options names what the next roll still carries that it hides.
  const optionsInUse = [
    ...(characterName.trim() ? ['Character'] : []),
    ...(purpose.trim() ? ['Purpose'] : []),
    ...(compact && isSecret ? ['Secret'] : []),
  ];
  const moreOptionsLabel = !moreOptions && optionsInUse.length > 0 ? `More options: ${optionsInUse.join(', ')}` : 'More options';

  const secretRollBox = (
    <input
      id="secretRoll"
      type="checkbox"
      checked={isSecret}
      onChange={(e) => setIsSecret(e.target.checked)}
      disabled={isRolling}
      className="w-3 h-3 rounded-sm border-ink-muted/30 text-brand-ink disabled:opacity-50 disabled:cursor-not-allowed"
    />
  );
  // Not "only you": the server sends every secret roll to the GM as well,
  // deliberately, for audit and dispute resolution. Saying otherwise promises
  // a privacy the app does not provide.
  const secretRollWords = <span>{compact ? 'Secret Roll' : 'Secret Roll (hidden from other players)'}</span>;
  const secretRoll = compact ? (
    // The box inside its label, which a finger presses; the label short, to share its row.
    <label title="Hidden from other players" className="touch-target flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
      {secretRollBox}
      <EyeOff className="w-3 h-3" />
      {secretRollWords}
    </label>
  ) : (
    <div className="flex items-center gap-2">
      {secretRollBox}
      <label
        htmlFor="secretRoll"
        className="flex items-center gap-1 text-xs text-ink-secondary cursor-pointer"
      >
        <EyeOff className="w-3 h-3" />
        {secretRollWords}
      </label>
    </div>
  );

  const rollButton = (
    <button
      type="submit"
      aria-disabled={isRolling}
      disabled={!expression.trim() || rateLimitCooldown > 0}
      onClick={unlessBusy(isRolling)}
      className={cn('shrink-0', compact && 'touch-target', `
        flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md
        bg-success/15 hover:bg-success/25 border border-success/30 text-success-ink font-semibold text-xs shadow-xs
        disabled:opacity-50 disabled:cursor-not-allowed
        transition-all duration-200
      `)}
    >
      {isRolling ? (
        <>
          <motion.div
            animate={{ rotate: 360 }}
            transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
          >
            <Dices className="w-4 h-4" />
          </motion.div>
          <span>Rolling...</span>
        </>
      ) : (
        <>
          <Send className="w-4 h-4" />
          <span>Roll</span>
        </>
      )}
    </button>
  );

  const clearFieldsButton = (
    <button
      type="button"
      onClick={handleClear}
      disabled={isRolling}
      className={cn(`
        px-2 py-1.5 rounded-md border border-ink-muted/30
        bg-paper/50 hover:bg-paper/70
        text-ink
        disabled:opacity-50 disabled:cursor-not-allowed
        transition-all duration-200
      `, compact && 'touch-target inline-flex items-center justify-center')}
      title="Clear all fields"
      aria-label="Clear all fields"
    >
      <RotateCcw className="w-4 h-4" />
    </button>
  );

  const moreOptionsButton = (
    <button
      type="button"
      onClick={() => setMoreOptions((open) => !open)}
      aria-expanded={moreOptions}
      aria-controls="dice-more-options"
      aria-label={moreOptionsLabel}
      title={moreOptionsLabel}
      className={cn('shrink-0 flex items-center justify-center gap-1 px-2 py-1 rounded-md border border-ink-muted/30 text-xs text-ink-secondary hover:bg-surface transition-all', compact && 'touch-target')}
    >
      <ChevronDown className={cn('w-3 h-3 transition-transform', moreOptions && 'rotate-180')} aria-hidden="true" />
      {/* Short, to share the row; what it hides that the next roll carries is counted, and named in its name. */}
      {!moreOptions && optionsInUse.length > 0 ? `More (${optionsInUse.length})` : 'More'}
    </button>
  );

  // Only worth offering once there is a secret roll to hide. Purely a view
  // preference over rolls this person may already see.
  const secretRollsToggle = hasSecretRolls && (
    <button
      onClick={() => setShowSecretRolls((show) => !show)}
      aria-pressed={showSecretRolls}
      className={`flex items-center gap-1 px-2 py-1 text-xs rounded-md border transition-all ${
        showSecretRolls
          ? 'border-field-edge bg-paper/50 text-ink hover:bg-paper/70'
          : 'border-accent-ink bg-warm-amber/10 text-accent-ink'
      }${compact ? ' touch-target' : ''}`}
      title={
        showSecretRolls
          ? 'Hide secret rolls in this list (only affects your view)'
          : 'Show secret rolls in this list (only affects your view)'
      }
    >
      {showSecretRolls ? <Eye className="w-3 h-3" aria-hidden="true" /> : <EyeOff className="w-3 h-3" aria-hidden="true" />}
      {/* On a phone, the icon alone, to share the row with Secret Roll. */}
      {compact ? <span className="sr-only">Secret</span> : <span>Secret</span>}
    </button>
  );

  // GM only.
  const clearHistoryButton = userRole === 'GM' && rolls.length > 0 && (
    <button
      onClick={handleClearHistory}
      className={`flex items-center gap-1 px-2 py-1 text-xs rounded-md border border-danger/30 bg-danger/10 text-danger-ink hover:bg-danger/15 transition-all${compact ? ' touch-target' : ''}`}
      title="Clear all roll history"
    >
      <Trash2 className="w-3 h-3" aria-hidden="true" />
      {compact ? <span className="sr-only">Clear</span> : <span>Clear</span>}
    </button>
  );

  return (
    <>
    {campaign?.id && (
      <DiceMacroManager
        isOpen={isMacroManagerOpen}
        onClose={() => setIsMacroManagerOpen(false)}
        campaignId={campaign.id}
        initialExpression={expression}
        onMacrosChanged={setMacros}
      />
    )}

    <ConfirmDialog
      isOpen={confirmClear}
      title="Clear Roll History"
      message="Clear all roll history for everyone? This cannot be undone."
      confirmLabel="Clear History"
      variant="danger"
      onConfirm={handleConfirmClear}
      onCancel={() => setConfirmClear(false)}
    />
    <div className="h-full flex flex-col bg-surface/50 backdrop-blur-xs rounded-lg border border-ink-muted/20 relative">
      {/* Header. The compact layout's sheet names the panel already, so
          there the log starts at the top, and Secret and Clear go under the
          controls. */}
      {!compact && (
      <div className="shrink-0 p-3 border-b border-ink-muted/20">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Dices className="w-4 h-4 text-brand-ink" />
            <h2 className="text-base font-semibold text-ink">
              Dice Roller
            </h2>
          </div>
          <div className="flex items-center gap-1.5">
          {secretRollsToggle}
          {clearHistoryButton}
          </div>
        </div>
      </div>
      )}

      {/* Roll list — a running log, oldest first, like the chat beside it.
          It takes the room the controls leave and is the panel's one scroll
          area; on the compact layout the controls keep their own height. */}
      <div className="relative flex-1 min-h-0 flex flex-col">
      <div
        ref={rollsContainerRef}
        onScroll={handleRollsScroll}
        role="log"
        aria-live={historyIn ? 'polite' : 'off'}
        aria-label="Dice rolls"
        aria-relevant="additions"
        className={compact ? 'flex-1 overflow-y-auto px-2 py-1 min-h-0' : 'flex-1 overflow-y-auto p-3 min-h-0'}
      >
        {historyFailed && <LoadFailed onRetry={() => setHistoryTries((n) => n + 1)} className="text-xs">Earlier rolls could not be loaded.</LoadFailed>}
        {rolls.length === 0 ? !historyFailed && (
          <div className="flex flex-col items-center justify-center h-full text-center p-4">
            <Dices className="w-10 h-10 text-ink-muted/40 mb-2" />
            <p className="text-ink-secondary text-xs">
              No rolls yet. Roll some dice to get started!
            </p>
          </div>
        ) : (
          // Oldest at the top, newest at the bottom, like the chat panel beside
          // it. `shownRolls` is newest-first in state, so this reverses a copy
          // rather than mutating it.
          <div className={compact ? 'space-y-1' : 'space-y-1.5'}>
            {/* Each roll has a boundary of its own: one that cannot be drawn
                is a short line, and the log and the page go on. */}
            {[...shownRolls].reverse().map((roll) => (
              <ErrorBoundary key={rollKey(roll)} fallback={UNDRAWABLE_ROLL}>
                <DiceResult
                  roll={roll}
                  isCurrentUser={user?.id === roll.userId}
                  rollerIsGM={roll.userId !== null && gmUserIds.has(roll.userId)}
                  dense
                  when={formatRollTime(roll.timestamp)}
                />
              </ErrorBoundary>
            ))}
            {shownRolls.length === 0 && (
              <p className="text-xs text-ink-secondary text-center py-6">
                Secret rolls are hidden. Use the eye button to show them.
              </p>
            )}
            <div ref={rollsEndRef} />
          </div>
        )}
      </div>
      {newBelow && <JumpToNewest onClick={jumpToNewest} />}
      </div>

      {/* Input Area */}
      {/* The controls never scroll as they are; only More options open on a
          very short half sheet can take them past four fifths of the panel. */}
      {/* TODO(ui): on a phone, with More options open and the Dice sheet at its default height, the controls leave the log about one roll's height or less (46 to 78 px measured); the newest roll should stay whole above them. */}
      <div className={cn('shrink-0', compact ? 'max-h-[80%] overflow-y-auto overscroll-contain p-2' : 'p-3', 'border-t border-ink-muted/20 bg-surface/80 backdrop-blur-xs')}>
        {/* Paused notice: rolls still work, but only in this browser */}
        {isPaused && (
          <p className="text-xs text-accent-ink text-center mb-2 italic">
            Session paused: rolls from this tab stay on your own screen.
          </p>
        )}
        {isSpectator && (
          <p className="text-xs text-stone-gray text-center mb-2 italic">
            You are watching this campaign: the dice are the players' to roll.
          </p>
        )}
        <KeptWhileSignedOut
          className="mb-2"
          typed={typed && [expression, characterName, purpose].some((text) => text.trim() !== '')}
          ofCampaign
          kept="What you typed is still here, but it can't be rolled until you sign in again."
          then="then come back and press Roll."
        />
        {/* Error Message */}
        <AnimatePresence>
          {error && (
            <motion.div role="alert"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="mb-2 flex items-center gap-2 text-danger-ink text-xs"
            >
              <AlertCircle className="w-3 h-3 shrink-0" />
              <span className="ligatures-none">{error}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* The seven dice, one row, each a share of the width. */}
        <div role="group" aria-label="Dice" className={cn('grid grid-cols-7 gap-1', compact ? 'mb-1.5' : 'mb-2')}>
          {quickRollButtons}
        </div>

        {/* The expression, Roll and More options, then what More options hides.
            The two arrangements put the same parts in different places; each
            part has a key, so a change of arrangement keeps its element and
            the keyboard (a turned tablet once put the focus from Character on
            Secret Roll). */}
        <form onSubmit={handleSubmit} className="space-y-1.5">
          <div key="expression" className="flex gap-1.5">
            {expressionInput}
            {rollButton}
            {compact ? moreOptionsButton : clearFieldsButton}
          </div>
          {!compact && (
            // The other rolls and Secret Roll stay in sight on the desktop.
            <div key="chips" className="flex flex-wrap items-center gap-1.5">
              {specialRollButtons}
              {savedRollButtons}
              {savedButton}
              {savedRollsFailed}
              {moreOptionsButton}
              <span className="ml-auto">{secretRoll}</span>
            </div>
          )}
          <div
            key="more"
            id="dice-more-options"
            hidden={!moreOptions}
            // A box here with the keyboard opens More options, so a turn of a
            // tablet leaves the box being typed in on screen.
            onFocus={() => setMoreOptions(true)}
            className={cn('space-y-1.5', !moreOptions && 'hidden')}
          >
            {compact && (
              <div className="flex flex-wrap items-center gap-1.5">
                {specialRollButtons}
                {savedRollButtons}
                {savedButton}
                {savedRollsFailed}
              </div>
            )}
            <Fragment key="character-and-purpose">{characterAndPurpose}</Fragment>
            {compact && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {secretRoll}
                <span className="ml-auto flex items-center gap-1.5">
                  {clearFieldsButton}
                  {secretRollsToggle}
                  {clearHistoryButton}
                </span>
              </div>
            )}
          </div>
        </form>

        {/* The countdown after too many rolls. */}
        {rateLimitCooldown > 0 && (
          <div className="mt-1.5 text-xs text-danger-ink text-center font-medium">
            You may roll again in: {rateLimitCooldown} second{rateLimitCooldown !== 1 ? 's' : ''}
          </div>
        )}
      </div>

      {/* Secret roll popup: the confirmation that my own secret roll landed */}
      <Modal
        open={secretRollResult !== null}
        onClose={() => setSecretRollResult(null)}
        title="Secret Roll"
        icon={EyeOff}
        size="sm"
        footer={
          <button
            type="button"
            onClick={() => setSecretRollResult(null)}
            className="w-full px-3 py-2 rounded-md bg-brand hover:bg-brand-hover text-brand-text font-semibold text-sm shadow-xs transition-all"
          >
            Close
          </button>
        }
      >
        <p className="text-xs text-ink-muted -mt-4 mb-4">
          {userRole === 'GM' ? 'Hidden from the players' : 'Hidden from other players - your GM can still see it'}
        </p>
        {secretRollResult && (
          <div className="bg-paper rounded-lg p-3 shadow-inner">
            <ErrorBoundary fallback={UNDRAWABLE_ROLL}>
              <DiceResult
                roll={secretRollResult}
                isCurrentUser={true}
                rollerIsGM={userRole === 'GM'}
              />
            </ErrorBoundary>
          </div>
        )}
      </Modal>
    </div>
    </>
  );
}

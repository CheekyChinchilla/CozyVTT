// ============================================
// Changing a token at a press, one request at a time: a turn on the map, and
// the quick controls of Edit Token. A change shows at once; while one of a
// token's requests waits for the server, newer changes wait behind it, only
// the newest of each field, and go together once it is answered, so the
// server stores what was pressed last. A refused change puts back what the
// server last stored, once no newer change of that field is still to go: this
// page's own, or another member's that the server sent while this page's
// waited.
// ============================================

/** The token a change is for, on the map it was made on. */
export interface ChangeTarget {
  campaignId: string;
  mapId: string;
  tokenId: string;
}

export interface TokenChangesOptions<C extends object> {
  /** Ask the server to store these fields of the token. */
  send: (target: ChangeTarget, changes: C) => Promise<unknown>;
  /** Show the token with these fields: a change just made, or what the server last stored. */
  show: (target: ChangeTarget, values: Partial<C>) => void;
  /** These fields are answered, stored or refused, and no newer change of them waits. */
  settled?: (target: ChangeTarget, fields: Array<keyof C>) => void;
  /** The server refused a change; what it last stored is already shown again. */
  refused: (err: unknown) => void;
}

export interface TokenChanges<C extends object> {
  /**
   * Change a token's fields. `shown` is what is on screen for them now, taken
   * as stored for a field with no change waiting. Left out by a page that
   * shows the table's own value again once a field is `settled`.
   */
  change(target: ChangeTarget, changes: C, shown?: Partial<C>): void;
  /**
   * The server sent a token's fields as it stores them (the map sent again
   * after a change, another member's change included). Kept for a refusal to
   * put back while a change of that token waits; otherwise there is nothing
   * to keep, since the screen already shows it. Answers whether one waits.
   */
  heard(target: Pick<ChangeTarget, 'mapId' | 'tokenId'>, values: Partial<C>): boolean;
}

interface Pending<C> {
  target: ChangeTarget;
  /** What the server last stored, by this page's replies or as it sent since. */
  stored: Partial<C>;
  /** The newest changes to send once the ones on their way are answered. */
  next: C | null;
}

export function createTokenChanges<C extends object>({ send, show, settled, refused }: TokenChangesOptions<C>): TokenChanges<C> {
  const pending = new Map<string, Pending<C>>();
  const keyOf = (target: Pick<ChangeTarget, 'mapId' | 'tokenId'>) => `${target.mapId}:${target.tokenId}`;

  const sendNow = (entry: Pending<C>, changes: C) => {
    send(entry.target, changes).then(
      () => settle(entry, changes, null),
      (err: unknown) => settle(entry, changes, { err }),
    );
  };

  /** One request answered: send what waits, and end each of its fields that has nothing newer to go. */
  const settle = (entry: Pending<C>, sent: C, refusal: { err: unknown } | null) => {
    if (!refusal) entry.stored = { ...entry.stored, ...sent };
    const next = entry.next;
    entry.next = null;
    if (next) sendNow(entry, next);
    else pending.delete(keyOf(entry.target));

    const done = (Object.keys(sent) as Array<keyof C>).filter((field) => !next || !(field in next));
    if (done.length === 0) return;
    const back: Partial<C> = {};
    for (const field of done) {
      if (field in entry.stored) back[field] = entry.stored[field];
      delete entry.stored[field];
    }
    if (refusal) {
      show(entry.target, back);
      refused(refusal.err);
    }
    settled?.(entry.target, done);
  };

  return {
    change(target, changes, shown = {}) {
      show(target, changes);
      const key = keyOf(target);
      const entry = pending.get(key);
      if (entry) {
        entry.stored = { ...shown, ...entry.stored };
        entry.next = { ...entry.next, ...changes };
        return;
      }
      const fresh: Pending<C> = { target, stored: { ...shown }, next: null };
      pending.set(key, fresh);
      sendNow(fresh, changes);
    },
    heard(target, values) {
      const entry = pending.get(keyOf(target));
      if (entry) entry.stored = { ...entry.stored, ...values };
      return entry !== undefined;
    },
  };
}

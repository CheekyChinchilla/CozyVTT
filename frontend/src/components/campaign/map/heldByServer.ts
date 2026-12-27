// ============================================
// What the server holds of each wall or light this page changed, while it has
// not answered for the change.
//
// The page draws a change as it sends it. One the server refuses is put back
// to what the server has, which need not be how the page had it before that
// change: an earlier one may have been refused too, and someone else may have
// changed it meanwhile.
//
// Pure: no React, no socket.
// ============================================

/** The answer to a change that was not made. */
export const REFUSED = Symbol('refused');

interface Held<T> {
  /** The thing as the server has it as far as this page has heard; null for none. */
  now: T | null;
  /** The changes of it that are not answered. */
  unanswered: number;
  /** Whether the page may show another than `now`: a change was refused, or someone else made one. */
  apart: boolean;
}

export class HeldByServer<T extends { id: string }> {
  private readonly things = new Map<string, Held<T>>();

  /** A change of `id` is sent; `before` is the thing as the page had it until then, null for a new one. */
  sent(id: string, before: T | null): void {
    const thing = this.things.get(id);
    if (thing) thing.unanswered += 1;
    else this.things.set(id, { now: before, unanswered: 1, apart: false });
  }

  /**
   * The server answered a change of `id` that made it `after`, null for one
   * taken away, or refused it. Says what the page is to show once the last
   * one is answered, and undefined where it shows that already or another is
   * still on its way.
   */
  answered(id: string, after: T | null | typeof REFUSED): T | null | undefined {
    const thing = this.things.get(id);
    if (!thing) return undefined;
    thing.unanswered -= 1;
    if (after === REFUSED) thing.apart = true;
    else thing.now = after;
    if (thing.unanswered > 0) return undefined;
    this.things.delete(id);
    return thing.apart ? thing.now : undefined;
  }

  /** The server says that `id` is `now`, null for gone, by a change of someone else's. */
  heard(id: string, now: T | null): void {
    const thing = this.things.get(id);
    if (!thing) return;
    thing.now = now;
    thing.apart = true;
  }

  /** The server has this whole list, and nothing besides. */
  heardAll(list: readonly T[]): void {
    for (const id of this.things.keys()) this.heard(id, list.find((one) => one.id === id) ?? null);
  }

  /** A new map: nothing sent on the last one counts any more. */
  reset(): void {
    this.things.clear();
  }
}

// ============================================
// The page's own edits of one thing of a map (its walls, its lights or its
// fog) that the server has not answered yet, and whether what the page shows is
// what is stored.
//
// A tool draws an edit as it sends it. One the server refuses, or never
// answers, is drawn and not made: the GM would go on seeing ground as covered,
// or a light as out, that the players see. So what is stored is asked for, until
// it comes, and shown in place of what was drawn.
//
// Pure: no React, no socket.
// ============================================

/** How long what is stored is waited for before it is asked for again, in milliseconds. The server drops a request past a few a second without a word. */
export const ASKED_AGAIN_AFTER_MS = 5_000;

export class EditsUnderWay {
  /** The edits with no answer yet, with the walls or lights each changes. */
  private readonly unanswered = new Set<{ ids: readonly string[] }>();
  /** Whether the page may show what is not stored. */
  private isWrong = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  /**
   * `ask` sends for what is stored, and says whether it could.
   * `isToldOfOwn`: whether the page takes the server's news of its own edits
   * too, as it does of the fog. It passes over that of a wall or a light, which
   * a list from before the edit would then lack for good.
   */
  constructor(private readonly ask: () => boolean, private readonly isToldOfOwn: boolean) {}

  /** An edit is sent. What this returns is called once, with whether the page is right about it: it is made, or taken back. */
  sent(ids: readonly string[] = []): (isRight: boolean) => void {
    const edit = { ids };
    this.unanswered.add(edit);
    return (isRight) => {
      // One of a map that was left is for nothing.
      if (!this.unanswered.delete(edit)) return;
      if (!isRight) this.isWrong = true;
      this.askIfWrong();
    };
  }

  /** Someone else changed `id`, and the page shows that. An edit of it on its way may be made after theirs. */
  heard(id: string): void {
    if ([...this.unanswered].some(({ ids }) => ids.includes(id))) this.isWrong = true;
  }

  /** The page has taken all there is, as the server sent it. An edit drawn meanwhile may not be in it yet. */
  tookWhole(): void {
    if (this.unanswered.size === 0) {
      this.isWrong = false;
      clearTimeout(this.timer);
    } else if (!this.isToldOfOwn) {
      this.isWrong = true;
    }
  }

  /** Another map, or none. */
  reset(): void {
    this.unanswered.clear();
    this.isWrong = false;
    clearTimeout(this.timer);
  }

  /** Ask for what is stored once no edit is on its way, which the answer might not hold. */
  private askIfWrong(): void {
    if (!this.isWrong || this.unanswered.size > 0) return;
    clearTimeout(this.timer);
    if (this.ask()) this.timer = setTimeout(() => this.askIfWrong(), ASKED_AGAIN_AFTER_MS);
  }
}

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
  private unanswered = 0;
  /** Whether the page may show what is not stored. */
  private isWrong = false;
  /** Of which map, by number: an answer for one that was left is for nothing. */
  private map = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  /**
   * `ask` sends for what is stored, and says whether it could.
   * `isToldOfOwn`: whether the page takes the server's news of its own edits
   * too, as it does of the fog. It passes over that of a wall or a light, which
   * a list from before the edit would then lack for good.
   */
  constructor(private readonly ask: () => boolean, private readonly isToldOfOwn: boolean) {}

  /** An edit is sent. What this returns is called once, with whether the page is right about it: it is made, or taken back. */
  sent(): (isRight: boolean) => void {
    this.unanswered += 1;
    const { map } = this;
    return (isRight) => {
      if (map !== this.map) return;
      this.unanswered -= 1;
      if (!isRight) this.isWrong = true;
      this.askIfWrong();
    };
  }

  /** The page has taken all there is, as the server sent it. An edit drawn meanwhile may not be in it yet. */
  tookWhole(): void {
    if (this.unanswered === 0) {
      this.isWrong = false;
      clearTimeout(this.timer);
    } else if (!this.isToldOfOwn) {
      this.isWrong = true;
    }
  }

  /** Another map, or none. */
  reset(): void {
    this.map += 1;
    this.unanswered = 0;
    this.isWrong = false;
    clearTimeout(this.timer);
  }

  /** Ask for what is stored once no edit is on its way, which the answer might not hold. */
  private askIfWrong(): void {
    if (!this.isWrong || this.unanswered > 0) return;
    clearTimeout(this.timer);
    if (this.ask()) this.timer = setTimeout(() => this.askIfWrong(), ASKED_AGAIN_AFTER_MS);
  }
}

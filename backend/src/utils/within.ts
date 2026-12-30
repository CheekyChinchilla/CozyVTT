/** What work, or a wait, fails with once it has had all the time there is for it. */
export class NotInTime extends Error {}

/** `work`, or what `late` gives in its place, called at the moment `ms` have passed besides those it says are not to count (`besides`, how many so far). */
export async function orLate<T, L>(ms: number, work: Promise<T>, late: () => L, besides: () => number = () => 0): Promise<T | L> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<L>((resolve) => {
        const wait = (left: number, granted: number) => {
          timer = setTimeout(() => {
            const more = besides() - granted;
            if (more > 0) wait(more, granted + more);
            else resolve(new Promise<L>((given) => { given(late()); }));
          }, left);
        };
        wait(Math.max(0, ms), 0);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** `work`, or NotInTime once its time has passed (orLate). */
export function within<T>(ms: number, what: string, work: Promise<T>, besides?: () => number): Promise<T> {
  return orLate(ms, work, () => { throw new NotInTime(`${what} took longer than ${ms / 1000} seconds`); }, besides);
}

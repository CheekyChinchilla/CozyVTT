/** What work, or a wait, fails with once it has had all the time there is for it. */
export class NotInTime extends Error {}

/** `work`, or NotInTime once `ms` have passed besides those it says are not to count (`besides`, how many so far). */
export async function within<T>(ms: number, what: string, work: Promise<T>, besides: () => number = () => 0): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        const wait = (left: number, granted: number) => {
          timer = setTimeout(() => {
            const more = besides() - granted;
            if (more > 0) wait(more, granted + more);
            else reject(new NotInTime(`${what} took longer than ${ms / 1000} seconds`));
          }, left);
        };
        wait(ms, 0);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

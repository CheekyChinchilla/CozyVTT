import { inBackground } from './backgroundWork';
import logger from './logger';

/** How long after a failure the table is told once more. */
const TELL_AGAIN_MS = 250;

/**
 * Run `tell`, and once more a moment later if it fails. It reads what it
 * sends from the database, which can fail for a moment (no free connection,
 * a dropped one), and nothing else would tell the pages: they would stay on
 * what they had until they next connect. Only for a `tell` that reads the
 * whole state again each time, so doing it twice is the same as once. It
 * fails as `tell` does when the second try fails too.
 *
 * `failedOnce` is called when the first try has failed, for a caller that
 * does not wait for the second. The wait and the second try are counted
 * (utils/backgroundWork.ts), so a shutdown lets them end.
 */
export async function tellTwice<T>(tell: () => Promise<T>, failedOnce?: () => void): Promise<T> {
  try {
    return await tell();
  } catch (error) {
    logger.warn('The table could not be told of a change; trying once more', { err: error });
    failedOnce?.();
    return new Promise<T>((resolve, reject) => {
      inBackground('the table told of a change once more', async () => {
        await new Promise((again) => setTimeout(again, TELL_AGAIN_MS));
        await tell().then(resolve, reject);
      });
    });
  }
}

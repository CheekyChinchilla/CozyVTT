/**
 * How long a test waits for what is on its way: a message to a page, a row
 * being saved, a change taking its place in a line. In a full run other files
 * keep the database busy, and one save has taken over four seconds. It is
 * longer than the server lets a change wait (MAP_TURN_LIMITS), so what has not
 * come by then is not coming, and shorter than any file gives one of its tests.
 */
export const ON_ITS_WAY_MS = 15_000;

/** Wait until this is so, or ON_ITS_WAY_MS have passed: what a test then finds missing never came. */
export async function soon(isSo: () => boolean | Promise<boolean>): Promise<void> {
  for (let waited = 0; waited < ON_ITS_WAY_MS && !(await isSo()); waited += 10) await new Promise((resolve) => { setTimeout(resolve, 10); });
}

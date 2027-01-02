/**
 * What `fn` costs, in milliseconds: the lesser of the time on the clock and
 * the processor time. A test that compares what two pieces of work cost reads
 * this. The clock runs on while a busy machine gives the processor to
 * something else, and the processor time counts what other threads of the
 * process did meanwhile, such as collecting memory; the work itself took no
 * longer than either.
 */
export function costMs(fn: () => void): number {
  const before = process.cpuUsage();
  const started = performance.now();
  fn();
  const onTheClock = performance.now() - started;
  const { user, system } = process.cpuUsage(before);
  return Math.min(onTheClock, (user + system) / 1000);
}

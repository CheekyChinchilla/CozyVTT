/**
 * The processor time `fn` takes, in milliseconds. A test that compares what
 * two pieces of work cost reads this, so that a machine busy with something
 * else, which lengthens a long piece of work more than a short one on the
 * clock, does not change the answer.
 */
export function cpuMs(fn: () => void): number {
  const before = process.cpuUsage();
  fn();
  const { user, system } = process.cpuUsage(before);
  return (user + system) / 1000;
}

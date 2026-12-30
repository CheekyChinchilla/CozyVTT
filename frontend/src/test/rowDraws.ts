/**
 * How many of `rows` have been drawn again since the last call, counted by
 * the rows whose `field` was read: a field only the row itself draws from. A
 * memoised row whose data and handlers are the same is not run, so reads none.
 */
export function watchRowDraws<Row extends object>(rows: readonly Row[], field: keyof Row): () => number {
  const read = new Set<Row>();
  for (const row of rows) {
    const value = row[field];
    Object.defineProperty(row, field, {
      configurable: true,
      enumerable: true,
      get: () => {
        read.add(row);
        return value;
      },
    });
  }
  return () => {
    const drawn = read.size;
    read.clear();
    return drawn;
  };
}

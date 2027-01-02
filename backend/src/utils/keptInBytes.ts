/**
 * What is kept for a while because it may be asked for again, and takes room:
 * all of one kind together may take so many bytes, and past that what was kept
 * first is let go. The newest is kept whatever its size, or something that takes
 * more alone would be made again each time it is asked for.
 */
export interface KeptInBytes {
  /** Keeps one more, of that size. `letGo` is run once, where it has to go. Answers what takes it out before that. */
  keep(bytes: number, letGo: () => void): () => void;
  /** What all that is kept takes now. */
  bytes(): number;
}

/** `limit` is read as each is kept. */
export function keptInBytes(limit: { readonly atMostBytes: number }): KeptInBytes {
  const kept = new Set<{ bytes: number; letGo: () => void }>();
  let total = 0;
  return {
    bytes: () => total,
    keep(bytes, letGo) {
      const one = { bytes, letGo };
      const forget = (other: typeof one) => {
        if (kept.delete(other)) total -= other.bytes;
      };
      kept.add(one);
      total += bytes;
      for (const other of kept) {
        if (total <= limit.atMostBytes || other === one) break;
        forget(other);
        other.letGo();
      }
      return () => { forget(one); };
    },
  };
}

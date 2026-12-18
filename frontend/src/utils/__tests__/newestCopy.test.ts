import { describe, it, expect } from 'vitest';
import { isAtLeastAsNew } from '../newestCopy';

const at = (updatedAt: string) => ({ updatedAt });

describe('which of two copies is the newer', () => {
  it('is the later by updatedAt, a copy of the same time counting as new as the other', () => {
    expect(isAtLeastAsNew(at('2026-01-01T00:05:00.000Z'), at('2026-01-01T00:04:00.000Z'))).toBe(true);
    expect(isAtLeastAsNew(at('2026-01-01T00:04:00.000Z'), at('2026-01-01T00:05:00.000Z'))).toBe(false);
    expect(isAtLeastAsNew(at('2026-01-01T00:05:00.000Z'), at('2026-01-01T00:05:00.000Z'))).toBe(true);
  });

  it('counts a copy whose time cannot be read as the newer, either way round', () => {
    expect(isAtLeastAsNew(at(''), at('2026-01-01T00:05:00.000Z'))).toBe(true);
    expect(isAtLeastAsNew(at('2026-01-01T00:05:00.000Z'), at('not a time'))).toBe(true);
  });
});

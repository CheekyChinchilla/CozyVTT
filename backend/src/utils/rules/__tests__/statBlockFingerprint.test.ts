/**
 * A stat block's fingerprint (utils/rules/statBlockFingerprint.ts): the same
 * for two copies of one stat block, whatever order their keys are in, and
 * another for any change to what it holds.
 */

import { STAT_BLOCK_FINGERPRINT_PATTERN, canonicalJson, statBlockFingerprint } from '../statBlockFingerprint';

const block = {
  gameSystem: 'brine-and-bellows', ac: 0, notes: 'Lurks.', values: { grit: 60, knacks: [{ id: 'row-a', knack_name: 'Climb', value: 70 }] },
  traits: [{ name: 'Values (part 2)', description: 'Nerve: 283' }],
};

describe('a stat block\'s fingerprint', () => {
  it('is 14 hex digits, the same for a copy with its keys in another order and for one read back from JSON', () => {
    const fingerprint = statBlockFingerprint(block);
    expect(fingerprint).toMatch(STAT_BLOCK_FINGERPRINT_PATTERN);
    const reordered = { traits: block.traits, values: { knacks: block.values.knacks, grit: 60 }, notes: 'Lurks.', ac: 0, gameSystem: 'brine-and-bellows' };
    expect(statBlockFingerprint(reordered)).toBe(fingerprint);
    expect(statBlockFingerprint(JSON.parse(JSON.stringify(block)))).toBe(fingerprint);
    // A key holding undefined is not in the stat block JSON carries.
    expect(statBlockFingerprint({ ...block, speed: undefined })).toBe(fingerprint);
  });

  it('changes with any value, a line of notes, a trait or an entry\'s order', () => {
    const fingerprint = statBlockFingerprint(block);
    for (const changed of [
      { ...block, notes: 'Lurks.\n' },
      { ...block, values: { ...block.values, grit: 61 } },
      { ...block, traits: [] },
      { ...block, values: { ...block.values, knacks: [...block.values.knacks, { id: 'row-b' }] } },
      { ...block, ac: '0' },
    ]) expect(statBlockFingerprint(changed)).not.toBe(fingerprint);
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
  });

  it('is the same number every run, so a page and the server agree', () => {
    expect(statBlockFingerprint({})).toBe(statBlockFingerprint({}));
    expect(statBlockFingerprint(null)).toMatch(STAT_BLOCK_FINGERPRINT_PATTERN);
    expect(canonicalJson({ b: 1, a: [true, null, 'x'] })).toBe('{"a":[true,null,"x"],"b":1}');
  });
});

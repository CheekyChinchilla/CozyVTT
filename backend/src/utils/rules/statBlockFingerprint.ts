/**
 * A stat block's fingerprint: a short text that changes when anything the
 * stat block holds changes, worked out the same way in the browser and on
 * the server (this file is the same in both). A save of a stat block names
 * the fingerprint of the stat block its editor took as stored
 * (`drawnFrom`), so the server can tell an edit of what it stores now from
 * an edit of a copy an update has since written into
 * (services/statBlockInCampaign.ts). It tells copies apart; it keeps no
 * secret.
 */

/** A fingerprint's text: 14 lowercase hex digits. */
export const STAT_BLOCK_FINGERPRINT_PATTERN = /^[0-9a-f]{14}$/;

/** A JSON value as text with every object's keys in order, so two copies of one value give one text. A key whose value is undefined is left out, as JSON leaves it out. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** A 53-bit hash of a text, from two 32-bit lanes mixed at the end. */
function hash53(text: string): number {
  let first = 0xdeadbeef;
  let second = 0x41c6ce57;
  for (let at = 0; at < text.length; at += 1) {
    const unit = text.charCodeAt(at);
    first = Math.imul(first ^ unit, 2654435761);
    second = Math.imul(second ^ unit, 1597334677);
  }
  first = Math.imul(first ^ (first >>> 16), 2246822507);
  first ^= Math.imul(second ^ (second >>> 13), 3266489909);
  second = Math.imul(second ^ (second >>> 16), 2246822507);
  second ^= Math.imul(first ^ (first >>> 13), 3266489909);
  return 4294967296 * (2097151 & second) + (first >>> 0);
}

/** The fingerprint of a stat block, or of any JSON value. */
export function statBlockFingerprint(statBlock: unknown): string {
  return hash53(canonicalJson(statBlock)).toString(16).padStart(14, '0');
}

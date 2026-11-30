/**
 * What the update and restore previews say of a part whose type changes:
 * a text made a long text keeps every value, a long text made a text keeps
 * what fits and moves the whole value, and any other change only names the
 * types, its values moving.
 */
import { describe, it, expect } from 'vitest';
import { describeChange } from '../game-systems/ChangeReport';

describe('a change of a part\'s type, in words', () => {
  it('says a text made a long text keeps every value', () => {
    expect(describeChange({ kind: 'type', from: 'text', to: 'longtext' })).toBe('now a longtext, was a text: every value stays');
  });

  it('says a long text made a text keeps what fits and moves the whole value', () => {
    expect(describeChange({ kind: 'type', from: 'longtext', to: 'text' })).toBe(
      'now a text, was a longtext: a value of one line that fits stays; any other keeps its first line, cut to fit, and the whole value moves to Values no longer on the sheet',
    );
  });

  it('names the types alone for any other change', () => {
    expect(describeChange({ kind: 'type', from: 'number', to: 'text' })).toBe('now a text, was a number');
  });
});

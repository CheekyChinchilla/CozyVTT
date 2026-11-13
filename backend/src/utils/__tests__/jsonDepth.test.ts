import { JSON_DEPTH_MAX, jsonNestsDeeperThan } from '../jsonDepth';
import { IMPORT_LIMITS } from '../../validators/campaignImport';

describe('jsonNestsDeeperThan', () => {
  it('counts objects and lists, and nothing inside a string', () => {
    expect(jsonNestsDeeperThan('{"a":[{"b":1}]}', 3)).toBe(false);
    expect(jsonNestsDeeperThan('{"a":[{"b":[1]}]}', 3)).toBe(true);
    expect(jsonNestsDeeperThan(JSON.stringify({ note: '[[[[[[{{{{{{' }), 1)).toBe(false);
    expect(jsonNestsDeeperThan(JSON.stringify({ note: 'a \\" quote [[[[' }), 1)).toBe(false);
  });

  it('is asked with one limit by everything that reads a file from outside', () => {
    expect(JSON_DEPTH_MAX).toBe(32);
    expect(IMPORT_LIMITS.MAX_JSON_DEPTH).toBe(JSON_DEPTH_MAX);
  });
});

/**
 * Which refusals the editors carry the user's changes over for: a save made
 * against a character or template that changed since it was opened. A
 * package updated while a character or template was being made on it is
 * another refusal, shown as the server sends it.
 */
import { it, expect } from 'vitest';
import { isGameSystemChanged, isStaleCharacterSave } from '../staleCharacter';

const refusal = (status: number, code?: string) => ({ response: { status, data: { error: 'Conflict', message: 'm', ...(code ? { code } : {}) } } });

it('takes a 409 for a stale save, with or without a code of its own', () => {
  expect(isStaleCharacterSave(refusal(409))).toBe(true);
  expect(isStaleCharacterSave(refusal(409, 'CHARACTER_CHANGED'))).toBe(true);
  expect(isStaleCharacterSave(refusal(400))).toBe(false);
});

it('does not take GAME_SYSTEM_CHANGED for a stale save', () => {
  expect(isStaleCharacterSave(refusal(409, 'GAME_SYSTEM_CHANGED'))).toBe(false);
  expect(isGameSystemChanged(refusal(409, 'GAME_SYSTEM_CHANGED'))).toBe(true);
  expect(isGameSystemChanged(refusal(409))).toBe(false);
  expect(isGameSystemChanged(refusal(400, 'GAME_SYSTEM_CHANGED'))).toBe(false);
});

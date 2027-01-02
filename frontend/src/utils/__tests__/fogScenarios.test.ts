/**
 * The shared fog scenarios, run against what a player's page draws.
 *
 * The same file runs in the backend suite against what the server sends of
 * the same tokens (see fog-scenarios.json). The page hides a token by the
 * rule the server leaves it out by, so neither can show a player what the
 * other would not.
 */

import { describe, it, expect } from 'vitest';
import fixture from '../__fixtures__/fog-scenarios.json';
import { isTokenVisibleTo, type TokenVisibility } from '@/components/campaign/map/tokenHitTest';
import { TokenLayer, TokenType, type Token } from '@/types';

const { width, height } = fixture.map;

function toToken(t: (typeof fixture.scenarios)[number]['tokens'][number]): Token {
  return {
    id: t.id, name: t.id, imageUrl: '', position: { x: t.x, y: t.y },
    size: 'size' in t && t.size ? t.size : { width: 1, height: 1 }, layer: TokenLayer.TOKEN, visible: true,
    controlledBy: 'controlledBy' in t && t.controlledBy ? t.controlledBy : null, rotation: 0, conditions: [], metadata: {},
    characterId: null, type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, initiative: null,
  };
}

const revealedCells = (revealed: number[] | string) =>
  new Set(Array.isArray(revealed) ? revealed : Array.from({ length: width * height }, (_, cell) => cell));

const player = (revealed: number[] | string): TokenVisibility => ({
  isGM: false, revealedCells: revealedCells(revealed), isOwnToken: (token) => token.controlledBy === fixture.viewer,
  gmShowSpiritTokens: false, mapWidth: width, mapHeight: height,
});

describe('fog scenarios (page: which tokens a player is shown)', () => {
  it.each(fixture.scenarios.map((s) => [s.name, s] as const))('%s', (_name, s) => {
    const shown = s.tokens.map(toToken).filter((token) => isTokenVisibleTo(token, player(s.revealed)));
    expect(shown.map((token) => token.id).sort()).toEqual([...s.expectVisible].sort());
  });
});

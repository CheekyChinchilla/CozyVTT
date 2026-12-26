import { describe, it, expect } from 'vitest';
import { tokenCopyRequest, copyController, copyPosition, tokenControllerStanding } from '../tokenCopy';
import type { Token } from '@/types';
import { CampaignRole, TokenLayer, TokenType, TokenDisposition } from '@/types';

/**
 * The bug this pins: moving a token to another map rebuilt it from a
 * hand-written list of fields. The list left out `type`, so the server's
 * default made a player's token an NPC, and left out nine more besides,
 * among them darkvision and an NPC's stat block. Three move sites and two
 * duplicate sites each had their own list, and each had forgotten something
 * different.
 */
const full: Token = {
  id: 'tok-1',
  characterId: 'char-1',
  name: 'Aldra',
  imageUrl: '/api/assets/tokens/asset-9',
  position: { x: 4, y: 5 },
  size: { width: 2, height: 3 },
  layer: TokenLayer.TOKEN,
  visible: false,
  controlledBy: 'user-7',
  rotation: 90,
  conditions: ['prone'],
  metadata: { mount: 'pony' },
  type: TokenType.PLAYER,
  disposition: TokenDisposition.FRIENDLY,
  hp: { current: 3, max: 12, temp: 2 },
  showHpBar: true,
  notes: 'knows the password',
  initiative: 17,
  sightRadius: 12,
  displayMode: 'full-art',
  statBlock: { ac: 15, speed: '30 ft.', abilities: { str: 10, dex: 14, con: 12, int: 8, wis: 11, cha: 9 } },
  creatureTemplateId: 'creature-3',
  obscured: true,
};

describe('tokenCopyRequest', () => {
  it('carries every field the token has, except where it was', () => {
    const request = tokenCopyRequest(full, { x: 0, y: 0 });
    for (const key of Object.keys(full) as (keyof Token)[]) {
      if (key === 'id' || key === 'position') continue;
      const expected = key === 'imageUrl' ? 'asset-9' : full[key];
      expect({ key, value: (request as unknown as Record<string, unknown>)[key] }).toEqual({ key, value: expected });
    }
  });

  it('puts the token at the position it is given', () => {
    expect(tokenCopyRequest(full, { x: 11, y: 2 }).position).toEqual({ x: 11, y: 2 });
  });

  it('sends the asset id, not a serving path the server would have to unpick', () => {
    expect(tokenCopyRequest(full, { x: 0, y: 0 }).imageUrl).toBe('asset-9');
    expect(tokenCopyRequest({ ...full, imageUrl: 'asset-9' }, { x: 0, y: 0 }).imageUrl).toBe('asset-9');
    expect(tokenCopyRequest({ ...full, imageUrl: '' }, { x: 0, y: 0 }).imageUrl).toBe('');
  });

  it('never carries the id, so the copy is its own token', () => {
    expect((tokenCopyRequest(full, { x: 0, y: 0 }) as unknown as Record<string, unknown>).id).toBeUndefined();
  });
});

describe('copyPosition', () => {
  const map = { width: 20, height: 10, gridType: 'square' } as const;
  const size = { width: 2, height: 2 };

  it('is one cell along and one up, with the whole footprint on the map', () => {
    expect(copyPosition({ position: { x: 3, y: 4 }, size }, map)).toEqual({ x: 4, y: 5 });
    expect(copyPosition({ position: { x: 18, y: 8 }, size }, map)).toEqual({ x: 18, y: 8 });
  });

  it('is a whole square on a map of squares, also beside a token that stands between them', () => {
    expect(copyPosition({ position: { x: 3.4, y: 4.6 }, size }, map)).toEqual({ x: 4, y: 6 });
    expect(copyPosition({ position: { x: 18.3, y: 7.8 }, size }, map)).toEqual({ x: 18, y: 8 });
  });

  // One across and one up would put the copy of a large token over it.
  it('is to the right, edge to edge, on a map with no grid, and to the left where there is no room', () => {
    const open = { ...map, gridType: 'none' } as const;
    expect(copyPosition({ position: { x: 3.337, y: 4.5 }, size }, open)).toEqual({ x: 5.337, y: 4.5 });
    expect(copyPosition({ position: { x: 16, y: 4.5 }, size }, open)).toEqual({ x: 18, y: 4.5 });
    expect(copyPosition({ position: { x: 16.001, y: 4.5 }, size }, open)).toEqual({ x: 14.001, y: 4.5 });
  });

  it('stays whole on a map with no grid that has room on neither side', () => {
    expect(copyPosition({ position: { x: 1, y: 0 }, size }, { width: 3, height: 3, gridType: 'none' })).toEqual({ x: 1, y: 0 });
  });

  it('is on hexes to the right of its own on a map of hexes', () => {
    expect(copyPosition({ position: { x: 3, y: 8.923 }, size: { width: 1, height: 1 } }, { ...map, gridType: 'hex-rows' })).toEqual({ x: 4, y: 8.923 });
    expect(copyPosition({ position: { x: 2.5, y: 7.845 }, size }, { ...map, gridType: 'hex-rows' })).toEqual({ x: 4.5, y: 7.845 });
  });

  it('is none for a token with no place', () => {
    for (const position of [{ x: null, y: 1 }, { x: '3', y: '1' }, null]) {
      expect(copyPosition({ position, size }, map)).toBeNull();
      expect(copyPosition({ position, size }, { ...map, gridType: 'none' })).toBeNull();
      expect(copyPosition({ position, size }, { ...map, gridType: 'hex-rows' })).toBeNull();
    }
  });
});

describe('copyController', () => {
  const members = [
    { userId: 'dm', role: CampaignRole.GM },
    { userId: 'player', role: CampaignRole.PLAYER },
    { userId: 'watcher', role: CampaignRole.SPECTATOR },
  ];

  it('keeps a controller who is still a player', () => {
    expect(copyController('player', members)).toBe('player');
  });

  // controlledBy is never cleared when a member leaves or stops playing, and
  // the server refuses a new token for anyone but a player, so copying the
  // stale id made Duplicate fail on a token that moves and draws fine.
  it.each([
    ['who became a spectator', 'watcher'],
    ['who became the GM', 'dm'],
    ['who left the campaign', 'gone'],
  ])('drops a controller %s', (_why, id) => {
    expect(copyController(id, members)).toBeNull();
  });

  it('keeps nobody as nobody', () => {
    expect(copyController(null, members)).toBeNull();
    expect(copyController(undefined, members)).toBeNull();
  });
});

describe('tokenControllerStanding', () => {
  const members = [
    { userId: 'dm', role: CampaignRole.GM, user: { displayName: 'Dee' } },
    { userId: 'player', role: CampaignRole.PLAYER, user: { displayName: 'Pia' } },
    { userId: 'watcher', role: CampaignRole.SPECTATOR, user: { displayName: 'Wes' } },
  ];

  it('names a controller who is a player', () => {
    expect(tokenControllerStanding('player', members)).toEqual({ kind: 'player', name: 'Pia' });
  });

  // The Token Manager called anyone named on a token "Player", and Edit
  // Token had no entry for them, while they could no longer move it.
  it.each([
    ['who became a spectator', 'watcher', 'Wes'],
    ['who became the GM', 'dm', 'Dee'],
    ['who left the campaign', 'gone', null],
  ])('says a controller %s is no longer a player', (_why, id, name) => {
    expect(tokenControllerStanding(id, members)).toEqual({ kind: 'not a player', name });
  });

  it('says nobody controls a token with no controller', () => {
    expect(tokenControllerStanding(null, members)).toEqual({ kind: 'nobody' });
  });
});

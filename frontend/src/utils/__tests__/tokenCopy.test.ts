import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { footprintsOverlap, mapCells } from '@/components/campaign/map/coords';
import { isFreeStand, nearestFreeStand } from '@/components/campaign/map/hexGrid';
import { useGameStore } from '@/stores/gameStore';
import { newSizeNote, sizeOfNew } from '../newTokenSize';
import { HEX_GRID_TYPES } from '../rules/mapGrid';
import { tokenCopyRequest, copyController, copyPosition, tokenControllerStanding } from '../tokenCopy';
import type { Position, Size, Token } from '@/types';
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

  it('asks the server to keep the copy clear of a token put there meanwhile, and its name as it is', () => {
    const request = tokenCopyRequest(full, { x: 11, y: 2 });
    expect(request.keepClear).toBe(true);
    expect(request).not.toHaveProperty('autoPlace');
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

/** A map may hold a token stored before sizes had a limit, and the server takes no new one like it. */
describe('a copy of a token as large as none may be now', () => {
  const sized = (width: unknown, height: unknown) => ({ ...full, size: { width, height } }) as Token;

  it.each([
    [14, 14, { width: 10, height: 10 }],
    [14, 3, { width: 10, height: 3 }],
    [2, 1e300, { width: 2, height: 10 }],
    [1.5, 2, { width: 2, height: 2 }],
    [0, 2, { width: 1, height: 2 }],
    [10, 10, { width: 10, height: 10 }],
  ])('%s by %s is as near to it as one may be', (width, height, size) => {
    expect(sizeOfNew(sized(width, height).size)).toEqual(size);
    expect(tokenCopyRequest(sized(width, height), { x: 0, y: 0 }).size).toEqual(size);
  });

  it('is said to be of that size, and nothing is said of one as large as its original', () => {
    expect(newSizeNote(sized(14, 3).size, 'copy')).toBe('The copy is 10×3. Each side of a token is a whole number, 10 at most.');
    expect(newSizeNote(sized(14, 3).size, 'template')).toBe('The template is 10×3. Each side of a token is a whole number, 10 at most.');
    expect(newSizeNote({ width: 10, height: 1 }, 'copy')).toBeNull();
    // Nothing readable is one square wherever the table shows it.
    expect(newSizeNote(sized(0, 'wide').size, 'copy')).toBeNull();
  });

  it.each(['square', 'none', 'hex-rows', 'hex-columns'] as const)('is clear of its original (%s)', (gridType) => {
    const on = { id: 'map-1', width: 40, height: 30, gridType };
    const original = { ...sized(14, 14), position: { x: 10, y: 10 } };
    const position = copyPosition(original, on) as Position;
    const size = { width: 10, height: 10 };
    expect(footprintsOverlap(mapCells(on), { position, size }, original)).toBe(false);
    expect([position.x >= 0, position.y >= 0, position.x <= 30, position.y <= 20]).toEqual([true, true, true, true]);
  });

  // One of the copy's size at the original's corner covers other hexes than the original does.
  it.each(HEX_GRID_TYPES)('goes to a free place wherever the map has one, by the original\'s own ground (%s)', (gridType) => {
    let held = 7;
    const upTo = (most: number): number => { held = (held * 1103515245 + 12345) % 2 ** 31; return 1 + Math.floor((held / 2 ** 31) * most); };
    const counted = { free: 0, full: 0, taken: 0 };
    for (let round = 0; round < 400; round++) {
      const on = { id: 'map-1', width: 20 + upTo(5), height: 20 + upTo(5), gridType };
      const hexes = { type: gridType, cols: on.width, rows: on.height, cellPx: 1 };
      const put = (id: string, width: number, height: number): Token => ({ ...sized(width, height), id, position: { x: upTo(on.width - width), y: upTo(on.height - height) } });
      const original = put('original', 10 + upTo(6), upTo(14));
      const there = [original, ...Array.from({ length: upTo(4) }, (_, i) => put(`other-${i}`, upTo(6), upTo(6)))];
      useGameStore.getState().setTokens(there, on.id);
      const position = copyPosition(original, on);
      const size = sizeOfNew(original.size);
      const isFree = nearestFreeStand(hexes, { x: 0, y: 0 }, size, there) !== null;
      counted[isFree ? 'free' : 'full'] += 1;
      if (isFree && !(position && isFreeStand(hexes, { position, size }, there))) counted.taken += 1;
    }
    useGameStore.getState().setTokens([], 'map-1');
    expect(counted.taken).toBe(0);
    expect(Math.min(counted.free, counted.full)).toBeGreaterThan(20);
  });
});

describe('copyPosition', () => {
  const map = { id: 'map-1', width: 20, height: 10, gridType: 'square' } as const;
  const size = { width: 2, height: 2 };
  const one = { width: 1, height: 1 };
  const tok = (token: { position: unknown; size: Size }, over: Partial<Token> = {}): Token => ({ ...full, ...over, ...token }) as Token;
  const copyOf = (token: { position: unknown; size: Size }, on: Parameters<typeof copyPosition>[1] = map) => copyPosition(tok(token), on);
  const onMap = (tokens: Token[], mapId = 'map-1') => useGameStore.getState().setTokens(tokens, mapId);
  beforeEach(() => onMap([]));
  afterEach(() => onMap([]));

  it('is one cell along and one up on a map of squares, while that is clear', () => {
    expect(copyOf({ position: { x: 3, y: 4 }, size: one })).toEqual({ x: 4, y: 5 });
  });

  // One along and one up is over a token wider than a square, and in the corner of the map it is the token's own place.
  it('is clear of its original, for a wide one and at the edge of the map too', () => {
    expect(copyOf({ position: { x: 3, y: 4 }, size })).toEqual({ x: 5, y: 4 });
    expect(copyOf({ position: { x: 18, y: 8 }, size })).toEqual({ x: 18, y: 6 });
    expect(copyOf({ position: { x: 19, y: 9 }, size: one })).toEqual({ x: 19, y: 8 });
  });

  it('is a whole square on a map of squares, also beside a token that stands between them', () => {
    expect(copyOf({ position: { x: 3.4, y: 4.6 }, size: one })).toEqual({ x: 4, y: 6 });
    expect(copyOf({ position: { x: 18.3, y: 7.8 }, size })).toEqual({ x: 16, y: 8 });
  });

  it.each(['square', 'none', 'hex-rows', 'hex-columns'] as const)('is clear of every token there, one copy after another (%s)', (gridType) => {
    const on = { ...map, height: 20, gridType };
    const cells = mapCells(on);
    for (const side of [1, 2, 3]) {
      const of = { width: side, height: side };
      const original = tok({ position: gridType === 'square' ? { x: 9, y: 9 } : { x: 9.5, y: 9.407 }, size: of });
      const there: Token[] = [original];
      for (let i = 1; i <= 8; i += 1) {
        onMap(there);
        const position = copyPosition(original, on) as Position;
        expect(there.filter((other) => footprintsOverlap(cells, { position, size: of }, other))).toEqual([]);
        // Beside it, and not off at the map's far side.
        expect(Math.hypot(position.x - original.position.x, position.y - original.position.y)).toBeLessThanOrEqual(side * 2);
        there.push(tok({ position, size: of }, { id: `copy-${i}` }));
      }
    }
  });

  it('goes by the tokens of its own layer on its own map', () => {
    const goblin = tok({ position: { x: 3, y: 4 }, size: one });
    const beside = tok({ position: { x: 4, y: 5 }, size: one }, { id: 'wolf' });
    onMap([goblin, beside]);
    expect(copyPosition(goblin, map)).toEqual({ x: 4, y: 4 });
    onMap([goblin, { ...beside, layer: TokenLayer.SPIRIT }]);
    expect(copyPosition(goblin, map)).toEqual({ x: 4, y: 5 });
    onMap([goblin, beside], 'map-2');
    expect(copyPosition(goblin, map)).toEqual({ x: 4, y: 5 });
  });

  it('passes over a token there with no place, and stands beside its original where the map is full', () => {
    const lone = tok({ position: { x: 0, y: 0 }, size: one });
    onMap([lone, tok({ position: null, size: one }, { id: 'lost' })]);
    expect(copyPosition(lone, { ...map, width: 1, height: 1 })).toEqual({ x: 0, y: 0 });
    expect(copyPosition(lone, { ...map, width: 1, height: 1, gridType: 'none' })).toEqual({ x: 0, y: 0 });
    expect(copyPosition(lone, { ...map, width: 1, height: 1, gridType: 'hex-rows' })).toEqual({ x: 0, y: 0 });
  });

  // One across and one up would put the copy of a large token over it.
  it('is to the right, edge to edge, on a map with no grid, and to the left where there is no room', () => {
    const open = { ...map, gridType: 'none' } as const;
    expect(copyOf({ position: { x: 3.337, y: 4.5 }, size }, open)).toEqual({ x: 5.337, y: 4.5 });
    expect(copyOf({ position: { x: 16, y: 4.5 }, size }, open)).toEqual({ x: 18, y: 4.5 });
    expect(copyOf({ position: { x: 16.001, y: 4.5 }, size }, open)).toEqual({ x: 14.001, y: 4.5 });
  });

  it('stays whole on a map with no grid that has room on neither side', () => {
    expect(copyOf({ position: { x: 1, y: 0 }, size }, { ...map, width: 3, height: 3, gridType: 'none' })).toEqual({ x: 1, y: 0 });
  });

  it('is on hexes to the right of its own on a map of hexes', () => {
    expect(copyOf({ position: { x: 3, y: 8.923 }, size: one }, { ...map, gridType: 'hex-rows' })).toEqual({ x: 4, y: 8.923 });
    expect(copyOf({ position: { x: 2.5, y: 7.845 }, size }, { ...map, gridType: 'hex-rows' })).toEqual({ x: 4.5, y: 7.845 });
  });

  it('is none for a token with no place', () => {
    for (const position of [{ x: null, y: 1 }, { x: '3', y: '1' }, null]) {
      expect(copyOf({ position, size })).toBeNull();
      expect(copyOf({ position, size }, { ...map, gridType: 'none' })).toBeNull();
      expect(copyOf({ position, size }, { ...map, gridType: 'hex-rows' })).toBeNull();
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

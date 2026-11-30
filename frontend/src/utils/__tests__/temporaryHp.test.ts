/**
 * Who is offered Temporary HP..., and on what: the server's rules, so the
 * menus offer nothing the server refuses.
 *
 * A character's hit points are on its sheet, and its owner while a player
 * and the GM change them (character.hp.temporary). A creature's are its
 * token's, the GM's alone (the token update route), by the system its stat
 * block is read as. Only in 5E and Fantasy d20, whose sheets keep temporary
 * hit points, and on a package character whose hit points have them, and
 * only where there are hit points to add them to.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { CampaignRole, GameSystem, TokenLayer, TokenType, type Token } from '@/types';
import { characterTemporaryHp, creatureTemporaryHpShown, tokenTemporaryHp } from '../temporaryHp';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const hp = (temp: number) => ({ current: 10, max: 20, temp });
const character = { id: 'char-1', userId: 'alice', gameSystem: GameSystem.FIFTH_EDITION };

function token(extra: Partial<Token> = {}): Token {
  return {
    id: 'tok-1', name: 'Wolf', imageUrl: '', characterId: null, position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
    layer: TokenLayer.TOKEN, visible: true, type: TokenType.NPC, conditions: [], rotation: 0, controlledBy: null,
    metadata: {}, disposition: null, hp: hp(3), showHpBar: false, initiative: null, ...extra,
  };
}

describe('a character', () => {
  it('is offered to its owner while a player, and to the GM, with what it has', () => {
    expect(characterTemporaryHp(character, hp(4), { userId: 'alice', role: CampaignRole.PLAYER }))
      .toEqual({ kind: 'character', characterId: 'char-1', current: 4, system: GameSystem.FIFTH_EDITION });
    expect(characterTemporaryHp(character, hp(4), { userId: 'dm', role: CampaignRole.GM })).not.toBeNull();
  });

  it('is not offered to another player, or to a spectator, even its owner', () => {
    expect(characterTemporaryHp(character, hp(4), { userId: 'bob', role: CampaignRole.PLAYER })).toBeNull();
    expect(characterTemporaryHp(character, hp(4), { userId: 'alice', role: CampaignRole.SPECTATOR })).toBeNull();
  });

  it('is offered in Fantasy d20, and not in Horror d100 or with no system', () => {
    const viewer = { userId: 'alice', role: CampaignRole.PLAYER };
    expect(characterTemporaryHp({ ...character, gameSystem: GameSystem.FANTASY_D20 }, hp(0), viewer)).not.toBeNull();
    expect(characterTemporaryHp({ ...character, gameSystem: GameSystem.HORROR_D100 }, hp(0), viewer)).toBeNull();
    expect(characterTemporaryHp({ ...character, gameSystem: null }, hp(0), viewer)).toBeNull();
  });

  it('is not offered without hit points on its sheet', () => {
    expect(characterTemporaryHp(character, null, { userId: 'alice', role: CampaignRole.PLAYER })).toBeNull();
  });
});

describe('a token', () => {
  const campaign = {
    gameSystem: GameSystem.FIFTH_EDITION,
    characters: [{ id: 'char-1', userId: 'alice', gameSystem: GameSystem.FIFTH_EDITION }],
  };

  it("bound to a character grants the character's, by the character's rule", () => {
    const pc = token({ characterId: 'char-1', type: TokenType.PLAYER, controlledBy: 'alice', hp: null });
    expect(tokenTemporaryHp(pc, campaign, { 'char-1': hp(5) }, { userId: 'alice', role: CampaignRole.PLAYER }))
      .toEqual({ kind: 'character', characterId: 'char-1', current: 5, system: GameSystem.FIFTH_EDITION });
    expect(tokenTemporaryHp(pc, campaign, { 'char-1': hp(5) }, { userId: 'bob', role: CampaignRole.PLAYER })).toBeNull();
    // A character that has left the campaign offers nothing.
    expect(tokenTemporaryHp({ ...pc, characterId: 'char-gone' }, campaign, {}, { userId: 'dm', role: CampaignRole.GM })).toBeNull();
  });

  it("of a creature grants the token's, to the GM alone, even when a player controls it", () => {
    const wolf = token({ controlledBy: 'alice' });
    expect(tokenTemporaryHp(wolf, campaign, {}, { userId: 'dm', role: CampaignRole.GM }))
      .toEqual({ kind: 'token', tokenId: 'tok-1', hp: hp(3), system: GameSystem.FIFTH_EDITION });
    expect(tokenTemporaryHp(wolf, campaign, {}, { userId: 'alice', role: CampaignRole.PLAYER })).toBeNull();
  });

  it('of a creature with no hit points, or in Horror d100, offers nothing', () => {
    const gm = { userId: 'dm', role: CampaignRole.GM };
    expect(tokenTemporaryHp(token({ hp: null }), campaign, {}, gm)).toBeNull();
    expect(tokenTemporaryHp(token(), { ...campaign, gameSystem: GameSystem.HORROR_D100 }, {}, gm)).toBeNull();
  });
});

// An installed package's character, and a creature's token in its campaign,
// have temporary hit points where the package gives its hit points'
// resource a temporary part, once the page holds the package's definition.
describe('on an installed package', () => {
  afterEach(() => clearInstalledSystems());

  const gm = { userId: 'dm', role: CampaignRole.GM };
  const pc = { ...character, gameSystem: EXAMPLE_ID };

  function hold(temporary: boolean) {
    const definition = examplePackage();
    definition.sheet.sections[3] = { id: 'stamina', type: 'resource', title: 'Stamina', max: 12, temporary };
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
  }

  it('is offered on a character whose hit points have temporary points, by the package', () => {
    hold(true);
    expect(characterTemporaryHp(pc, hp(4), { userId: 'alice', role: CampaignRole.PLAYER }))
      .toEqual({ kind: 'character', characterId: 'char-1', current: 4, system: EXAMPLE_ID });
    expect(characterTemporaryHp(pc, hp(4), { userId: 'bob', role: CampaignRole.PLAYER })).toBeNull();
    const bound = token({ characterId: 'char-1', type: TokenType.PLAYER, hp: null });
    expect(tokenTemporaryHp(bound, { gameSystem: EXAMPLE_ID, characters: [pc] }, { 'char-1': hp(5) }, gm))
      .toEqual({ kind: 'character', characterId: 'char-1', current: 5, system: EXAMPLE_ID });
  });

  it('is not offered on a character whose hit points have none, nor while the definition is not held', () => {
    hold(false);
    expect(characterTemporaryHp(pc, hp(4), gm)).toBeNull();
    clearInstalledSystems();
    holdListedSystems([exampleRow()]);
    expect(characterTemporaryHp(pc, hp(4), gm)).toBeNull();
  });

  it("is offered on a creature's token where the package's hit points have temporary points, as Edit Token's box is", () => {
    hold(true);
    expect(tokenTemporaryHp(token(), { gameSystem: EXAMPLE_ID, characters: [] }, {}, gm))
      .toEqual({ kind: 'token', tokenId: 'tok-1', hp: hp(3), system: EXAMPLE_ID });
    expect(tokenTemporaryHp(token(), { gameSystem: EXAMPLE_ID, characters: [] }, {}, { userId: 'alice', role: CampaignRole.PLAYER })).toBeNull();
    expect(tokenTemporaryHp(token(), { gameSystem: null, characters: [] }, {}, gm)).toBeNull();
  });

  it("is not offered on a creature's token where they have none, nor while the definition is not held", () => {
    hold(false);
    expect(tokenTemporaryHp(token(), { gameSystem: EXAMPLE_ID, characters: [] }, {}, gm)).toBeNull();
    expect(creatureTemporaryHpShown(EXAMPLE_ID, null, hp(0))).toBe(false);
    clearInstalledSystems();
    holdListedSystems([exampleRow()]);
    expect(tokenTemporaryHp(token(), { gameSystem: EXAMPLE_ID, characters: [] }, {}, gm)).toBeNull();
  });
});

// A creature's temporary hit points follow the system its stat block is
// read as, as its rolls do (creatureTemporaryHp), and the campaign's system
// only where the stat block names none.
describe("a creature's temporary hit points, by its stat block", () => {
  afterEach(() => clearInstalledSystems());
  const gm = { userId: 'dm', role: CampaignRole.GM };
  const labelled = (gameSystem: string) => ({ ac: 12, speed: '30 ft.', abilities: { str: 10, dex: 12, con: 10, int: 10, wis: 10, cha: 10 }, gameSystem });

  it('are offered on a 5E creature in a Horror d100 campaign, by 5E\'s rule', () => {
    const wolf = token({ statBlock: labelled(GameSystem.FIFTH_EDITION) });
    expect(tokenTemporaryHp(wolf, { gameSystem: GameSystem.HORROR_D100, characters: [] }, {}, gm))
      .toEqual({ kind: 'token', tokenId: 'tok-1', hp: hp(3), system: GameSystem.FIFTH_EDITION });
    expect(creatureTemporaryHpShown(GameSystem.HORROR_D100, wolf.statBlock, hp(0))).toBe(true);
  });

  it('are not offered on a Horror d100 creature in a 5E campaign, and its box shows only while it holds some', () => {
    const lurker = token({ statBlock: labelled(GameSystem.HORROR_D100) });
    expect(tokenTemporaryHp(lurker, { gameSystem: GameSystem.FIFTH_EDITION, characters: [] }, {}, gm)).toBeNull();
    expect(creatureTemporaryHpShown(GameSystem.FIFTH_EDITION, lurker.statBlock, hp(0))).toBe(false);
    expect(creatureTemporaryHpShown(GameSystem.FIFTH_EDITION, lurker.statBlock, hp(2))).toBe(true);
  });

  it("are not offered on a package's creature, even where the package's character hit points have them", () => {
    const definition = examplePackage();
    definition.sheet.sections[3] = { id: 'stamina', type: 'resource', title: 'Stamina', max: 12, temporary: true };
    holdListedSystems([exampleRow()]);
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
    const eel = token({ statBlock: { ...labelled(EXAMPLE_ID), values: { grit: 60 } } });
    expect(tokenTemporaryHp(eel, { gameSystem: EXAMPLE_ID, characters: [] }, {}, gm)).toBeNull();
    expect(creatureTemporaryHpShown(EXAMPLE_ID, eel.statBlock, hp(0))).toBe(false);
  });
});

// Edit Token's Temp HP box on a creature whose stat block names no system:
// hidden only where the campaign's system has hit points without temporary
// ones, unless the token holds some.
describe("Edit Token's Temp HP box on a creature", () => {
  afterEach(() => clearInstalledSystems());

  it('is shown in 5E, Fantasy d20 and with no system, and not in Horror d100', () => {
    expect(creatureTemporaryHpShown(GameSystem.FIFTH_EDITION, null, hp(0))).toBe(true);
    expect(creatureTemporaryHpShown(GameSystem.FANTASY_D20, null, hp(0))).toBe(true);
    expect(creatureTemporaryHpShown(null, null, hp(0))).toBe(true);
    expect(creatureTemporaryHpShown('SOMETHING_ELSE', null, hp(0))).toBe(true);
    expect(creatureTemporaryHpShown(GameSystem.HORROR_D100, null, hp(0))).toBe(false);
  });

  it('is shown in Horror d100 while the token holds temporary hit points, so they can come off', () => {
    expect(creatureTemporaryHpShown(GameSystem.HORROR_D100, null, hp(2))).toBe(true);
  });

  it("follows an installed package's hit points once its definition is held", () => {
    const hold = (temporary: boolean) => {
      const definition = examplePackage();
      definition.sheet.sections[3] = { id: 'stamina', type: 'resource', title: 'Stamina', max: 12, temporary };
      holdListedSystems([exampleRow()]);
      holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
    };
    holdListedSystems([exampleRow()]);
    expect(creatureTemporaryHpShown(EXAMPLE_ID, null, hp(0))).toBe(true);
    hold(true);
    expect(creatureTemporaryHpShown(EXAMPLE_ID, null, hp(0))).toBe(true);
    clearInstalledSystems();
    hold(false);
    expect(creatureTemporaryHpShown(EXAMPLE_ID, null, hp(0))).toBe(false);
  });
});

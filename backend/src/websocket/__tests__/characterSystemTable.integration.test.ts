/**
 * What the table's character events do in each game system, and with none:
 * damage, healing past the maximum, damage past 0, temporary hit points and
 * a hit die spent, each either changing the sheet or refused in exact words.
 *
 * Every sheet here holds both hit point blocks and a hit dice pool, whatever
 * its system, so each row also shows which block that system's events read
 * and that the other is left as it was.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Socket as Client } from 'socket.io-client';
import { prisma } from '../../config/database';
import { createWsTestServer, expectNoEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import type { GameSystem } from '../../game-systems';
import { readJsonObject, toJson } from '../../utils/prisma-json';

jest.setTimeout(30_000);

const runId = randomUUID().slice(0, 8);

const HP = { current: 20, maximum: 30, temporary: 8 };
const HIT_POINTS = { current: 9, maximum: 12, temporary: 4 };
const HIT_DICE = [{ class: 'fighter', die: 'd10', maximum: 3, remaining: 3 }];
/** The sheet every character starts each row with. */
const FULL = { hp: HP, hitPoints: HIT_POINTS, hitDice: HIT_DICE };
/** A sheet with no hit points and no hit dice. */
const BARE = { characterName: 'Bare' };

const NOT_SUPPORTED = 'HP tracking not supported for this game system';
const NO_TRACKING = 'Character does not have HP tracking';
const NO_TEMPORARY_HERE = 'Horror d100 sheets keep no temporary hit points';
const TEMPORARY_NOT_TRACKED = 'Temporary hit points are not tracked for this game system';
const HIT_DICE_NOT_TRACKED = 'Hit dice are not tracked for this game system';
const NO_POOL = 'No hit dice pool at that position';

type Sent = { current: number; max: number; temp: number };
/**
 * What an event answers: the hit points sent (none for a hit die, which
 * sends the sheet) and the sheet stored, or the refusal.
 */
type Outcome = { sent: Sent | null; stored: Record<string, unknown> } | { refused: string };

type Action = 'damage' | 'healing past the maximum' | 'damage past 0' | 'temporary hit points' | 'a hit die';
const ACTIONS: Action[] = ['damage', 'healing past the maximum', 'damage past 0', 'temporary hit points', 'a hit die'];

type SystemName = 'FIFTH_EDITION' | 'FANTASY_D20' | 'HORROR_D100' | 'none';
const SYSTEMS: Record<SystemName, GameSystem | null> = {
  FIFTH_EDITION: 'FIFTH_EDITION', FANTASY_D20: 'FANTASY_D20', HORROR_D100: 'HORROR_D100', none: null,
};

const onHp = (current: number, temporary: number): Outcome => ({
  sent: { current, max: 30, temp: temporary },
  stored: { ...FULL, hp: { current, maximum: 30, temporary } },
});
const onHitPoints = (current: number): Outcome => ({
  sent: { current, max: 12, temp: 0 },
  stored: { ...FULL, hitPoints: { current, maximum: 12, temporary: 4 } },
});
const spent: Outcome = { sent: null, stored: { ...FULL, hitDice: [{ ...HIT_DICE[0], remaining: 2 }] } };

/** On the full sheet. */
const FULL_SHEET: Record<SystemName, Record<Action, Outcome>> = {
  FIFTH_EDITION: {
    damage: onHp(20, 3),
    'healing past the maximum': onHp(30, 8),
    'damage past 0': onHp(0, 0),
    'temporary hit points': onHp(20, 7),
    'a hit die': spent,
  },
  FANTASY_D20: {
    damage: onHp(20, 3),
    'healing past the maximum': onHp(30, 8),
    'damage past 0': onHp(0, 0),
    'temporary hit points': onHp(20, 7),
    'a hit die': { refused: HIT_DICE_NOT_TRACKED },
  },
  HORROR_D100: {
    damage: onHitPoints(4),
    'healing past the maximum': onHitPoints(12),
    'damage past 0': onHitPoints(-91),
    'temporary hit points': { refused: NO_TEMPORARY_HERE },
    'a hit die': { refused: HIT_DICE_NOT_TRACKED },
  },
  none: {
    damage: { refused: NOT_SUPPORTED },
    'healing past the maximum': { refused: NOT_SUPPORTED },
    'damage past 0': { refused: NOT_SUPPORTED },
    'temporary hit points': { refused: TEMPORARY_NOT_TRACKED },
    'a hit die': { refused: HIT_DICE_NOT_TRACKED },
  },
};

/** On the sheet with no hit points and no hit dice: every row a refusal. */
const BARE_SHEET: Record<SystemName, Record<Action, string>> = {
  FIFTH_EDITION: {
    damage: NO_TRACKING, 'healing past the maximum': NO_TRACKING, 'damage past 0': NO_TRACKING,
    'temporary hit points': NO_TRACKING, 'a hit die': NO_POOL,
  },
  FANTASY_D20: {
    damage: NO_TRACKING, 'healing past the maximum': NO_TRACKING, 'damage past 0': NO_TRACKING,
    'temporary hit points': NO_TRACKING, 'a hit die': HIT_DICE_NOT_TRACKED,
  },
  HORROR_D100: {
    damage: NO_TRACKING, 'healing past the maximum': NO_TRACKING, 'damage past 0': NO_TRACKING,
    'temporary hit points': NO_TEMPORARY_HERE, 'a hit die': HIT_DICE_NOT_TRACKED,
  },
  none: FULL_SHEET_REFUSALS(),
};

/** With no system a bare sheet is refused as a full one is. */
function FULL_SHEET_REFUSALS(): Record<Action, string> {
  return {
    damage: NOT_SUPPORTED, 'healing past the maximum': NOT_SUPPORTED, 'damage past 0': NOT_SUPPORTED,
    'temporary hit points': TEMPORARY_NOT_TRACKED, 'a hit die': HIT_DICE_NOT_TRACKED,
  };
}

let server: WsTestServer;
let gmId: string;
let campaignId: string;
let gm: Client;
const characterIds = new Map<SystemName, string>();

beforeAll(async () => {
  gmId = (await prisma.user.create({
    data: { email: `systemtable-${runId}@test.cozyvtt.local`, passwordHash: 'not-used-by-socket-auth', displayName: 'Table GM' },
  })).id;
  campaignId = (await prisma.campaign.create({ data: { name: `System table ${runId}`, ownerId: gmId, vibeSettings: {} } })).id;
  for (const name of Object.keys(SYSTEMS) as SystemName[]) {
    const made = await prisma.character.create({
      data: { userId: gmId, campaignId, name: `Table ${name}`, gameSystem: SYSTEMS[name], data: toJson(FULL) },
    });
    characterIds.set(name, made.id);
  }
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [...characterIds.values()] } });
  server = await createWsTestServer();
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
});

afterAll(async () => {
  gm?.disconnect();
  await server?.close();
  await prisma.character.deleteMany({ where: { userId: gmId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: gmId } });
  await prisma.$disconnect();
});

const idOf = (system: SystemName): string => {
  const id = characterIds.get(system);
  if (!id) throw new Error(`no character for ${system}`);
  return id;
};

/** The refusal or the answer, whichever the server sends first. */
function refusalOrAnswer(answered: string): Promise<{ refused: string } | { hp: Sent | null }> {
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      gm.off('error', onError);
      gm.off(answered, onAnswer);
    };
    const onError = ({ message }: { message: string }) => {
      done();
      resolve({ refused: message });
    };
    const onAnswer = ({ hp }: { hp?: Sent }) => {
      done();
      resolve({ hp: hp ?? null });
    };
    const timer = setTimeout(() => {
      done();
      reject(new Error(`neither an error nor ${answered} arrived`));
    }, 3000);
    gm.on('error', onError);
    gm.on(answered, onAnswer);
  });
}

/** Send the event of `action` for a character and answer what came of it. */
async function act(system: SystemName, action: Action, sheet: Record<string, unknown>): Promise<Outcome> {
  const characterId = idOf(system);
  await prisma.character.update({ where: { id: characterId }, data: { data: toJson(sheet) } });

  const answered = action === 'a hit die' ? 'character.updated' : 'character.hp.updated';
  const outcome = refusalOrAnswer(answered);

  if (action === 'temporary hit points') gm.emit('character.hp.temporary', { characterId, temporary: 7 });
  else if (action === 'a hit die') gm.emit('character.hitdice.spend', { characterId, index: 0 });
  else gm.emit('character.hp.update', { characterId, delta: action === 'damage' ? -5 : action === 'damage past 0' ? -100 : 100 });

  const result = await outcome;
  const stored = readJsonObject((await prisma.character.findUniqueOrThrow({ where: { id: characterId } })).data) ?? {};
  if ('refused' in result) {
    // A refusal stores nothing and tells nobody.
    expect(stored).toEqual(sheet);
    await expectNoEvent(gm, answered, 150);
    return result;
  }
  return { sent: result.hp, stored };
}

describe.each(Object.keys(SYSTEMS) as SystemName[])('a character of %s', (system) => {
  it.each(ACTIONS)('given %s', async (action) => {
    expect(await act(system, action, FULL)).toEqual(FULL_SHEET[system][action]);
  });

  it.each(ACTIONS)('with no hit points or hit dice on its sheet, given %s', async (action) => {
    expect(await act(system, action, BARE)).toEqual({ refused: BARE_SHEET[system][action] });
  });
});

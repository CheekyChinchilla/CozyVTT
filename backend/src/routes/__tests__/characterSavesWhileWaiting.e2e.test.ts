/**
 * A change of a character waits for its row, and is judged by the role its
 * sender has and the campaign the character is in once it has the row: a GM
 * who handed the seat over meanwhile still changed a player's sheet, and one
 * whose player took the character out of the campaign still wrote in it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { gmOnlySheet, withGmOnlyParts } from '../../__tests__/helpers/gmOnlyPackage';
import { installPackage, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { getCharacterTemplate } from '../../utils/character-templates';
import { withMapsLocked, writersWaitingFor } from '../../utils/mapTokens';
import { holdOwnerCreates } from '../../utils/ownerLimit';
import { toJson } from '../../utils/prisma-json';
import { prisma as appPrisma } from '../../config/database';
import * as initiative from '../../websocket/handlers/initiative';
import * as tables from '../../websocket/utils';

jest.setTimeout(30_000);

const app = createTestApp();
const PACKAGE = 'waiting-saves-e2e';
type Agent = ReturnType<typeof request.agent>;
type Member = { id: string; agent: Agent };
let gm: Member;
let owner: Member;
/** A player at the same table, who may read the character and not change it. */
let other: Member;
let campaignId: string;

const RETIRED = { rank: { label: 'Rank', value: 'mate', version: '1.0.0', retiredAt: '2026-11-28T10:00:00.000Z' } };

beforeAll(async () => {
  await installPackage(PACKAGE, { change: withGmOnlyParts });
  const signedIn = async (displayName: string): Promise<Member> => {
    const user = await createTestUser({ displayName });
    const agent = request.agent(app);
    expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
    return { id: user.id, agent };
  };
  [gm, owner, other] = [await signedIn('GM'), await signedIn('Owner'), await signedIn('Other')];
  campaignId = (await createTestCampaign(gm.id, { name: 'Waiting saves' })).id;
});

beforeEach(async () => {
  await Promise.all([seat(gm, 'GM'), seat(owner, 'PLAYER'), seat(other, 'PLAYER')]);
});

afterEach(async () => {
  await prisma.character.deleteMany({ where: { userId: { in: [gm.id, owner.id] } } });
});

afterAll(async () => {
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gm.id, owner.id, other.id]);
  await uninstallPackage(PACKAGE);
  await prisma.$disconnect();
});

type Role = 'GM' | 'PLAYER' | 'SPECTATOR';
const seat = ({ id: userId }: Member, role: Role | null): Promise<unknown> => (role === null
  ? prisma.campaignMembership.delete({ where: { userId_campaignId: { userId, campaignId } } })
  : prisma.campaignMembership.upsert({ where: { userId_campaignId: { userId, campaignId } }, update: { role }, create: { userId, campaignId, role, characterIds: [] } }));

const HORROR = 'HORROR_D100' as const;
const horrorSheet = (notes: string) => ({ ...getCharacterTemplate(HORROR, 'blank')?.data, notes });

async function characterOf(member: Member, gameSystem: string = HORROR, data: object = horrorSheet('Owes the harbour master.')) {
  return prisma.character.create({ data: { userId: member.id, name: 'Maren', campaignId, gameSystem, data: toJson(data) } });
}
type Row = Awaited<ReturnType<typeof characterOf>>;
const stored = async ({ id }: Row) => {
  const { updatedAt: _updatedAt, ...row } = await prisma.character.findUniqueOrThrow({ where: { id } });
  return row;
};

/** Hold a character's row, send a request, and make a change once the request waits for the row. */
async function answerWhen(character: Row, asked: () => request.Test, meanwhile: () => Promise<unknown>) {
  const { status, body } = await askedWhileHeld(prisma, {
    lock: (tx) => tx.$queryRaw`SELECT id FROM "Character" WHERE id = ${character.id} FOR UPDATE`, ask: () => asked().timeout(12_000), meanwhile,
  });
  return { status, body: body as { message?: string; character?: { data?: Record<string, unknown> } } };
}

type Change = (agent: Agent, character: Row) => request.Test;
const save = (body: (character: Row) => object): Change => (agent, character) => agent.put(`/api/characters/${character.id}`).send(body(character));
const discard: Change = (agent, { id }) => agent.delete(`/api/characters/${id}/retired/rank`);
const packageCharacter = () => characterOf(owner, PACKAGE, { ...gmOnlySheet(), retired: RETIRED });

const CHANGES: [what: string, change: Change, made: () => Promise<Row>][] = [
  ['naming it', save(() => ({ name: 'Renamed' })), () => characterOf(owner)],
  ['a sheet', save(() => ({ data: horrorSheet('Written while waiting.') })), () => characterOf(owner)],
  ['a sheet of the version loaded', save(({ updatedAt }) => ({ data: horrorSheet('Written while waiting.'), updatedAt: updatedAt.toISOString() })), () => characterOf(owner)],
  ['discarding a value no longer on the sheet', discard, packageCharacter],
  ['taking it out of the campaign', (agent, { id }) => agent.post(`/api/characters/${id}/assign`).send({ campaignId: null }), () => characterOf(owner)],
];

describe('a GM’s change of a player’s character', () => {
  it.each(CHANGES)('%s ends as another player’s once its sender is no longer the GM', async (...[, change, made]) => {
    const character = await made();
    const before = await stored(character);
    const answer = await answerWhen(character, () => change(gm.agent, character), () => seat(gm, 'PLAYER'));
    const { status, body } = await change(other.agent, character);
    expect(answer).toEqual({ status, body });
    expect(answer.status).toBeGreaterThanOrEqual(400);
    expect(await stored(character)).toEqual(before);
  });

  it.each(CHANGES)('%s ends as a stranger’s once its sender has been taken out', async (...[, change, made]) => {
    const character = await made();
    const before = await stored(character);
    const answer = await answerWhen(character, () => change(gm.agent, character), () => seat(gm, null));
    expect(answer).toEqual({ status: 404, body: { error: 'Not Found', message: 'Character not found' } });
    expect(await stored(character)).toEqual(before);
  });

  it.each(CHANGES)('%s ends as a stranger’s once the character is out of the campaign', async (...[, change, made]) => {
    const character = await made();
    const { status, body } = await askedWhileHeld(prisma, {
      lock: (tx) => tx.character.update({ where: { id: character.id }, data: { campaignId: null } }),
      ask: () => change(gm.agent, character).timeout(12_000), meanwhile: async () => undefined,
    });
    expect({ status, body: body as unknown }).toEqual({ status: 404, body: { error: 'Not Found', message: 'Character not found' } });
    expect(await stored(character)).toEqual({ ...await stored(character), name: 'Maren', data: character.data, campaignId: null });
  });

  it.each(CHANGES)('%s is made where nothing changed while it waited', async (...[, change, made]) => {
    const character = await made();
    const answer = await answerWhen(character, () => change(gm.agent, character), async () => undefined);
    expect(answer.status).toBe(200);
  });
});

describe('an owner’s change of their own character', () => {
  it('leaves the GM’s Notes alone once they are no longer the GM, and is not sent them', async () => {
    const character = await characterOf(gm);
    const answer = await answerWhen(character, () => save(() => ({ data: horrorSheet('Written while waiting.') }))(gm.agent, character), () => seat(gm, 'PLAYER'));
    expect(answer.status).toBe(200);
    expect(answer.body.character?.data).not.toHaveProperty('notes');
    expect((await stored(character)).data).toMatchObject({ notes: 'Owes the harbour master.' });
  });

  it('is refused once they are a spectator', async () => {
    const character = await characterOf(owner);
    const answer = await answerWhen(character, () => save(() => ({ name: 'Renamed' }))(owner.agent, character), () => seat(owner, 'SPECTATOR'));
    expect({ status: answer.status, message: answer.body.message }).toEqual({ status: 403, message: 'Spectators cannot edit a character in this campaign' });
    expect((await stored(character)).name).toBe('Maren');
  });

  it('does not put the character in a campaign they have been taken out of', async () => {
    const character = await characterOf(owner);
    await prisma.character.update({ where: { id: character.id }, data: { campaignId: null } });
    await prisma.campaign.update({ where: { id: campaignId }, data: { gameSystem: HORROR } });
    const answer = await answerWhen(character, () => owner.agent.post(`/api/characters/${character.id}/assign`).send({ campaignId }), () => seat(owner, null));
    expect(answer).toEqual({ status: 404, body: { error: 'Not Found', message: 'Campaign not found' } });
    expect((await stored(character)).campaignId).toBeNull();
  });

  it('is judged as sent where they may do more by then', async () => {
    const character = await characterOf(owner);
    const answer = await answerWhen(character, () => save(() => ({ data: horrorSheet('Written while waiting.') }))(owner.agent, character), () => seat(owner, 'GM'));
    expect(answer.status).toBe(200);
    expect((await stored(character)).data).toMatchObject({ notes: 'Owes the harbour master.' });
  });
});

it('gives up on a character that is elsewhere each time it is asked, and says it changed', async () => {
  const character = await characterOf(owner);
  const real = appPrisma.$transaction.bind(appPrisma) as (...args: unknown[]) => Promise<unknown>;
  let tries = 0;
  const spy = jest.spyOn(appPrisma, '$transaction').mockImplementation((async (...args: unknown[]) => {
    tries += 1;
    if (tries < 12) await prisma.character.update({ where: { id: character.id }, data: { campaignId: tries % 2 === 1 ? null : campaignId } });
    return real(...args);
  }) as never);
  try {
    const { status, body } = await owner.agent.put(`/api/characters/${character.id}`).send({ name: 'Renamed' });
    expect({ status, code: (body as { code?: string }).code }).toEqual({ status: 409, code: 'CHARACTER_CHANGED' });
  } finally {
    spy.mockRestore();
  }
  expect(tries).toBe(5);
  expect((await stored(character)).name).toBe('Maren');
});

describe('a new picture, which the tokens of the character are to show', () => {
  const [OLD, NEW] = [`/api/assets/tokens/${randomUUID()}`, `/api/assets/tokens/${randomUUID()}`];

  it.each<[string, () => Promise<unknown>, string]>([
    ['is left off the map by a GM who has handed the seat over', () => seat(gm, 'PLAYER'), OLD],
    ['is put on the map by one who is the GM still', async () => undefined, NEW],
  ])('%s by the time the map is theirs to change', async (_what, meanwhile, shown) => {
    const character = await characterOf(owner);
    const token = { id: randomUUID(), name: 'Maren', characterId: character.id, imageUrl: OLD, position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true };
    const { id: mapId } = await prisma.map.create({ data: { campaignId, name: 'Quay', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: toJson([token]), annotations: [] } });
    let letGo!: () => void;
    const free = new Promise<void>((resolve) => { letGo = resolve; });
    let holding!: Promise<void>;
    await new Promise<void>((resolve) => { holding = withMapsLocked([mapId], () => { resolve(); return free; }); });
    try {
      const saving = gm.agent.put(`/api/characters/${character.id}`).send({ tokenImageUrl: NEW }).then((res) => res);
      for (let tries = 0; writersWaitingFor(mapId) === 0; tries += 1) {
        if (tries > 300) throw new Error('the save never reached the line of the map');
        await new Promise((resolve) => { setTimeout(resolve, 10); });
      }
      await meanwhile();
      letGo();
      expect((await saving).status).toBe(200);
      const { tokens } = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
      expect((tokens as { imageUrl: string }[])[0].imageUrl).toBe(shown);
    } finally {
      letGo();
      await holding;
      await prisma.map.delete({ where: { id: mapId } });
    }
  });
});

it('a new picture’s sheet is sent to no table its owner left while the initiative order was sent', async () => {
  const character = await characterOf(owner);
  await prisma.character.update({ where: { id: character.id }, data: { tokenImageUrl: '/api/assets/tokens/none' } });
  const token = { id: randomUUID(), name: 'Maren', characterId: character.id, controlledBy: owner.id, imageUrl: '/api/assets/tokens/none', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true };
  const { id: mapId } = await prisma.map.create({ data: { campaignId, name: 'Quay', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: toJson([token]), annotations: [] } });
  const told = jest.spyOn(tables, 'emitCharacterUpdated').mockResolvedValue(undefined);
  const sent = jest.spyOn(initiative, 'resendInitiative').mockImplementation(async () => { await seat(owner, null); });
  try {
    expect((await owner.agent.put(`/api/characters/${character.id}`).send({ tokenImageUrl: null })).status).toBe(200);
    expect(sent.mock.calls).toEqual([[campaignId]]);
    expect(told).not.toHaveBeenCalled();
  } finally {
    jest.restoreAllMocks();
    await prisma.map.delete({ where: { id: mapId } });
  }
});

describe('a change of a character that is saved as the database stops answering', () => {
  afterEach(() => { jest.restoreAllMocks(); });

  const taking = save(() => ({ tokenImageUrl: null, name: 'Renamed' }));
  const pictured = async () => prisma.character.update({ where: { id: (await characterOf(owner)).id }, data: { tokenImageUrl: '/api/assets/tokens/none' } });

  it.each<typeof CHANGES[number]>([...CHANGES.slice(0, 4), ['taking its picture away', taking, pictured]])('%s is answered as saved, and the table is told', async (...[, change, made]) => {
    const character = await made();
    const told = jest.spyOn(tables, 'emitCharacterUpdated').mockResolvedValue(undefined);
    let saved = false;
    const real = appPrisma.$transaction.bind(appPrisma) as (...args: unknown[]) => Promise<unknown>;
    jest.spyOn(appPrisma, '$transaction').mockImplementation((async (...args: unknown[]) => {
      const result = await real(...args);
      saved = true;
      return result;
    }) as never);
    // Every read of a character or a membership after the change is made fails.
    const reads: [object, string][] = [
      [appPrisma.character, 'findUnique'], [appPrisma.character, 'findUniqueOrThrow'], [appPrisma.campaignMembership, 'findUnique'],
    ];
    for (const [model, name] of reads) {
      const read = (Reflect.get(model, name) as (...args: unknown[]) => unknown).bind(model);
      jest.spyOn(model as Record<string, () => unknown>, name).mockImplementation(((...args: unknown[]) => {
        if (saved) return Promise.reject(new Error('Connection terminated unexpectedly'));
        return read(...args);
      }) as never);
    }

    const { status, body } = await change(owner.agent, character);
    const tellings = told.mock.calls.map(([campaign]) => campaign);
    jest.restoreAllMocks();
    const { updatedAt } = await prisma.character.findUniqueOrThrow({ where: { id: character.id } });
    expect({ status, updatedAt: (body as { character?: { updatedAt: string } }).character?.updatedAt }).toEqual({ status: 200, updatedAt: updatedAt.toISOString() });
    expect(updatedAt).not.toEqual(character.updatedAt);
    expect(tellings).toEqual([campaignId]);
  });
});

describe('a character created in a campaign', () => {
  /** Create one as the GM of the campaign, whose creates are held, and make a change once it waits for its turn. */
  const createdWhen = async (meanwhile: () => Promise<unknown>) => {
    const { status, body } = await askedWhileHeld(prisma, {
      lock: (tx) => holdOwnerCreates(tx, 'characters', gm.id),
      ask: () => gm.agent.post('/api/characters').send({ name: 'Maren', campaignId, data: horrorSheet('Owes the harbour master.') }).timeout(12_000),
      meanwhile,
    });
    return { status, body: body as { character?: { data: { notes?: string } } } };
  };
  beforeAll(() => prisma.campaign.update({ where: { id: campaignId }, data: { gameSystem: HORROR } }));
  afterAll(() => prisma.campaign.update({ where: { id: campaignId }, data: { gameSystem: null } }));
  const kept = async () => (await prisma.character.findMany({ where: { userId: gm.id } })).map(({ data }) => (data as { notes?: string }).notes ?? null);

  it('is not, once its maker has been taken out', async () => {
    expect(await createdWhen(() => seat(gm, null))).toEqual({ status: 404, body: { error: 'Not Found', message: 'Campaign not found' } });
    expect(await kept()).toEqual([]);
  });

  it('holds no GM’s Notes, once its maker is no longer the GM', async () => {
    const { status, body } = await createdWhen(() => seat(gm, 'PLAYER'));
    expect(status).toBe(201);
    expect(body.character?.data.notes).toBeUndefined();
    expect((await kept()).filter(Boolean)).toEqual([]);
  });

  it('is as it was sent, where nothing changed while it waited', async () => {
    expect((await createdWhen(async () => undefined)).status).toBe(201);
    expect(await kept()).toEqual(['Owes the harbour master.']);
  });

  it('is not, once its maker’s place there has changed each time it was about to be made, and says so', async () => {
    const real = appPrisma.$transaction.bind(appPrisma) as (...args: unknown[]) => Promise<unknown>;
    let tries = 0;
    const spy = jest.spyOn(appPrisma, '$transaction').mockImplementation((async (...args: unknown[]) => {
      tries += 1;
      // The GM as it is judged, and a player as it is about to be made.
      await seat(gm, 'PLAYER');
      return real(...args).finally(() => seat(gm, 'GM'));
    }) as never);
    try {
      const { status, body } = await gm.agent.post('/api/characters').send({ name: 'Maren', campaignId, data: horrorSheet('Owes the harbour master.') });
      expect({ status, body: body as unknown }).toEqual({
        status: 409,
        body: {
          error: 'Conflict', code: 'MEMBERSHIP_CHANGED',
          message: 'Your place in this campaign changed while the character was being created, so nothing was created. Try again.',
        },
      });
    } finally {
      spy.mockRestore();
    }
    expect(tries).toBe(5);
    expect(await kept()).toEqual([]);
  });
});

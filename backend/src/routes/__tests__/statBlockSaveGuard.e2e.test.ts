/**
 * A save of a stat block labelled with its campaign's package holds to the
 * package as the server has it loaded, as a sheet's save does. On each
 * route that takes a stat block from a request:
 *
 * - one naming the checksum of another definition (`systemChecksum`) is
 *   refused with 409 GAME_SYSTEM_CHANGED and writes nothing; one naming
 *   the loaded one is taken; one naming something no checksum can be is
 *   refused with 400;
 * - one naming none is refused the same way where it would lose a value:
 *   one the package has no place for, which its check would drop, or, over
 *   a stored stat block, a value it leaves out, the lines an update wrote
 *   after its notes, or a "Values (part N)" trait;
 * - one whose package row changed after the request was checked (an update
 *   that committed meanwhile) is refused inside its transaction, as are the
 *   copies (a duplicate, a copy to another campaign), which read their
 *   source again holding the package.
 *
 * - one naming the loaded definition is refused the same way where it was
 *   drawn from a copy an update has since written into (a page whose table
 *   had not read the map again yet), and would lose what an update wrote:
 *   the save names the fingerprint of the stat block it was drawn from
 *   (`drawnFrom`), and only one drawn from the stat block as stored now may
 *   leave out what it holds;
 * - one whose sender stops being the GM while it waits for the package is
 *   answered as a player's is, nothing written;
 * - one that waits while a backup is restored writes nothing in the
 *   restored database;
 * - a wait for the package's row that runs out, and a deadlock, answer that
 *   the game system is busy, nothing written.
 *
 * A stat block of a system CozyVTT ships is taken as before, `systemChecksum`
 * or not.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { askedWhileHeld, sessionOf, untilBlockedBy } from '../../__tests__/helpers/lockWaits';
import { installPackage, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { restored } from '../../__tests__/helpers/restored';
import { withCreature } from '../../__tests__/helpers/creaturePackage';
import { push, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { readTokens, toJson } from '../../utils/prisma-json';
import { statBlockFingerprint } from '../../utils/rules/statBlockFingerprint';
import * as statBlockInCampaign from '../../services/statBlockInCampaign';
import { changesWaiting } from '../../services/changeThatWaits';
import { RESTORING_MESSAGE } from '../../services/restoreState';
import { withMapsLocked } from '../../utils/mapTokens';
import { prisma as appPrisma } from '../../config/database';
import { GM_ROLE_NEEDED_MESSAGE } from '../../utils/refused';

jest.setTimeout(60000);

const ID = `guard-${randomBytes(5).toString('hex')}`;
/** A package whose creature's Knacks table has a column worked out for each row. */
const WORKED_ID = `${ID}-worked`;
/** A package whose creature's Knacks table works out its Value column, which the creature of every other package here stores. */
const BECAME_ID = `${ID}-became`;
const STALE = 'f'.repeat(64);
const NOTES = 'Lurks under the pier.';
const UPDATE_LINES = 'Values from version 0.9.0 that version 1.0.0 has no place for (2026-11-01):\nHabitat: Under the pier';
const app = createTestApp();

let gmId: string;
let gm: ReturnType<typeof request.agent>;
let loaded = '';
const campaigns: string[] = [];

type Block = Record<string, unknown>;

const blockOf = (gameSystem: string, more: Block = {}): Block => ({
  gameSystem,
  ac: 0,
  speed: '',
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  hpMax: 34,
  notes: NOTES,
  values: { grit: 61, knack: 42 },
  ...more,
});

/** A stat block of the package as stored, before any update wrote into it. */
const before = (): Block => blockOf(ID);

async function campaignOn(gameSystem: string | null): Promise<string> {
  const campaign = await prisma.campaign.create({ data: { name: 'Tide Flats', ownerId: gmId, gameSystem, vibeSettings: {} } });
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: campaign.id, role: 'GM', characterIds: [] } });
  campaigns.push(campaign.id);
  return campaign.id;
}

async function mapIn(campaignId: string, tokens: unknown[] = []): Promise<string> {
  const map = await prisma.map.create({
    data: {
      campaignId, name: 'Quay', imageUrl: '/api/assets/maps/placeholder', baseLayerUrl: '/api/assets/maps/placeholder',
      width: 30, height: 30, gridSize: 50, annotations: toJson([]), wallSegments: toJson([]), tokens: toJson(tokens),
    },
  });
  return map.id;
}

const tokenOf = (id: string, statBlock: Block | null) => ({
  id, name: 'Harbour eel', imageUrl: '', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, layer: 'token',
  visible: true, rotation: 0, conditions: [], metadata: {}, type: 'npc', controlledBy: null, characterId: null, statBlock,
});

/** The stat block a map keeps on its one token. */
async function tokenBlock(mapId: string): Promise<unknown> {
  const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
  return readTokens(map.tokens)[0]?.statBlock ?? null;
}

interface Written {
  status: number;
  body: { code?: string; message?: string };
  /** The stat block stored now: the one the write made or changed; undefined where a create stored none. */
  stored: () => Promise<unknown>;
}

/** A route that writes a stat block a request sends, in campaign `campaignId`; `held` is the stat block stored before, for an update. */
type Writer = (campaignId: string, body: Block, held: Block) => Promise<Written>;

/** The game system a stat block is labelled with, for its creature's row. */
const labelOf = (statBlock: unknown): string | null => {
  const label = typeof statBlock === 'object' && statBlock !== null ? (statBlock as Block).gameSystem : undefined;
  return typeof label === 'string' ? label : null;
};

const created = (status: number, body: { id?: string }, read: (id: string) => Promise<unknown>) =>
  async () => (status === 201 && body.id ? read(body.id) : undefined);

const CREATES: [string, Writer][] = [
  ['creature create', async (campaignId, body) => {
    const res = await gm.post(`/api/campaigns/${campaignId}/creatures`).send({ name: 'Harbour eel', gameSystem: labelOf(body.statBlock), ...body });
    return { status: res.status, body: res.body, stored: created(res.status, res.body, async (id) => (await prisma.creatureTemplate.findUniqueOrThrow({ where: { id } })).statBlock) };
  }],
  ['token template create', async (campaignId, body) => {
    const res = await gm.post(`/api/campaigns/${campaignId}/token-templates`).send({ name: 'Harbour eel', type: 'npc', ...body });
    return { status: res.status, body: res.body, stored: created(res.status, res.body, async (id) => (await prisma.tokenTemplate.findUniqueOrThrow({ where: { id } })).statBlock) };
  }],
  ['token template from a token', async (campaignId, body) => {
    const res = await gm.post(`/api/campaigns/${campaignId}/token-templates/from-token`).send({ name: 'Harbour eel', type: 'npc', ...body });
    return { status: res.status, body: res.body, stored: created(res.status, res.body, async (id) => (await prisma.tokenTemplate.findUniqueOrThrow({ where: { id } })).statBlock) };
  }],
  ['token create', async (campaignId, body) => {
    const mapId = await mapIn(campaignId);
    const res = await gm.post(`/api/campaigns/${campaignId}/maps/${mapId}/tokens`).send({ name: 'Harbour eel', imageUrl: '', position: { x: 2, y: 2 }, type: 'npc', ...body });
    return { status: res.status, body: res.body, stored: async () => (await tokenBlock(mapId)) ?? undefined };
  }],
];

const UPDATES: [string, Writer][] = [
  ['creature update', async (campaignId, body, held) => {
    const row = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', gameSystem: labelOf(held), source: 'custom', statBlock: toJson(held), campaignId, createdById: gmId } });
    const res = await gm.put(`/api/campaigns/${campaignId}/creatures/${row.id}`).send(body);
    return { status: res.status, body: res.body, stored: async () => (await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: row.id } })).statBlock };
  }],
  ['token template update', async (campaignId, body, held) => {
    const row = await prisma.tokenTemplate.create({ data: { name: 'Harbour eel', type: 'npc', statBlock: toJson(held), campaignId, createdById: gmId } });
    const res = await gm.put(`/api/campaigns/${campaignId}/token-templates/${row.id}`).send(body);
    return { status: res.status, body: res.body, stored: async () => (await prisma.tokenTemplate.findUniqueOrThrow({ where: { id: row.id } })).statBlock };
  }],
  ['token update', async (campaignId, body, held) => {
    const mapId = await mapIn(campaignId, [tokenOf('eel-1', held)]);
    const res = await gm.put(`/api/campaigns/${campaignId}/maps/${mapId}/tokens/eel-1`).send(body);
    return { status: res.status, body: res.body, stored: () => tokenBlock(mapId) };
  }],
];

const WRITERS = [...CREATES, ...UPDATES];

const GAME_SYSTEM_CHANGED = { status: 409, code: 'GAME_SYSTEM_CHANGED' };
const BUSY = { status: 409, message: 'Something on this game system is being saved right now. Nothing was changed. Try again in a moment.' };
const answered = (written: Written) => ({ status: written.status, code: written.body.code });

/** Runs `during` while the package's row says another version was loaded than the registry holds: an update committed after the request was checked. */
async function rowChangedDuring<T>(during: () => Promise<T>): Promise<T> {
  const row = await prisma.installedGameSystem.findUniqueOrThrow({ where: { id: ID }, select: { checksum: true } });
  await prisma.installedGameSystem.update({ where: { id: ID }, data: { checksum: 'e'.repeat(64) } });
  try {
    return await during();
  } finally {
    await prisma.installedGameSystem.update({ where: { id: ID }, data: { checksum: row.checksum } });
  }
}

beforeAll(async () => {
  await uninstallPackage(ID);
  loaded = (await installPackage(ID, { change: withCreature() })).checksum;
  const user = await createTestUser({ displayName: 'Guard GM' });
  gmId = user.id;
  gm = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
});

afterEach(() => jest.restoreAllMocks());

afterAll(async () => {
  try {
    await prisma.creatureTemplate.deleteMany({ where: { campaignId: { in: campaigns } } });
    await prisma.tokenTemplate.deleteMany({ where: { campaignId: { in: campaigns } } });
    await prisma.campaign.deleteMany({ where: { id: { in: campaigns } } });
    await uninstallPackage(ID);
    await uninstallPackage(WORKED_ID);
    await uninstallPackage(BECAME_ID);
    await cleanupUsers([gmId]);
  } finally {
    await prisma.$disconnect();
  }
});

describe('a save naming the definition it was drawn with', () => {
  it.each(WRITERS)('%s: another definition is refused with 409 GAME_SYSTEM_CHANGED, nothing written', async (_name, write) => {
    const campaignId = await campaignOn(ID);
    const held = blockOf(ID);
    const written = await write(campaignId, { statBlock: blockOf(ID, { values: { grit: 70, knack: 42 } }), systemChecksum: STALE }, held);
    expect(answered(written)).toEqual(GAME_SYSTEM_CHANGED);
    expect(await written.stored()).toEqual(UPDATES.some(([name]) => name === _name) ? held : undefined);
  });

  it.each(WRITERS)('%s: the loaded definition is taken, and the checksum is not stored', async (_name, write) => {
    const campaignId = await campaignOn(ID);
    const sent = blockOf(ID, { values: { grit: 70, knack: 42 } });
    const written = await write(campaignId, { statBlock: sent, systemChecksum: loaded }, blockOf(ID));
    expect(written.status).toBeLessThan(300);
    expect(await written.stored()).toMatchObject({ values: { grit: 70, knack: 42 } });
    expect(await written.stored()).not.toHaveProperty('systemChecksum');
  });

  it.each(WRITERS)('%s: something no checksum can be is refused with 400', async (_name, write) => {
    const campaignId = await campaignOn(ID);
    for (const bad of ['nope', 7, null, 'F'.repeat(64)]) {
      const written = await write(campaignId, { statBlock: blockOf(ID), systemChecksum: bad }, blockOf(ID));
      expect({ status: written.status, message: written.body.message }).toEqual({
        status: 400, message: 'systemChecksum must be the checksum GET /api/game-systems lists the package by',
      });
    }
  });
});

describe('a value sent for a column worked out for each row', () => {
  let workedLoaded = '';
  beforeAll(async () => {
    await uninstallPackage(WORKED_ID);
    const change = withCreature((creatures) => push(creatures, 'sections.1.columns', { id: 'power', label: 'Power', type: 'computed', formula: 'value + grit' }));
    workedLoaded = (await installPackage(WORKED_ID, { change })).checksum;
  });

  // The creature stores nothing for the column, as for a computed field: the save was not drawn on another version.
  it.each(WRITERS)('%s: is dropped and never refused, naming the loaded definition or none', async (_name, write) => {
    const campaignId = await campaignOn(WORKED_ID);
    const values = { grit: 61, knack: 42, knacks: [{ id: 'row-a', knack_name: 'Swim', value: 40, power: 999 }] };
    for (const named of [{}, { systemChecksum: workedLoaded }]) {
      const written = await write(campaignId, { statBlock: blockOf(WORKED_ID, { values }), ...named }, blockOf(WORKED_ID));
      expect(written.status).toBeLessThan(300);
      expect(await written.stored()).toMatchObject({ values: { grit: 61, knack: 42, knacks: [{ id: 'row-a', knack_name: 'Swim', value: 40 }] } });
      expect(JSON.stringify(await written.stored())).not.toContain('power');
    }
  });
});

describe('a save naming no definition, holding a cell for a column this version works out and an earlier one stored', () => {
  beforeAll(async () => {
    await uninstallPackage(BECAME_ID);
    const change = withCreature((creatures) => put(creatures, 'sections.1.columns.1', { id: 'value', label: 'Value', type: 'computed', formula: 'grit + 1' }));
    await installPackage(BECAME_ID, { change });
  });

  // Without a checksum nothing says which version the save was drawn on, and a computed column's cell is taken as a computed field's value is: worked out again, never stored.
  it.each(WRITERS)('%s: is taken, and nothing is stored for the column', async (_name, write) => {
    const campaignId = await campaignOn(BECAME_ID);
    const values = { grit: 61, knack: 42, knacks: [{ id: 'row-a', knack_name: 'Swim', value: 40 }], senses: { sight: { keen: 17 } } };
    const written = await write(campaignId, { statBlock: blockOf(BECAME_ID, { values }) }, blockOf(BECAME_ID));
    expect(written.status).toBeLessThan(300);
    const stored = await written.stored();
    expect(stored).toMatchObject({ values: { grit: 61, knack: 42, knacks: [{ id: 'row-a', knack_name: 'Swim' }], senses: { sight: { keen: 17 } } } });
    expect((stored as { values: { knacks: Record<string, unknown>[] } }).values.knacks[0]).not.toHaveProperty('value');
  });

  it.each(WRITERS)('%s: naming the checksum of an earlier version, it is refused with 409 as any stale save is', async (_name, write) => {
    const campaignId = await campaignOn(BECAME_ID);
    const values = { grit: 61, knacks: [{ id: 'row-a', knack_name: 'Swim', value: 40 }] };
    const written = await write(campaignId, { statBlock: blockOf(BECAME_ID, { values }), systemChecksum: STALE }, blockOf(BECAME_ID));
    expect(answered(written)).toEqual(GAME_SYSTEM_CHANGED);
  });
});

describe('a save naming no definition', () => {
  it.each(WRITERS)('%s: a value the package has no place for is refused with 409, never dropped', async (_name, write) => {
    const campaignId = await campaignOn(ID);
    const held = blockOf(ID);
    for (const values of [{ grit: 61, gone: 5 }, { grit: 61, knacks: [{ id: 'row-a', knack_name: 'Swim', depth: 3 }] }, { grit: 61, senses: { hearing: { keen: 4 } } }]) {
      const written = await write(campaignId, { statBlock: blockOf(ID, { values }) }, held);
      expect(answered(written)).toEqual(GAME_SYSTEM_CHANGED);
    }
  });

  it.each(UPDATES)('%s: one leaving out a stored value, the lines an update wrote after the notes, or its "Values (part N)" trait is refused with 409', async (_name, write) => {
    const campaignId = await campaignOn(ID);
    const overflow = { name: 'Values (part 2)', description: 'Knacks, Swim: Value 906' };
    const held = blockOf(ID, { notes: `${NOTES}\n\n${UPDATE_LINES}`, traits: [overflow] });
    const refused: Block[] = [
      blockOf(ID, { notes: held.notes, traits: [overflow], values: { grit: 61 } }),
      blockOf(ID, { notes: NOTES, traits: [overflow] }),
      blockOf(ID, { notes: held.notes, traits: [] }),
    ];
    for (const statBlock of refused) {
      const written = await write(campaignId, { statBlock }, held);
      expect(answered(written)).toEqual(GAME_SYSTEM_CHANGED);
      expect(await written.stored()).toEqual(held);
    }
  });

  it.each(UPDATES)('%s: one carrying all of it is taken, with its notes and traits changed by hand', async (_name, write) => {
    const campaignId = await campaignOn(ID);
    const overflow = { name: 'Values (part 2)', description: 'Knacks, Swim: Value 906' };
    const held = blockOf(ID, { notes: `${NOTES}\n\n${UPDATE_LINES}`, traits: [overflow] });
    const sent = blockOf(ID, { notes: `${NOTES}\n\n${UPDATE_LINES}\nCopied back.`, traits: [overflow, { name: 'Bite', description: 'Snaps.' }], values: { grit: 62, knack: 42 } });
    const written = await write(campaignId, { statBlock: sent }, held);
    expect(written.status).toBe(200);
    expect(await written.stored()).toMatchObject({ notes: sent.notes, traits: sent.traits, values: sent.values });
  });

  it.each(UPDATES)('%s: a change that leaves the stat block alone is taken as it was', async (_name, write) => {
    const campaignId = await campaignOn(ID);
    const held = blockOf(ID, { notes: `${NOTES}\n\n${UPDATE_LINES}` });
    const written = await write(campaignId, { name: 'Pier eel' }, held);
    expect(written.status).toBe(200);
    expect(await written.stored()).toEqual(held);
  });
});

describe('a token placed with values the package refuses now', () => {
  const place = CREATES.find(([name]) => name === 'token create')![1];
  // A list read before an update narrowed Knack keeps the value the update wrote out of the creature.
  const overBounds = blockOf(ID, { values: { grit: 61, knack: 301 } });

  it('is refused with 409 GAME_SYSTEM_CHANGED where it names no definition, nothing written', async () => {
    const campaignId = await campaignOn(ID);
    const written = await place(campaignId, { statBlock: overBounds }, before());
    expect(answered(written)).toEqual(GAME_SYSTEM_CHANGED);
    expect(await written.stored()).toBeUndefined();
  });

  it('is refused with 409 where it names another definition', async () => {
    const campaignId = await campaignOn(ID);
    const written = await place(campaignId, { statBlock: overBounds, systemChecksum: STALE }, before());
    expect(answered(written)).toEqual(GAME_SYSTEM_CHANGED);
  });

  it('is refused with 400 naming the value where it names the definition loaded now', async () => {
    const campaignId = await campaignOn(ID);
    const written = await place(campaignId, { statBlock: overBounds, systemChecksum: loaded }, before());
    expect(written.status).toBe(400);
    expect(written.body.message).toMatch(/^Token stat block values knack /);
  });
});

describe('a save naming the definition loaded now', () => {
  const overflow = { name: 'Values (part 2)', description: 'Knacks, Swim: Value 906' };
  /** The stat block as an update left it; `before` is the copy a page held from before it. */
  const updated = (): Block => blockOf(ID, { notes: `${NOTES}\n\n${UPDATE_LINES}`, traits: [overflow] });

  it.each(UPDATES)('%s: drawn from a copy from before an update, and losing what the update wrote, is refused with 409, nothing written', async (_name, write) => {
    const campaignId = await campaignOn(ID);
    const edited = { ...before(), values: { grit: 70, knack: 42 } };
    for (const drawnFrom of [statBlockFingerprint(before()), undefined]) {
      const written = await write(campaignId, { statBlock: edited, systemChecksum: loaded, ...(drawnFrom === undefined ? {} : { drawnFrom }) }, updated());
      expect(answered(written)).toEqual(GAME_SYSTEM_CHANGED);
      expect(await written.stored()).toEqual(updated());
    }
  });

  it.each(UPDATES)('%s: drawn from the stat block as stored now, may clear a value and take out the lines and the trait an update wrote', async (_name, write) => {
    const campaignId = await campaignOn(ID);
    const cleaned = blockOf(ID, { notes: NOTES, traits: [], values: { grit: 61 } });
    const written = await write(campaignId, { statBlock: cleaned, systemChecksum: loaded, drawnFrom: statBlockFingerprint(updated()) }, updated());
    expect(written.status).toBe(200);
    expect(await written.stored()).toMatchObject({ notes: NOTES, traits: [], values: { grit: 61 } });
    expect(await written.stored()).not.toHaveProperty('values.knack');
  });

  it.each(WRITERS)('%s: a value the package has no place for is refused with 409, never dropped', async (_name, write) => {
    const campaignId = await campaignOn(ID);
    const written = await write(campaignId, {
      statBlock: blockOf(ID, { values: { grit: 61, gone: 5 } }), systemChecksum: loaded, drawnFrom: statBlockFingerprint(before()),
    }, before());
    expect(answered(written)).toEqual(GAME_SYSTEM_CHANGED);
  });

  it.each(WRITERS)('%s: a drawnFrom no fingerprint can be is refused with 400', async (_name, write) => {
    const campaignId = await campaignOn(ID);
    for (const bad of ['nope', 7, 'F'.repeat(14), '0'.repeat(64)]) {
      const written = await write(campaignId, { statBlock: before(), drawnFrom: bad }, before());
      expect({ status: written.status, message: written.body.message }).toEqual({
        status: 400, message: 'drawnFrom must be the fingerprint of the stat block the save was drawn from',
      });
    }
  });
});

/**
 * Runs `during` while another transaction holds the package's row against
 * the share lock a write takes, as an update holds it, until `during` lets it
 * go or is over. (An update's lock also holds back a row naming the package,
 * which a writer here makes before its request.)
 */
async function rowHeldUntil<T>(during: (letGo: () => void) => Promise<T>): Promise<T> {
  let letGo: () => void = () => {};
  const isLetGo = new Promise<void>((resolve) => { letGo = resolve; });
  let taken: () => void = () => {};
  const isTaken = new Promise<void>((resolve) => { taken = resolve; });
  const held = prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "InstalledGameSystem" WHERE "id" = ${ID} FOR NO KEY UPDATE`;
    taken();
    await isLetGo;
  }, { timeout: 60_000 });
  await isTaken;
  try {
    return await during(letGo);
  } finally {
    letGo();
    await held;
  }
}

/** rowHeldUntil for `holdMs`, however soon `during` is over. */
const rowHeldDuring = <T>(holdMs: number, during: () => Promise<T>): Promise<T> => rowHeldUntil(async (letGo) => {
  const over = new Promise<void>((resolve) => { setTimeout(resolve, holdMs); }).then(letGo);
  try {
    return await during();
  } finally {
    await over;
  }
});

/** Settles once a write in this process has met a change of the package holding its row, and waits for it to let go. */
async function waitingForPackageRow(): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (changesWaiting() > 0) return;
    await new Promise((resolve) => { setTimeout(resolve, 25); });
  }
  throw new Error('No write waited for the package row');
}

describe('a save whose sender stops being the GM while it waits for the package', () => {
  const NOT_THE_GM = { status: 403, message: GM_ROLE_NEEDED_MESSAGE };
  const roleIn = (campaignId: string, role: 'GM' | 'PLAYER') => prisma.campaignMembership.updateMany({ where: { campaignId, userId: gmId }, data: { role } });

  /** Send a save while the package's row is held, and take the seat in `campaignId` away once it waits for the row. */
  const demotedWhileWaiting = <T>(campaignId: string, send: () => Promise<T>): Promise<T> => rowHeldUntil(async (letGo) => {
    const saving = send();
    await waitingForPackageRow();
    await roleIn(campaignId, 'PLAYER');
    letGo();
    return saving;
  });

  it.each(WRITERS)('%s: is refused, nothing written', async (_name, write) => {
    const campaignId = await campaignOn(ID);
    const held = before();
    const written = await demotedWhileWaiting(campaignId, () => write(campaignId, { statBlock: blockOf(ID, { values: { grit: 70, knack: 42 } }), systemChecksum: loaded }, held));
    // The map is not the one the table is on, which is all a player is told of it.
    expect({ status: written.status, message: written.body.message }).toEqual(_name === 'token update' ? { status: 404, message: 'Map not found' } : NOT_THE_GM);
    expect(await written.stored()).toEqual(UPDATES.some(([name]) => name === _name) ? held : undefined);
  });

  it.each(CREATES.filter(([name]) => name !== 'token create'))('%s: is refused where it is the campaign it waits for, once it holds the package', async (_name, write) => {
    const campaignId = await campaignOn(ID);
    const written = await askedWhileHeld(prisma, {
      lock: (tx) => tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`,
      ask: () => write(campaignId, { statBlock: blockOf(ID, { values: { grit: 70, knack: 42 } }), systemChecksum: loaded }, before()),
      meanwhile: () => roleIn(campaignId, 'PLAYER'),
    });
    expect({ status: written.status, message: written.body.message }).toEqual(NOT_THE_GM);
    expect(await written.stored()).toBeUndefined();
  });

  it.each(CREATES.filter(([name]) => name !== 'token create'))('%s: writes nothing in a database restored while it waits for the campaign, holding the package', async (_name, write) => {
    const campaignId = await campaignOn(ID);
    const written = await askedWhileHeld(prisma, {
      lock: (tx) => tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`,
      ask: () => write(campaignId, { statBlock: blockOf(ID, { values: { grit: 70, knack: 42 } }), systemChecksum: loaded }, before()),
      meanwhile: async () => { await restored(); await roleIn(campaignId, 'PLAYER'); },
    });
    expect({ status: written.status, message: written.body.message }).toEqual({ status: 503, message: RESTORING_MESSAGE });
    expect(await written.stored()).toBeUndefined();
  });

  it('a copy is refused, by the role in either campaign', async () => {
    const campaignId = await campaignOn(ID);
    const target = await campaignOn(ID);
    const creature = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', gameSystem: ID, source: 'custom', statBlock: toJson(before()), campaignId, createdById: gmId } });
    const template = await prisma.tokenTemplate.create({ data: { name: 'Harbour eel', type: 'npc', statBlock: toJson(before()), campaignId, createdById: gmId } });
    const copy = async () => gm.post(`/api/campaigns/${campaignId}/token-templates/${template.id}/copy-to/${target}`).send({});
    const answers = [await demotedWhileWaiting(campaignId, async () => gm.post(`/api/campaigns/${campaignId}/creatures/${creature.id}/duplicate`).send({}))];
    await roleIn(campaignId, 'GM');
    answers.push(await demotedWhileWaiting(campaignId, copy));
    await roleIn(campaignId, 'GM');
    answers.push(await demotedWhileWaiting(target, copy));
    expect(answers.map((res) => ({ status: res.status, message: res.body.message }))).toEqual([
      NOT_THE_GM, NOT_THE_GM, { status: 403, message: 'You must be a GM in the target campaign to copy templates there' },
    ]);
    expect(await prisma.creatureTemplate.count({ where: { campaignId } })).toBe(1);
    expect(await prisma.tokenTemplate.count({ where: { campaignId: target } })).toBe(0);
  });

  it('a deletion that waits for a change of what it deletes is refused, and it stays', async () => {
    const campaignId = await campaignOn(ID);
    const creature = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', gameSystem: ID, source: 'custom', statBlock: toJson(before()), campaignId, createdById: gmId } });
    const template = await prisma.tokenTemplate.create({ data: { name: 'Harbour eel', type: 'npc', statBlock: toJson(before()), campaignId, createdById: gmId } });
    for (const path of [`creatures/${creature.id}`, `token-templates/${template.id}`]) {
      const answer = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "CreatureTemplate" WHERE id = ${creature.id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "TokenTemplate" WHERE id = ${template.id} FOR UPDATE`;
        const deleting = gm.delete(`/api/campaigns/${campaignId}/${path}`).then((res) => res);
        await untilBlockedBy(prisma, await sessionOf(tx), 'the deletion');
        await roleIn(campaignId, 'PLAYER');
        return { deleting };
      }, { timeout: 15_000 });
      const res = await answer.deleting;
      expect({ status: res.status, message: res.body.message }).toEqual(NOT_THE_GM);
      await roleIn(campaignId, 'GM');
    }
    expect(await prisma.creatureTemplate.count({ where: { campaignId } })).toBe(1);
    expect(await prisma.tokenTemplate.count({ where: { campaignId } })).toBe(1);
  });
});

describe('a save meeting a change of the package being made', () => {
  const { waitMs } = statBlockInCampaign.PACKAGE_ROW;
  /** Has a write wait so long and no longer for the package, or for a row or a map after it. */
  const waitsFor = (ms: number) => { jest.replaceProperty(statBlockInCampaign.PACKAGE_ROW, 'waitMs', ms); };
  afterEach(() => { jest.restoreAllMocks(); });

  it('waits four seconds for it', () => { expect(waitMs).toBe(4_000); });

  it.each(WRITERS)('%s: answers busy where its wait for the package runs out, nothing written', async (_name, write) => {
    const campaignId = await campaignOn(ID);
    const held = before();
    waitsFor(300);
    // The row is held for as long as the answer takes: it comes of the wait running out.
    const written = await rowHeldUntil(() => write(campaignId, { statBlock: blockOf(ID, { values: { grit: 70, knack: 42 } }), systemChecksum: loaded }, held));
    expect({ status: written.status, message: written.body.message }).toEqual(BUSY);
    expect(await written.stored()).toEqual(UPDATES.some(([name]) => name === _name) ? held : undefined);
  });

  // A write to a map is asked for again by itself (withMapsLocked).
  const madeAgain = new Map([['token create', 201], ['token update', 200]]);
  it.each(WRITERS)('%s: is made again, or answers busy with nothing written, where the database ends its wait as a deadlock', async (_name, write) => {
    const campaignId = await campaignOn(ID);
    const held = before();
    const deadlock = Object.assign(new Error('Raw query failed. Code: `40P01`. Message: `deadlock detected`'), { code: 'P2010', meta: { code: '40P01', message: 'deadlock detected' } });
    // The database's answer to the write's transaction, as it ends a wait as a deadlock.
    jest.spyOn(appPrisma, '$transaction').mockRejectedValueOnce(deadlock);
    const sent = blockOf(ID, { values: { grit: 70, knack: 42 } });
    const written = await write(campaignId, { statBlock: sent, systemChecksum: loaded }, held);
    if (madeAgain.has(_name)) {
      expect(written.status).toBe(madeAgain.get(_name));
      expect(await written.stored()).toMatchObject({ values: { grit: 70, knack: 42 } });
      return;
    }
    expect({ status: written.status, message: written.body.message }).toEqual(BUSY);
    expect(await written.stored()).toEqual(UPDATES.some(([name]) => name === _name) ? held : undefined);
  });

  it('a burst of saves to one map waiting for the package holds one connection at most, and the live table and other requests go on at their pace', async () => {
    const campaignId = await campaignOn(ID);
    const busyMap = await mapIn(campaignId, Array.from({ length: 10 }, (_, at) => tokenOf(`eel-${at}`, before())));
    const otherMap = await mapIn(campaignId, [tokenOf('crab-1', before())]);
    // The transactions this process has open at once, as the burst waits.
    const real = appPrisma.$transaction.bind(appPrisma);
    let open = 0;
    let most = 0;
    jest.spyOn(appPrisma, '$transaction').mockImplementation(((...args: Parameters<typeof appPrisma.$transaction>) => {
      open += 1;
      most = Math.max(most, open);
      return (real as (...a: unknown[]) => Promise<unknown>)(...args).finally(() => { open -= 1; });
    }) as typeof appPrisma.$transaction);
    const timings = await rowHeldDuring(3_000, async () => {
      const saves = Array.from({ length: 10 }, (_, at) => gm.put(`/api/campaigns/${campaignId}/maps/${busyMap}/tokens/eel-${at}`)
        .send({ statBlock: blockOf(ID, { values: { grit: 70 + at, knack: 42 } }), systemChecksum: loaded }).then((res) => res));
      await new Promise((resolve) => { setTimeout(resolve, 500); });
      let started = Date.now();
      // A write of the live table to another map, and a request that only reads.
      await withMapsLocked([otherMap], async () => undefined);
      const socketMs = Date.now() - started;
      started = Date.now();
      const read = await gm.get(`/api/campaigns/${campaignId}/maps/${otherMap}`);
      const readMs = Date.now() - started;
      const mostWhileWaiting = most;
      return { socketMs, readMs, readStatus: read.status, mostWhileWaiting, saves: await Promise.all(saves) };
    });
    jest.restoreAllMocks();
    expect(timings.readStatus).toBe(200);
    expect(timings.socketMs).toBeLessThan(500);
    expect(timings.readMs).toBeLessThan(500);
    // One save trying the busy map, and the live table's write.
    expect(timings.mostWhileWaiting).toBeLessThanOrEqual(2);
    expect(timings.saves.map((res) => res.status)).toEqual(Array.from({ length: 10 }, () => 200));
  });

  it('holds no map back from the live table while it waits for the package', async () => {
    const campaignId = await campaignOn(ID);
    const mapId = await mapIn(campaignId, [tokenOf('eel-1', before())]);
    const socketWrite = { ms: -1 };
    const saved = await rowHeldDuring(3_000, async () => {
      const put = gm.put(`/api/campaigns/${campaignId}/maps/${mapId}/tokens/eel-1`)
        .send({ statBlock: blockOf(ID, { values: { grit: 70, knack: 42 } }), systemChecksum: loaded }).then((res) => res);
      await waitingForPackageRow();
      // A write of the live table to the same map, as a token's move or a turn of initiative writes it.
      const started = Date.now();
      await withMapsLocked([mapId], async () => undefined);
      socketWrite.ms = Date.now() - started;
      return put;
    });
    expect(saved.status).toBe(200);
    expect(socketWrite.ms).toBeLessThan(500);
  });

  /**
   * A creature update that waits for the package's row for most of a wait,
   * and then for the creature's row, which another write holds until
   * `rowHeldMs` after both start, or for as long as the answer takes: what it
   * answers, and the stat block stored.
   */
  async function twoWaits(packageHeldMs: number, rowHeldMs?: number) {
    const campaignId = await campaignOn(ID);
    const held = before();
    const row = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', gameSystem: ID, source: 'custom', statBlock: toJson(held), campaignId, createdById: gmId } });
    let [rowTaken, letGo]: Array<() => void> = [() => {}, () => {}];
    const isAnswered = new Promise<void>((resolve) => { letGo = resolve; });
    const isRowTaken = new Promise<void>((resolve) => { rowTaken = resolve; });
    const rowHolder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CreatureTemplate" WHERE id = ${row.id} FOR UPDATE`;
      rowTaken();
      await (rowHeldMs === undefined ? isAnswered : new Promise((resolve) => { setTimeout(resolve, rowHeldMs); }));
    }, { timeout: 60_000 });
    await isRowTaken;
    const res = await rowHeldDuring(packageHeldMs, () => gm.put(`/api/campaigns/${campaignId}/creatures/${row.id}`)
      .send({ statBlock: blockOf(ID, { values: { grit: 70, knack: 42 } }), systemChecksum: loaded }).then((answer) => answer)).finally(letGo);
    await rowHolder;
    return { res, held, stored: (await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: row.id } })).statBlock };
  }

  it('is saved where it waits for the package and then for its creature, each within a wait, however long the two take together', async () => {
    waitsFor(2_000);
    const { res, stored } = await twoWaits(1_300, 2_600);
    expect(res.status).toBe(200);
    expect(stored).toMatchObject({ values: { grit: 70, knack: 42 } });
  });

  it('answers busy, never a fault, where the second of those waits runs out', async () => {
    waitsFor(1_000);
    const { res, held, stored } = await twoWaits(500);
    expect({ status: res.status, message: res.body.message }).toEqual(BUSY);
    expect(stored).toEqual(held);
  });

  it('a move of a token whose stat block names a package its campaign is not on holds to that package too', async () => {
    // Stored before a stat block had to name its campaign's package.
    const campaignId = await campaignOn(null);
    const from = await mapIn(campaignId, [tokenOf('eel-1', before())]);
    const to = await mapIn(campaignId);
    waitsFor(300);
    const res = await rowHeldUntil(() => gm.post(`/api/campaigns/${campaignId}/maps/${from}/tokens/move`)
      .send({ tokenIds: ['eel-1'], targetMapId: to }).then((answer) => answer));
    expect({ status: res.status, message: res.body.message }).toEqual(BUSY);
    expect(await tokenBlock(from)).toEqual(before());
    expect(await tokenBlock(to)).toBeNull();
  });

  it('the copies and a move between maps answer busy the same way', async () => {
    const campaignId = await campaignOn(ID);
    const target = await campaignOn(ID);
    const creature = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', gameSystem: ID, source: 'custom', statBlock: toJson(before()), campaignId, createdById: gmId } });
    const template = await prisma.tokenTemplate.create({ data: { name: 'Harbour eel', type: 'npc', statBlock: toJson(before()), campaignId, createdById: gmId } });
    const from = await mapIn(campaignId, [tokenOf('eel-1', before())]);
    const to = await mapIn(campaignId);
    waitsFor(300);
    const answers = await rowHeldUntil(async () => [
      await gm.post(`/api/campaigns/${campaignId}/creatures/${creature.id}/duplicate`).send({}),
      await gm.post(`/api/campaigns/${campaignId}/token-templates/${template.id}/copy-to/${target}`).send({}),
      await gm.post(`/api/campaigns/${campaignId}/maps/${from}/tokens/move`).send({ tokenIds: ['eel-1'], targetMapId: to }),
    ]);
    expect(answers.map((res) => ({ status: res.status, message: res.body.message }))).toEqual([BUSY, BUSY, BUSY]);
    expect(await prisma.creatureTemplate.count({ where: { campaignId } })).toBe(1);
    expect(await prisma.tokenTemplate.count({ where: { campaignId: target } })).toBe(0);
    expect(await tokenBlock(from)).toEqual(before());
  });
});

describe('a save whose stat block was written while it waited for the package', () => {
  /** Each kind of row whose stat block an update can write, made holding `held`; with how to write it straight, read it, and save it from a page. */
  const ROWS: [string, (campaignId: string, held: Block) => Promise<{ put: (body: Block) => Promise<request.Response>; rewrite: (statBlock: Block) => Promise<void>; stored: () => Promise<unknown> }>][] = [
    ['creature', async (campaignId, held) => {
      const row = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', gameSystem: ID, source: 'custom', statBlock: toJson(held), campaignId, createdById: gmId } });
      return {
        put: (body) => gm.put(`/api/campaigns/${campaignId}/creatures/${row.id}`).send(body).then((res) => res),
        rewrite: async (statBlock) => { await prisma.creatureTemplate.update({ where: { id: row.id }, data: { statBlock: toJson(statBlock) } }); },
        stored: async () => (await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: row.id } })).statBlock,
      };
    }],
    ['token template', async (campaignId, held) => {
      const row = await prisma.tokenTemplate.create({ data: { name: 'Harbour eel', type: 'npc', statBlock: toJson(held), campaignId, createdById: gmId } });
      return {
        put: (body) => gm.put(`/api/campaigns/${campaignId}/token-templates/${row.id}`).send(body).then((res) => res),
        rewrite: async (statBlock) => { await prisma.tokenTemplate.update({ where: { id: row.id }, data: { statBlock: toJson(statBlock) } }); },
        stored: async () => (await prisma.tokenTemplate.findUniqueOrThrow({ where: { id: row.id } })).statBlock,
      };
    }],
    ['token', async (campaignId, held) => {
      const mapId = await mapIn(campaignId, [tokenOf('eel-1', held)]);
      return {
        put: (body) => gm.put(`/api/campaigns/${campaignId}/maps/${mapId}/tokens/eel-1`).send(body).then((res) => res),
        rewrite: async (statBlock) => { await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson([tokenOf('eel-1', statBlock)]) } }); },
        stored: () => tokenBlock(mapId),
      };
    }],
  ];

  it.each(ROWS)('%s: is checked against the stat block as it is once the package is held, and refused where it would lose what was written', async (_name, made) => {
    const campaignId = await campaignOn(ID);
    const row = await made(campaignId, before());
    const written = blockOf(ID, { notes: `${NOTES}\n\n${UPDATE_LINES}`, traits: [{ name: 'Values (part 2)', description: 'Knacks, Swim: Value 906' }] });
    const res = await rowHeldDuring(2_000, async () => {
      // Drawn from the stat block as it was, naming the definition loaded now.
      const save = row.put({ statBlock: blockOf(ID, { values: { grit: 70, knack: 42 } }), systemChecksum: loaded, drawnFrom: statBlockFingerprint(before()) });
      await waitingForPackageRow();
      // Meanwhile something that does not hold to the package writes the stat block, the package's row as it was.
      await row.rewrite(written);
      return save;
    });
    expect(answered({ status: res.status, body: res.body, stored: row.stored })).toEqual(GAME_SYSTEM_CHANGED);
    expect(await row.stored()).toEqual(written);
  });
});

describe('a save whose package changed after the request was checked', () => {
  it.each(WRITERS)('%s: is refused with 409 inside its transaction, nothing written', async (_name, write) => {
    const campaignId = await campaignOn(ID);
    const held = blockOf(ID);
    const written = await rowChangedDuring(() => write(campaignId, { statBlock: blockOf(ID, { values: { grit: 70, knack: 42 } }), systemChecksum: loaded }, held));
    expect(answered(written)).toEqual(GAME_SYSTEM_CHANGED);
    expect(await written.stored()).toEqual(UPDATES.some(([name]) => name === _name) ? held : undefined);
  });

  it('a duplicated creature and a token template copied to another campaign are refused the same way, and made otherwise', async () => {
    const campaignId = await campaignOn(ID);
    const target = await campaignOn(ID);
    const creature = await prisma.creatureTemplate.create({ data: { name: 'Harbour eel', gameSystem: ID, source: 'custom', statBlock: toJson(blockOf(ID)), campaignId, createdById: gmId } });
    const template = await prisma.tokenTemplate.create({ data: { name: 'Harbour eel', type: 'npc', statBlock: toJson(blockOf(ID)), campaignId, createdById: gmId } });
    const duplicate = () => gm.post(`/api/campaigns/${campaignId}/creatures/${creature.id}/duplicate`).send({});
    const copy = () => gm.post(`/api/campaigns/${campaignId}/token-templates/${template.id}/copy-to/${target}`).send({});

    const refused = await rowChangedDuring(async () => [await duplicate(), await copy()]);
    expect(refused.map((res) => ({ status: res.status, code: res.body.code }))).toEqual([GAME_SYSTEM_CHANGED, GAME_SYSTEM_CHANGED]);
    expect(await prisma.creatureTemplate.count({ where: { campaignId } })).toBe(1);
    expect(await prisma.tokenTemplate.count({ where: { campaignId: target } })).toBe(0);

    const made = [await duplicate(), await copy()];
    expect(made.map((res) => res.status)).toEqual([201, 201]);
    expect(made.map((res) => res.body.statBlock)).toEqual([blockOf(ID), blockOf(ID)]);
  });

  it('tokens moved between maps are moved as stored', async () => {
    const campaignId = await campaignOn(ID);
    const from = await mapIn(campaignId, [tokenOf('eel-1', blockOf(ID))]);
    const to = await mapIn(campaignId);
    const res = await gm.post(`/api/campaigns/${campaignId}/maps/${from}/tokens/move`).send({ tokenIds: ['eel-1'], targetMapId: to });
    expect(res.status).toBe(200);
    expect(await tokenBlock(to)).toEqual(blockOf(ID));
  });
});

describe('a stat block of a system CozyVTT ships, or of none', () => {
  const fifth = (): Block => {
    const { values: _values, ...block } = blockOf('FIFTH_EDITION', { challengeRating: '1/4' });
    return block;
  };
  const unlabelled = (): Block => {
    const { values: _values, gameSystem: _label, ...block } = blockOf(ID);
    return block;
  };

  it.each(WRITERS)('%s: is taken as before, whatever checksum or fingerprint it names, or none can be', async (_name, write) => {
    const campaignId = await campaignOn('FIFTH_EDITION');
    const held = fifth();
    for (const body of [
      { statBlock: { ...held, ac: 13 } },
      { statBlock: { ...held, ac: 14 }, systemChecksum: STALE },
      { statBlock: { ...held, ac: 15 }, systemChecksum: 'nope', drawnFrom: 7 },
    ]) {
      const written = await write(campaignId, body, held);
      expect(written.status).toBeLessThan(300);
      expect(await written.stored()).toMatchObject({ gameSystem: 'FIFTH_EDITION', ac: body.statBlock.ac });
    }
  });

  it.each(CREATES.concat(UPDATES).filter(([name]) => name !== 'token create' && name !== 'token update'))('%s: is written while a change of the package holds its row, in a campaign on the package too', async (_name, write) => {
    for (const [system, block] of [['FIFTH_EDITION', fifth()], [ID, unlabelled()]] as const) {
      const campaignId = await campaignOn(system);
      const written = await rowHeldUntil(() => write(campaignId, { statBlock: { ...block, ac: 16 }, systemChecksum: 'nope' }, block));
      expect(written.status).toBeLessThan(300);
    }
  });

  it('tokens of no package moved between maps of a campaign on the package take no lock of the package\'s', async () => {
    const campaignId = await campaignOn(ID);
    const from = await mapIn(campaignId, [tokenOf('crate-1', unlabelled())]);
    const to = await mapIn(campaignId);
    const locks = jest.spyOn(statBlockInCampaign, 'lockPackageRows');
    const res = await gm.post(`/api/campaigns/${campaignId}/maps/${from}/tokens/move`).send({ tokenIds: ['crate-1'], targetMapId: to });
    expect(res.status).toBe(200);
    expect(locks).not.toHaveBeenCalled();
    expect(await tokenBlock(to)).toEqual(unlabelled());
  });
});

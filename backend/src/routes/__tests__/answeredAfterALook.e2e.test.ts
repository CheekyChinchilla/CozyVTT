/**
 * A refusal or a preview that says what others have on the server is made by
 * going through everything there: every map for the tokens with a picture,
 * every sheet on a game system. That takes many seconds on a large one. Who
 * asked is asked again before they are told, so nobody hears of it who signed
 * out, lost the role, or left the campaign in the meantime.
 *
 * The routes that look so are found in the source (helpers/waitingReads.ts),
 * so a new one fails this file until it is asked for here, or says why not.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { AssetScope } from '@prisma/client';
import type request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser, prisma } from '../../__tests__/helpers/db';
import { installPackage, packageOf, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { NOT_SIGNED_IN, signedIn } from '../../__tests__/helpers/signedIn';
import { routesCalling } from '../../__tests__/helpers/waitingReads';
import * as assetUsage from '../../services/assetUsage';
import * as gameSystems from '../../services/installedGameSystems';
import { NOT_AN_ADMIN_MESSAGE } from '../../services/platformAdmins';
import { SIGN_IN_ASKED } from '../../services/signedIn';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(30_000);

const app = createTestApp();
type Agent = ReturnType<typeof request.agent>;
interface Person { id: string; email: string }
let [gm, player, admin]: Person[] = [];
let [campaignId, otherId] = ['', ''];
const SYSTEM = `looked-through-${randomUUID().slice(0, 8)}`;
const FILE = Buffer.from(JSON.stringify(packageOf(SYSTEM, (pkg) => { pkg.version = '1.2.0'; }).definition));

beforeAll(async () => {
  [gm, player] = [await createTestUser({ displayName: 'Keeper' }), await createTestUser({ displayName: 'Player' })];
  admin = await createTestUser({ displayName: 'Administrator', role: 'ADMIN' });
  [campaignId, otherId] = [(await createTestCampaign(gm.id, { name: 'The Hollow Crown' })).id, (await createTestCampaign(player.id, { name: 'Low Tide' })).id];
  await installPackage(SYSTEM, { change: (pkg) => { pkg.version = '1.1.0'; } });
  await prisma.installedGameSystem.update({
    where: { id: SYSTEM }, data: { previousDefinition: toJson(packageOf(SYSTEM, (pkg) => { pkg.version = '1.0.0'; }).definition) },
  });
});

beforeEach(async () => {
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
  await prisma.user.update({ where: { id: admin.id }, data: { platformRole: 'ADMIN' } });
  await prisma.campaignMembership.createMany({
    data: [
      ...[campaignId, otherId].map((id) => ({ userId: gm.id, campaignId: id, role: 'GM' as const, characterIds: [] })),
      { userId: player.id, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
});

afterEach(async () => {
  jest.restoreAllMocks();
  await prisma.map.deleteMany({ where: { campaignId: { in: [campaignId, otherId] } } });
  await prisma.asset.deleteMany({ where: { uploadedById: { in: [gm.id, player.id] } } });
  await prisma.campaignMembership.deleteMany({ where: { campaignId: { in: [campaignId, otherId] } } });
});

afterAll(async () => {
  await uninstallPackage(SYSTEM);
  await cleanupCampaigns([campaignId, otherId]);
  await cleanupUsers([gm.id, player.id, admin.id]);
  await prisma.$disconnect();
});

async function picture(owner: Person, scope: AssetScope): Promise<string> {
  const name = `${randomUUID()}.png`;
  return (await prisma.asset.create({
    data: { type: 'TOKEN', scope, campaignId: scope === 'CAMPAIGN' ? campaignId : null, uploadedById: owner.id, filename: name, originalName: name, mimeType: 'image/png', fileSize: 1, filePath: `tokens/${name}`, name: 'Lantern' },
  })).id;
}

/** A map in `campaign` with a token of the GM's that has the picture. */
const mapWith = (id: string, campaign: string, name: string): Promise<unknown> => prisma.map.create({
  data: {
    campaignId: campaign, name, imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, annotations: [],
    tokens: toJson([{ id: randomUUID(), name: 'Lurker', imageUrl: `/api/assets/tokens/${id}`, position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, layer: 'token', visible: false }]),
  },
});

/** Has `meanwhile` happen as `look` has found what it is asked for, the first time it is. */
type After = (meanwhile: () => Promise<unknown>) => { mock: { calls: unknown[] } };
const usesListed: After = (meanwhile) => {
  const real = assetUsage.assetUsageFor;
  return jest.spyOn(assetUsage, 'assetUsageFor').mockImplementationOnce(async (...of) => { const found = await real(...of); await meanwhile(); return found; });
};
const usedAnywhere: After = (meanwhile) => {
  const real = assetUsage.isUsedAnywhere;
  return jest.spyOn(assetUsage, 'isUsedAnywhere').mockImplementationOnce(async (...of) => { const found = await real(...of); await meanwhile(); return found; });
};
const usedByOthers: After = (meanwhile) => {
  const real = assetUsage.usedByOthersThan;
  return jest.spyOn(assetUsage, 'usedByOthersThan').mockImplementationOnce(async (...of) => { const found = await real(...of); await meanwhile(); return found; });
};
const compared: After = (meanwhile) => {
  const real = gameSystems.compareWithInstalled;
  return jest.spyOn(gameSystems, 'compareWithInstalled').mockImplementationOnce(async (...of) => { const found = await real(...of); await meanwhile(); return found; });
};
const counted: After = (meanwhile) => {
  const real = gameSystems.previewRemoval;
  return jest.spyOn(gameSystems, 'previewRemoval').mockImplementationOnce(async (...of) => { const found = await real(...of); await meanwhile(); return found; });
};

interface Answer { status: number; body: unknown }
type By = 'gm' | 'player' | 'admin';
const person = (by: By): Person => ({ gm, player, admin })[by];
interface Look { by: By; look: After; set?: () => Promise<string>; ask: (agent: Agent, id: string) => PromiseLike<{ status: number; body: unknown }>; status: number }

const ROOT = '/api/admin/game-systems';
const nothing = async (): Promise<undefined> => undefined;
/** The GM's own picture, on a map of each campaign they run. */
const ownOnTwoMaps = async (): Promise<string> => {
  const id = await picture(gm, 'USER');
  await mapWith(id, campaignId, 'Cellar');
  await mapWith(id, otherId, 'Harbour');
  return id;
};
const playersOnAMap = async (): Promise<string> => {
  const id = await picture(player, 'CAMPAIGN');
  await mapWith(id, campaignId, 'Cellar');
  return id;
};
const outOfSight = async (): Promise<string> => {
  const id = await picture(player, 'USER');
  await mapWith(id, campaignId, 'Cellar');
  return id;
};
const remove = (agent: Agent, id: string) => agent.delete(`/api/assets/${id}`);

const LOOKS: Record<string, Record<string, Look> | string> = {
  'POST routes/assets.ts /upload': 'the look is for the avatars before the new one, which are the sender’s own, and the answer names none',
  'DELETE routes/assets.ts /:id': {
    'the list of what uses it': { by: 'gm', look: usesListed, set: ownOnTwoMaps, ask: remove, status: 409 },
    'that something out of sight uses it': { by: 'player', look: usedAnywhere, set: outOfSight, ask: remove, status: 409 },
    'that others in the campaign use it': { by: 'player', look: usedByOthers, set: playersOnAMap, ask: remove, status: 403 },
  },
  'PUT routes/assets.ts /documents/:id/content': 'the look is of who may change the file, as it is saved, and the answer names nothing that uses it',
  'PUT routes/assets.ts /:id/picture': 'the look is of who may change the file, as it is saved, and the answer names nothing that uses it',
  'PATCH routes/assets.ts /:id/scope': {
    'that others in the campaign use it': { by: 'player', look: usedByOthers, set: playersOnAMap, ask: (agent, id) => agent.patch(`/api/assets/${id}/scope`).send({ scope: 'USER' }), status: 403 },
  },
  'DELETE routes/auth.ts /account': 'the look is for what becomes of the files, and the answer names none',
  'GET routes/campaigns.ts /:campaignId/deletion-files': 'asked for in readsThatWaited.e2e.test.ts, as a read that waits',
  'DELETE routes/campaigns.ts /:campaignId': 'the look is for which files may go, and the answer counts the ones deleted, which its change asked for',
  'PUT routes/users.ts /:id': 'the look is for the avatars before the new one, which are the sender’s own, and the answer names none',
  'DELETE routes/users.ts /:id': 'the look is for what becomes of the files, and the answer names none',
  'POST routes/adminGameSystems.ts /game-systems/preview': {
    'what a file would change': { by: 'admin', look: compared, ask: (agent) => agent.post(`${ROOT}/preview`).attach('file', FILE, 'package.json'), status: 200 },
  },
  'PUT routes/adminGameSystems.ts /game-systems/:id': 'a change, which asks last (askedLast.test.ts), its refusal by what is on the system too (gameSystemChangesAskAgain.e2e.test.ts)',
  'GET routes/adminGameSystems.ts /game-systems/:id/restore': {
    'what the version before would change': { by: 'admin', look: compared, ask: (agent) => agent.get(`${ROOT}/${SYSTEM}/restore`), status: 200 },
  },
  'POST routes/adminGameSystems.ts /game-systems/:id/restore': 'a change, which asks last (askedLast.test.ts), its refusal by what is on the system too (gameSystemChangesAskAgain.e2e.test.ts)',
  'GET routes/adminGameSystems.ts /game-systems/:id/removal': {
    'what a removal would convert': { by: 'admin', look: counted, ask: (agent) => agent.get(`${ROOT}/${SYSTEM}/removal`), status: 200 },
  },
  'DELETE routes/adminGameSystems.ts /game-systems/:id': 'a change, which asks last (askedLast.test.ts), its refusal with what is on the system too',
};

it('knows every route that goes through what the whole server has, as they are found in the source', () => {
  const found = routesCalling(['services/assetUsage.ts findUsesOfEach', 'utils/rowsAtOnce.ts sheetsOnSystem']);
  expect(Object.keys(LOOKS).sort()).toEqual(found.map(({ method, file, path }) => `${method} ${file} ${path}`).sort());
});

async function answeredAfter({ look, set, ask }: Look, agent: Agent, meanwhile: () => Promise<unknown>): Promise<Answer> {
  const id = set ? await set() : '';
  const looked = look(meanwhile);
  const { status, body } = await ask(agent, id);
  expect(looked.mock.calls.length).toBeGreaterThan(0);
  return { status, body };
}

const looks = Object.entries(LOOKS).flatMap(([route, says]) => (typeof says === 'string' ? [] : Object.entries(says).map(([what, look]): [string, string, Look] => [route, what, look])));

it.each(looks)('%s says %s to one who may still hear it', async (_route, _what, look) => {
  const { agent } = await signedIn(app, person(look.by).email);
  expect((await answeredAfter(look, agent, nothing)).status).toBe(look.status);
});

it.each(looks)('%s does not say %s to one who signed out meanwhile', async (_route, _what, look) => {
  const { agent, signOut } = await signedIn(app, person(look.by).email);
  expect(await answeredAfter(look, agent, signOut)).toEqual(NOT_SIGNED_IN);
});

it.each(looks.filter(([, , { by }]) => by === 'admin'))('%s does not say %s to one who is no administrator any more', async (_route, _what, look) => {
  const { agent } = await signedIn(app, admin.email);
  expect(await answeredAfter(look, agent, () => prisma.user.update({ where: { id: admin.id }, data: { platformRole: 'USER' } })))
    .toEqual({ status: 403, body: { error: 'Forbidden', message: NOT_AN_ADMIN_MESSAGE } });
});

const uses = (names: string[]) => ({ status: 409, body: expect.objectContaining({ code: 'ASSET_IN_USE', usage: names.map((name) => expect.objectContaining({ kind: 'token', name }) as unknown) }) as unknown });

it('names no map of a campaign whose GM seat they gave away while it was looked for', async () => {
  const { agent } = await signedIn(app, gm.email);
  const look: Look = { by: 'gm', look: usesListed, set: ownOnTwoMaps, ask: remove, status: 409 };
  expect(await answeredAfter(look, agent, nothing)).toEqual(uses(['Cellar', 'Harbour']));
  await prisma.map.deleteMany({ where: { campaignId: { in: [campaignId, otherId] } } });
  const seat = { userId_campaignId: { userId: gm.id, campaignId: otherId } };
  expect(await answeredAfter(look, agent, () => prisma.campaignMembership.update({ where: seat, data: { role: 'PLAYER' } }))).toEqual(uses(['Cellar']));
});

it('answers one who is no administrator any more as of no file, where it is somebody’s own', async () => {
  const { agent } = await signedIn(app, admin.email);
  const look: Look = { by: 'admin', look: usesListed, set: ownOnTwoMaps, ask: remove, status: 409 };
  expect(await answeredAfter(look, agent, () => prisma.user.update({ where: { id: admin.id }, data: { platformRole: 'USER' } })))
    .toEqual({ status: 404, body: { error: 'Not Found', message: 'Asset not found' } });
});

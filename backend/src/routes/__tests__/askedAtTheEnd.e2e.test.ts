/**
 * A change that has the rows it asked for can wait once more, for a row that
 * comes with them: a message of the campaign it deletes, a drawing it moves
 * with the map's grid. Who sent it is asked after that too. One who signed out
 * in that wait, or may not make the change any more, is refused as at any
 * other time, and nothing is changed.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import type { Prisma } from '@prisma/client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser, prisma } from '../../__tests__/helpers/db';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { NOT_SIGNED_IN, signedIn } from '../../__tests__/helpers/signedIn';
import { GM_ROLE_NEEDED_MESSAGE, NOT_A_MEMBER_MESSAGE } from '../../middleware/rbac';
import { SIGN_IN_ASKED } from '../../services/signedIn';
import { backgroundWork } from '../../utils/backgroundWork';

jest.setTimeout(20_000);

const app = createTestApp();
interface Person { id: string; email: string }
let [gm, admin]: Person[] = [];
let [campaignId, mapId, messageId, drawingId] = ['', '', '', ''];

beforeAll(async () => {
  [gm, admin] = [await createTestUser({ displayName: 'Keeper' }), await createTestUser({ displayName: 'Administrator', role: 'ADMIN' })];
});

beforeEach(async () => {
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
  await prisma.user.update({ where: { id: admin.id }, data: { platformRole: 'ADMIN' } });
  campaignId = (await createTestCampaign(gm.id, { name: 'Changed late' })).id;
  await prisma.campaignMembership.create({ data: { userId: gm.id, campaignId, role: 'GM', characterIds: [] } });
  messageId = (await prisma.message.create({ data: { campaignId, userId: gm.id, type: 'PLAYER', content: 'The bridge is out.' } })).id;
  const map = await prisma.map.create({
    data: {
      campaignId, name: 'Ford', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: [], annotations: [],
      drawings: { create: { authorId: gm.id, kind: 'line', color: '#3d8bd9', width: 4, points: [[100, 100], [200, 200]], layer: 'MARKUP', audience: 'ALL', sortKey: 1 } },
    },
    include: { drawings: true },
  });
  [mapId, drawingId] = [map.id, map.drawings[0].id];
});

afterEach(async () => {
  jest.restoreAllMocks();
  await backgroundWork.finished();
  await cleanupCampaigns([campaignId]);
});

afterAll(async () => {
  await cleanupUsers([gm.id, admin.id]);
  await prisma.$disconnect();
});

const stored = () => prisma.campaign.findUnique({
  where: { id: campaignId }, select: { ownerId: true, messages: { select: { id: true } }, maps: { select: { id: true, width: true, drawings: { select: { points: true } } } } },
});
const aMessage = (tx: Prisma.TransactionClient) => tx.$queryRaw`SELECT id FROM "Message" WHERE id = ${messageId} FOR UPDATE`;
const aDrawing = (tx: Prisma.TransactionClient) => tx.$queryRaw`SELECT id FROM "MapDrawing" WHERE id = ${drawingId} FOR UPDATE`;

interface Change { as: () => Person; lock: typeof aMessage; ask: (agent: Awaited<ReturnType<typeof signedIn>>['agent']) => PromiseLike<{ status: number; body: unknown }> }
const DELETION = { lock: aMessage, ask: (agent) => agent.delete(`/api/campaigns/${campaignId}`).send({}) } satisfies Partial<Change>;
const OWNERS: Change = { ...DELETION, as: () => gm };
const ADMINS: Change = { ...DELETION, as: () => admin };
const RESIZE: Change = { as: () => gm, lock: aDrawing, ask: (agent) => agent.put(`/api/campaigns/${campaignId}/maps/${mapId}`).send({ height: 12 }) };

const refusal = (message: string) => ({ status: 403, body: { error: 'Forbidden', message } });
const seat = () => ({ userId_campaignId: { userId: gm.id, campaignId } });
const LOSSES: Record<string, [change: Change, lose: (signOut: () => Promise<void>) => Promise<unknown>, answered: { status: number; body: unknown }]> = {
  'a deletion whose owner signed out': [OWNERS, (signOut) => signOut(), NOT_SIGNED_IN],
  'a deletion whose administrator signed out': [ADMINS, (signOut) => signOut(), NOT_SIGNED_IN],
  'a deletion whose administrator is none any more': [
    ADMINS, () => prisma.user.update({ where: { id: admin.id }, data: { platformRole: 'USER' } }), refusal('Only the campaign owner or admin can delete this campaign'),
  ],
  'a change of a map whose GM signed out': [RESIZE, (signOut) => signOut(), NOT_SIGNED_IN],
  'a change of a map whose GM is none any more': [RESIZE, () => prisma.campaignMembership.update({ where: seat(), data: { role: 'PLAYER' } }), refusal(GM_ROLE_NEEDED_MESSAGE)],
  'a change of a map whose GM has left': [RESIZE, () => prisma.campaignMembership.delete({ where: seat() }), refusal(NOT_A_MEMBER_MESSAGE)],
};

const answerWhile = async ({ as, lock, ask }: Change, meanwhile: (signOut: () => Promise<void>) => Promise<unknown>) => {
  const { agent, signOut } = await signedIn(app, as().email);
  const { status, body } = await askedWhileHeld(prisma, { lock, ask: () => ask(agent), meanwhile: () => meanwhile(signOut) });
  return { status, body };
};

it.each(Object.keys(LOSSES))('undoes %s as it waited for the last of its rows', async (what) => {
  const [change, lose, answered] = LOSSES[what];
  const before = await stored();
  expect(await answerWhile(change, lose)).toEqual(answered);
  expect(await stored()).toEqual(before);
});

it.each([['the owner’s deletion', OWNERS], ['an administrator’s deletion', ADMINS], ['a change of a map', RESIZE]])('makes %s where nothing has changed', async (_what, change) => {
  const before = await stored();
  expect((await answerWhile(change, async () => undefined)).status).toBe(200);
  expect(await stored()).not.toEqual(before);
});

it('makes the deletion of an owner who is no administrator any more', async () => {
  await prisma.campaign.update({ where: { id: campaignId }, data: { ownerId: admin.id } });
  expect((await answerWhile(ADMINS, LOSSES['a deletion whose administrator is none any more'][1])).status).toBe(200);
  expect(await stored()).toBeNull();
});

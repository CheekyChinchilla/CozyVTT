/**
 * A request whose change is saved is answered, whatever comes after it.
 *
 * What a saved change is followed by, such as the notice in the chat, waits
 * for a row of its own. The page gives a request thirty seconds, and the
 * change may have waited for most of them: a second wait after it left the
 * page saying that a change which was made had failed. The answer now goes a
 * second after the change at the latest, and what follows goes on.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-answers-'));
process.env.UPLOAD_DIR = UPLOAD_DIR;

import request from 'supertest';
import sharp from 'sharp';
import { Server } from 'socket.io';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, testEmail, TEST_PASSWORD } from '../../__tests__/helpers/db';
import * as avatars from '../../services/avatars';
import * as email from '../../services/email';
import * as vibeSave from '../../services/vibeSave';
import { backgroundWork } from '../../utils/backgroundWork';
import * as spirit from '../../websocket/handlers/spirit';
import * as wsUtils from '../../websocket/utils';

const app = createTestApp();
const agent = request.agent(app);
let gmId: string;
let campaignId: string;

/** What follows a change, held up for as long as the test likes. */
let letGo: () => void;
let held: Promise<void>;

beforeAll(async () => {
  const gm = await createTestUser({ displayName: 'Wren' });
  gmId = gm.id;
  campaignId = (await createTestCampaign(gmId, { name: 'The slow notice' })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  expect((await agent.post('/api/auth/login').send({ email: gm.email, password: TEST_PASSWORD })).status).toBe(200);
});

beforeEach(() => {
  held = new Promise((resolve) => { letGo = resolve; });
});

afterEach(async () => {
  letGo();
  await backgroundWork.finished();
  jest.restoreAllMocks();
});

afterAll(async () => {
  await prisma.asset.deleteMany({ where: { uploadedById: gmId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
});

const notice = () => {
  jest.spyOn(wsUtils, 'broadcastToCampaign').mockImplementation(() => undefined);
  return jest.spyOn(wsUtils, 'sendSystemMessage').mockImplementation(() => held);
};
const session = async () => `/api/campaigns/${campaignId}/sessions/${(await prisma.session.findFirstOrThrow({ where: { campaignId } })).id}`;
const layer = () => {
  jest.spyOn(wsUtils, 'getSocketInstance').mockReturnValue(new Server());
  return jest.spyOn(spirit, 'tellOfSpiritLayer').mockImplementation(() => held);
};
const pictures = () => jest.spyOn(avatars, 'removeAvatars').mockImplementation(async () => { await held; return 0; });

it.each<[string, () => jest.SpyInstance, () => PromiseLike<request.Response> | Promise<request.Response>]>([
  ['the start of a session', notice, () => agent.post(`/api/campaigns/${campaignId}/sessions`).send({}).timeout(2_500)],
  ['its pause', notice, async () => agent.put(`${await session()}/pause`).send({}).timeout(2_500)],
  ['its resuming', notice, () => agent.put(`/api/campaigns/${campaignId}/resume`).send({}).timeout(2_500)],
  ['its end', notice, async () => agent.put(`${await session()}/end`).send({}).timeout(2_500)],
  ['the spirit layer switched in the settings', layer, async () => agent.put(`/api/campaigns/${campaignId}`)
    .send({ spiritLayerEnabled: !(await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })).spiritLayerEnabled }).timeout(2_500)],
  ['the vibe', () => jest.spyOn(vibeSave, 'tellOfVibeSave').mockImplementation(() => held), () => agent.put(`/api/campaigns/${campaignId}/vibe`).send({ vibeSettings: { enabled: true, periods: [{ name: 'Dawn', hue: '#FFB347', filter: 'none' }] } }).timeout(2_500)],
  ['a new email address', () => {
    jest.spyOn(email, 'isSmtpConfigured').mockReturnValue(true);
    return jest.spyOn(email, 'sendEmailChangedNotice').mockImplementation(() => held);
  }, () => agent.put(`/api/users/${gmId}`).send({ email: testEmail('wren'), currentPassword: TEST_PASSWORD }).timeout(2_500)],
  ['an avatar taken away', pictures, () => agent.put(`/api/users/${gmId}`).send({ avatarUrl: null }).timeout(2_500)],
  ['a new avatar', pictures, async () => agent.post('/api/assets/upload').field('type', 'AVATAR').field('scope', 'USER')
    .attach('file', await sharp({ create: { width: 8, height: 8, channels: 3, background: '#336699' } }).png().toBuffer(), 'wren.png').timeout(2_500)],
  ['the last avatar deleted', () => jest.spyOn(avatars, 'clearAvatarIfNoneLeft').mockImplementation(() => held), async () =>
    agent.delete(`/api/assets/${(await prisma.asset.findFirstOrThrow({ where: { uploadedById: gmId, type: 'AVATAR' } })).id}`).timeout(2_500)],
])('answers %s without waiting for what follows it', async (_what, follows, send) => {
  const following = follows();
  const { status } = await send();
  expect(Math.floor(status / 100)).toBe(2);
  expect(following).toHaveBeenCalledTimes(1);
});

/**
 * Deleting a campaign can delete the files only it uses, when the person
 * deleting it asks to. Without asking, every campaign file moves to the
 * personal library of whoever uploaded it, as before.
 *
 * A file is offered only when the person deleting it could delete it in the
 * Asset Library, and only while everything that uses it goes with the
 * campaign: its maps, tokens, creatures, token templates and settings. A
 * character, a shared template, a map of another campaign, a document that
 * shows it or a share into another campaign keeps it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { restored } from '../../__tests__/helpers/restored';
import * as fileUtils from '../../utils/fileUtils';

jest.setTimeout(30000);

const app = createTestApp();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'campaign-delete-files-'));
let gmId: string;
let playerId: string;
let ownerOnlyId: string;
let gm: ReturnType<typeof request.agent>;
let player: ReturnType<typeof request.agent>;
let ownerOnly: ReturnType<typeof request.agent>;
const userIds: string[] = [];
const campaignIds: string[] = [];

/** A campaign file on disk, uploaded by `uploadedById`. */
async function file(campaignId: string, uploadedById: string, name: string, type: 'MAP' | 'TOKEN' | 'AUDIO' = 'MAP') {
  const filePath = path.join(scratch, `${name}-${campaignId}.bin`);
  fs.writeFileSync(filePath, 'x');
  return prisma.asset.create({
    data: {
      type, scope: 'CAMPAIGN', uploadedById, campaignId,
      filename: `${name}.bin`, originalName: `${name}.bin`, mimeType: 'application/octet-stream',
      fileSize: 1, filePath, name, tags: [],
    },
  });
}

const address = (id: string) => `/api/assets/maps/${id}`;

async function campaignWithGmAndPlayer(name: string) {
  const campaign = await createTestCampaign(gmId, { name: `${name} ${Date.now()}` });
  campaignIds.push(campaign.id);
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId: campaign.id, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId: campaign.id, role: 'PLAYER', characterIds: [] },
    ],
  });
  return campaign;
}

async function mapUsing(campaignId: string, assetId: string) {
  return prisma.map.create({
    data: {
      campaignId, name: 'Uses it', imageUrl: address(assetId), baseLayerUrl: address(assetId),
      width: 10, height: 10, gridSize: 50, annotations: [], tokens: [],
    },
  });
}

async function login(email: string) {
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
  return agent;
}

beforeAll(async () => {
  const stamp = Date.now();
  const [g, p, o] = await Promise.all([
    createTestUser({ email: `del-files-gm-${stamp}@test.cozyvtt.local`, displayName: 'GM' }),
    createTestUser({ email: `del-files-player-${stamp}@test.cozyvtt.local`, displayName: 'Player' }),
    createTestUser({ email: `del-files-owner-${stamp}@test.cozyvtt.local`, displayName: 'Owner' }),
  ]);
  gmId = g.id; playerId = p.id; ownerOnlyId = o.id;
  userIds.push(gmId, playerId, ownerOnlyId);
  // One at a time: the server checks only so many passwords from one address at once.
  gm = await login(g.email);
  player = await login(p.email);
  ownerOnly = await login(o.email);
});

afterAll(async () => {
  await prisma.asset.deleteMany({ where: { uploadedById: { in: userIds } } });
  await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
  await cleanupUsers(userIds);
  fs.rmSync(scratch, { recursive: true, force: true });
  await prisma.$disconnect();
});

describe('GET /api/campaigns/:campaignId/deletion-files', () => {
  it('offers the files only the campaign uses that the person deleting may delete, and counts the rest', async () => {
    const campaign = await campaignWithGmAndPlayer('Offers');
    const onItsMap = await file(campaign.id, gmId, 'on-its-map');
    const unused = await file(campaign.id, playerId, 'players-unused', 'AUDIO');
    const onACharacter = await file(campaign.id, gmId, 'on-a-character', 'TOKEN');
    const elsewhere = await file(campaign.id, gmId, 'on-another-campaigns-map');
    await mapUsing(campaign.id, onItsMap.id);
    await prisma.character.create({ data: { name: 'Keeps it', userId: playerId, campaignId: campaign.id, gameSystem: null, data: {}, tokenImageUrl: address(onACharacter.id) } });
    const other = await campaignWithGmAndPlayer('Other');
    await mapUsing(other.id, elsewhere.id);

    const res = await gm.get(`/api/campaigns/${campaign.id}/deletion-files`);
    expect(res.status).toBe(200);
    expect(res.body.files.map((f: { name: string }) => f.name).sort()).toEqual(['on-its-map', 'players-unused']);
    expect(res.body.files.find((f: { name: string }) => f.name === 'players-unused')).toEqual({ id: unused.id, name: 'players-unused', type: 'AUDIO' });
    expect(res.body.kept).toBe(2);
  });

  it('does not offer a picture a document shows, or a file shared into another campaign', async () => {
    const campaign = await campaignWithGmAndPlayer('Shown');
    const shown = await file(campaign.id, gmId, 'shown-in-a-handout');
    const shared = await file(campaign.id, gmId, 'shared-elsewhere');
    const handout = await prisma.asset.update({ where: { id: (await file(campaign.id, gmId, 'the-handout')).id }, data: { type: 'DOCUMENT', scope: 'USER', campaignId: null, picturesReadAt: new Date() } });
    await prisma.documentPicture.create({ data: { documentId: handout.id, pictureId: shown.id } });
    const other = await campaignWithGmAndPlayer('Shared into');
    await prisma.campaignDocument.create({ data: { campaignId: other.id, assetId: shared.id, linkedById: gmId } });

    const res = await gm.get(`/api/campaigns/${campaign.id}/deletion-files`);
    expect(res.body.files).toEqual([]);
    expect(res.body.kept).toBe(2);
  });

  it("does not offer a file another member uploaded to an owner who plays in the campaign and does not run it", async () => {
    const campaign = await createTestCampaign(ownerOnlyId, { name: `Owner only ${Date.now()}` });
    campaignIds.push(campaign.id);
    await prisma.campaignMembership.createMany({
      data: [
        { userId: gmId, campaignId: campaign.id, role: 'GM', characterIds: [] },
        { userId: ownerOnlyId, campaignId: campaign.id, role: 'PLAYER', characterIds: [] },
      ],
    });
    await file(campaign.id, gmId, 'the-gms');
    await file(campaign.id, ownerOnlyId, 'the-owners');

    const res = await ownerOnly.get(`/api/campaigns/${campaign.id}/deletion-files`);
    expect(res.status).toBe(200);
    expect(res.body.files.map((f: { name: string }) => f.name)).toEqual(['the-owners']);
    expect(res.body.kept).toBe(1);
  });

  it('answers only those who may delete the campaign', async () => {
    const campaign = await campaignWithGmAndPlayer('Not yours');
    expect((await player.get(`/api/campaigns/${campaign.id}/deletion-files`)).status).toBe(403);
  });
});

describe('DELETE /api/campaigns/:campaignId with deleteFiles', () => {
  it('deletes the files asked for that only the campaign uses, rows and files, and moves the rest to their uploaders', async () => {
    const campaign = await campaignWithGmAndPlayer('Deletes');
    const onItsMap = await file(campaign.id, gmId, 'gone-map');
    const unused = await file(campaign.id, playerId, 'gone-unused');
    const notAsked = await file(campaign.id, gmId, 'not-asked');
    const onACharacter = await file(campaign.id, gmId, 'kept-character', 'TOKEN');
    await mapUsing(campaign.id, onItsMap.id);
    await prisma.character.create({ data: { name: 'Keeps it', userId: playerId, campaignId: campaign.id, gameSystem: null, data: {}, tokenImageUrl: address(onACharacter.id) } });

    const res = await gm.delete(`/api/campaigns/${campaign.id}`).send({ deleteFiles: [onItsMap.id, unused.id, onACharacter.id] });
    expect(res.status).toBe(200);
    expect(res.body.deletedFiles).toBe(2);

    expect(await prisma.asset.count({ where: { id: { in: [onItsMap.id, unused.id] } } })).toBe(0);
    expect(fs.existsSync(onItsMap.filePath)).toBe(false);
    expect(fs.existsSync(unused.filePath)).toBe(false);
    for (const kept of [notAsked, onACharacter]) {
      expect(await prisma.asset.findUnique({ where: { id: kept.id }, select: { scope: true, campaignId: true, uploadedById: true } }))
        .toEqual({ scope: 'USER', campaignId: null, uploadedById: gmId });
      expect(fs.existsSync(kept.filePath)).toBe(true);
    }
  });

  it('leaves the files it has not reached when a restore replaces the database, which may name them', async () => {
    const campaign = await campaignWithGmAndPlayer('Overtaken');
    const files = [await file(campaign.id, gmId, 'first'), await file(campaign.id, gmId, 'second'), await file(campaign.id, gmId, 'third')];
    const { deleteFile } = fileUtils;
    const removed = jest.spyOn(fileUtils, 'deleteFile').mockImplementationOnce(async (filePath) => { await restored(); return deleteFile(filePath); });
    try {
      const { status, body } = await gm.delete(`/api/campaigns/${campaign.id}`).send({ deleteFiles: files.map(({ id }) => id) });
      expect({ status, deletedFiles: (body as { deletedFiles: number }).deletedFiles }).toEqual({ status: 200, deletedFiles: 1 });
      expect(files.filter(({ filePath }) => fs.existsSync(filePath))).toHaveLength(2);
    } finally {
      removed.mockRestore();
    }
  });

  it('moves every file and deletes none when nothing is asked for', async () => {
    const campaign = await campaignWithGmAndPlayer('Keeps all');
    const one = await file(campaign.id, gmId, 'kept-one');
    const res = await gm.delete(`/api/campaigns/${campaign.id}`);
    expect(res.status).toBe(200);
    expect(res.body.deletedFiles).toBe(0);
    expect(await prisma.asset.findUnique({ where: { id: one.id }, select: { scope: true } })).toEqual({ scope: 'USER' });
  });

  it("leaves a file of another campaign, or a personal one, named in deleteFiles as it is", async () => {
    const campaign = await campaignWithGmAndPlayer('Strays');
    const other = await campaignWithGmAndPlayer('Bystander');
    const theirs = await file(other.id, gmId, 'other-campaigns');
    const personal = await prisma.asset.update({ where: { id: (await file(other.id, gmId, 'personal')).id }, data: { scope: 'USER', campaignId: null } });

    const res = await gm.delete(`/api/campaigns/${campaign.id}`).send({ deleteFiles: [theirs.id, personal.id] });
    expect(res.status).toBe(200);
    expect(res.body.deletedFiles).toBe(0);
    expect(await prisma.asset.findUnique({ where: { id: theirs.id }, select: { scope: true, campaignId: true } })).toEqual({ scope: 'CAMPAIGN', campaignId: other.id });
    expect(await prisma.asset.findUnique({ where: { id: personal.id }, select: { scope: true } })).toEqual({ scope: 'USER' });
  });

  it("keeps a file a character outside the campaign came to use after the list was read", async () => {
    const campaign = await campaignWithGmAndPlayer('Late use');
    const picture = await file(campaign.id, gmId, 'used-late', 'TOKEN');
    const listed = await gm.get(`/api/campaigns/${campaign.id}/deletion-files`);
    expect(listed.body.files.map((f: { id: string }) => f.id)).toEqual([picture.id]);
    await prisma.character.create({ data: { name: 'Late', userId: playerId, campaignId: null, gameSystem: null, data: {}, tokenImageUrl: address(picture.id) } });

    const res = await gm.delete(`/api/campaigns/${campaign.id}`).send({ deleteFiles: [picture.id] });
    expect(res.status).toBe(200);
    expect(res.body.deletedFiles).toBe(0);
    expect(await prisma.asset.findUnique({ where: { id: picture.id }, select: { scope: true } })).toEqual({ scope: 'USER' });
  });

  it('refuses a deleteFiles that is not a list of ids, and deletes nothing', async () => {
    const campaign = await campaignWithGmAndPlayer('Bad body');
    for (const body of [{ deleteFiles: 'all' }, { deleteFiles: [42] }, { deleteFiles: ['not-an-id'] }]) {
      const res = await gm.delete(`/api/campaigns/${campaign.id}`).send(body);
      expect(res.status).toBe(400);
    }
    expect(await prisma.campaign.findUnique({ where: { id: campaign.id } })).not.toBeNull();
  });
});

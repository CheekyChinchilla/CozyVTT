// ============================================
// Where an asset is used
// ============================================
//
// An asset is a row and a file. Everything that shows it holds the address as
// plain text, and nothing tells those records when the asset is deleted, so a
// deleted map image or token picture is a blank on every map and sheet that
// named it. This reads the places an address can be stored so the delete route
// can say what would go blank before it happens.
//
// An address counts only when it names this asset, read the way the write
// routes read one (extractAssetId). The database search narrows the rows to
// those containing the id; an address that merely contains it, such as a
// longer id or a query string, names no asset here and is not listed.
//
// A document that can show the asset is a use too, a handout's picture
// among them: one whose text names the asset by its address (kept as each
// is written, DocumentPicture, services/sharedDocumentPictures.ts) and
// whose writer can read the asset now. A document is anyone's text, so only
// the asset's uploader's and its campaign's members' are looked at, and a
// document keeps a picture only from a delete that is not forced: deleting
// an account still takes its personal files whatever documents name them
// (findUses).

import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { ASSET_ADDRESS, extractAssetId } from '../utils/asset-urls';
import { readJsonObject, readTokens } from '../utils/prisma-json';
import { fewAtATime } from '../utils/rowsAtOnce';
import { mapsWithTokensNaming, tokensControlledBy } from '../utils/tokensInBrief';
import { vibePeriodAudioAssetId } from '../utils/vibeAudio';
import { readSomeUnreadDocuments } from './sharedDocumentPictures';
import { canReadAsset } from './permissions';

export type AssetUseKind =
  | 'map'
  | 'token'
  | 'character'
  | 'characterTemplate'
  | 'creature'
  | 'tokenTemplate'
  | 'campaignSetting'
  | 'vibePeriod'
  | 'document';

/** One thing that uses an asset. `count` is how many were merged into the entry: a map's tokens, and 1 of anything else. */
export interface AssetUse {
  kind: AssetUseKind;
  name: string | null;
  campaignId: string | null;
  campaignName: string | null;
  count: number;
}

/**
 * What a caller is told where nothing they may see uses the asset and
 * something else does: that alone. Not what it is or how many there are, or
 * a player would learn of a creature the GM is keeping from them.
 */
export const USED_OUT_OF_SIGHT = { kind: null, name: null, campaignId: null, campaignName: null, count: null } as const;

/** A use, and who owns it. */
export interface FoundUse extends AssetUse {
  /** The user who owns the record, for the ones a player owns (a character). */
  ownerId: string | null;
  /** Visible to every signed-in user, as a shared character template is. */
  public: boolean;
}

/** The most entries a refusal lists. Past this, the rest are only counted. */
export const MAX_LISTED_USES = 100;

/** Whose uses are looked for: a user's own, and those of the campaigns they run. */
interface UsesOf {
  userId: string;
  runs: readonly string[];
}

/**
 * The maps a player is at the table of, with their own tokens there that
 * have the picture and are shown. Every such map is read, whatever is on it,
 * so that asking takes the same time whether or not another token there has it.
 */
async function theirTokensOnTables(assetId: string, userId: string): Promise<FoundUse[]> {
  const plays = await prisma.campaignMembership.findMany({
    where: { userId, role: 'PLAYER' }, select: { campaign: { select: { name: true, currentMapId: true } } },
  });
  const tables = new Map(plays.flatMap(({ campaign }) => (campaign.currentMapId ? [[campaign.currentMapId, campaign.name] as const] : [])));
  const uses: FoundUse[] = [];
  for await (const m of tokensControlledBy([userId], [...tables.keys()])) {
    const count = readTokens(m.tokens).filter((t) => t.visible && extractAssetId(t.imageUrl) === assetId).length;
    if (count > 0) uses.push({ kind: 'token', name: m.name, campaignId: m.campaignId, campaignName: tables.get(m.id) ?? null, count, ownerId: userId, public: false });
  }
  return uses;
}

/** A use of the asset as sound: the track a campaign is playing, or one of its periods'. */
type SoundUse = Pick<FoundUse, 'kind' | 'name' | 'campaignId' | 'campaignName'>;

/**
 * The track a campaign is playing, and the tracks its time-of-day periods play
 * when the GM switches to them, inside its vibe settings. Those hold whatever
 * else a program put there, so only these parts of them are read.
 */
async function soundUses(assetId: string, db: Prisma.TransactionClient, of?: UsesOf): Promise<SoundUse[]> {
  const campaigns = await db.campaign.findMany({
    where: {
      ...(of ? { id: { in: [...of.runs] } } : {}),
      OR: [
        { vibeSettings: { path: ['atmosphereAudio', 'assetId'], equals: assetId } },
        { vibeSettings: { path: ['periods'], array_contains: [{ audio: assetId }] } },
      ],
    },
    select: { id: true },
  });
  const uses: SoundUse[] = [];
  for await (const c of fewAtATime(campaigns.map(({ id }) => id), (batch) => db.$queryRaw<Array<{ id: string; name: string; track: Prisma.JsonValue; periods: Prisma.JsonValue }>>`
    SELECT c.id, c.name, c."vibeSettings"->'atmosphereAudio'->'assetId' AS track, (
      SELECT jsonb_agg(jsonb_build_object('name', p.entry->'name', 'audio', p.entry->'audio') ORDER BY p.at)
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c."vibeSettings"->'periods') = 'array' THEN c."vibeSettings"->'periods' ELSE '[]'::jsonb END)
        WITH ORDINALITY AS p(entry, at)
      WHERE p.entry->>'audio' = ${assetId}
    ) AS periods
    FROM "Campaign" c WHERE c.id = ANY(${batch}::text[])`)) {
    const inCampaign = { campaignId: c.id, campaignName: c.name };
    if (c.track === assetId) uses.push({ kind: 'campaignSetting', name: c.name, ...inCampaign });
    // A period's sound counts only as the vibe switch reads it.
    for (const period of Array.isArray(c.periods) ? c.periods : []) {
      const { name, audio } = readJsonObject(period) ?? {};
      if (vibePeriodAudioAssetId(audio) === assetId) uses.push({ kind: 'vibePeriod', name: typeof name === 'string' ? name : null, ...inCampaign });
    }
  }
  return uses;
}

/** The maps with a token that has the picture, each with how many do. */
async function tokenUses(assetId: string, db: Prisma.TransactionClient, of?: UsesOf): Promise<FoundUse[]> {
  const uses: FoundUse[] = [];
  for await (const { name, campaignId, campaignName, controllers } of mapsWithTokensNaming(assetId, db, of?.runs)) {
    uses.push({ kind: 'token', name, campaignId, campaignName, count: controllers.length, ownerId: null, public: false });
  }
  return uses;
}

/**
 * Every record that stores an address naming `assetId`, read through `db`
 * (a transaction's client, when the caller decides inside one), with who owns
 * each: for what a caller is shown (assetUsageFor), and for what becomes of a
 * deleted account's personal file (services/accountDeletion). Given `of`,
 * only that user's characters, the campaigns they run and the shared
 * character templates are read.
 */
export async function findUses(assetId: string, db: Prisma.TransactionClient = prisma, of?: UsesOf): Promise<FoundUse[]> {
  const names = (address: string | null | undefined): boolean => extractAssetId(address) === assetId;
  const mentions = { contains: assetId };
  const inTheirs = of ? { campaignId: { in: [...of.runs] } } : {};

  const [maps, onTokens, characters, characterTemplates, creatures, tokenTemplates, sounds] =
    await Promise.all([
      db.map.findMany({
        where: { ...inTheirs, OR: [{ imageUrl: mentions }, { baseLayerUrl: mentions }, { spiritLayerUrl: mentions }] },
        select: {
          id: true, name: true, campaignId: true, imageUrl: true, baseLayerUrl: true, spiritLayerUrl: true,
          campaign: { select: { name: true } },
        },
      }),
      tokenUses(assetId, db, of),
      db.character.findMany({
        where: { tokenImageUrl: mentions, ...(of ? { OR: [{ userId: of.userId }, inTheirs] } : {}) },
        select: { name: true, userId: true, campaignId: true, tokenImageUrl: true, campaign: { select: { name: true } } },
      }),
      db.characterTemplate.findMany({
        where: { tokenImageUrl: mentions },
        select: { name: true, tokenImageUrl: true },
      }),
      db.creatureTemplate.findMany({
        where: { ...inTheirs, imageUrl: mentions },
        select: { name: true, campaignId: true, imageUrl: true, campaign: { select: { name: true } } },
      }),
      db.tokenTemplate.findMany({
        where: { ...inTheirs, imageUrl: mentions },
        select: { name: true, campaignId: true, imageUrl: true, campaign: { select: { name: true } } },
      }),
      soundUses(assetId, db, of),
    ]);

  const uses: FoundUse[] = [];
  const found = (use: Omit<FoundUse, 'count' | 'ownerId' | 'public'> & Partial<Pick<FoundUse, 'ownerId' | 'public'>>) =>
    uses.push({ count: 1, ownerId: null, public: false, ...use });

  for (const m of maps) {
    if (names(m.imageUrl) || names(m.baseLayerUrl) || names(m.spiritLayerUrl)) {
      found({ kind: 'map', name: m.name, campaignId: m.campaignId, campaignName: m.campaign.name });
    }
  }

  uses.push(...onTokens);

  for (const c of characters) {
    if (names(c.tokenImageUrl)) {
      found({
        kind: 'character', name: c.name, campaignId: c.campaignId, campaignName: c.campaign?.name ?? null,
        ownerId: c.userId,
      });
    }
  }

  // Every template is browsable by every signed-in user, so its name is no secret.
  for (const t of characterTemplates) {
    if (names(t.tokenImageUrl)) {
      found({ kind: 'characterTemplate', name: t.name, campaignId: null, campaignName: null, public: true });
    }
  }

  for (const c of creatures) {
    if (names(c.imageUrl)) {
      found({ kind: 'creature', name: c.name, campaignId: c.campaignId, campaignName: c.campaign?.name ?? null });
    }
  }

  for (const t of tokenTemplates) {
    if (names(t.imageUrl)) {
      found({ kind: 'tokenTemplate', name: t.name, campaignId: t.campaignId, campaignName: t.campaign.name });
    }
  }

  for (const use of sounds) found(use);

  return uses;
}

/** SQL for the id an address names, where it names an asset at all: what extractAssetId reads of it. */
const idNamedBy = (address: Prisma.Sql) => Prisma.sql`COALESCE(substring(${address} FROM ${ASSET_ADDRESS}::text), ${address})`;

/**
 * Those of the assets that something uses which is not deleted with the
 * campaign, read through `db`: of what findUses finds, a character, a
 * character template and whatever is no part of this campaign; and a document
 * that shows it, or a share into another campaign.
 *
 * One statement however many assets are asked about, since the deletion of a
 * campaign asks it with the campaign's row held.
 */
export async function usedOutsideCampaign(campaignId: string, assetIds: readonly string[], db: Prisma.TransactionClient = prisma): Promise<Set<string>> {
  // Only an address that names an asset counts, and an id of another form is in none.
  const ids = assetIds.filter((id) => extractAssetId(id) === id);
  if (ids.length === 0) return new Set();
  const listIn = (value: Prisma.Sql) => Prisma.sql`CASE WHEN jsonb_typeof(${value}) = 'array' THEN ${value} ELSE '[]'::jsonb END`;
  const used = await db.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT used.id FROM (
      SELECT ${idNamedBy(Prisma.sql`picture.address`)} AS id
      FROM "Map" m CROSS JOIN LATERAL (VALUES (m."imageUrl"), (m."baseLayerUrl"), (m."spiritLayerUrl")) AS picture(address)
      WHERE m."campaignId" <> ${campaignId}
      UNION ALL
      SELECT ${idNamedBy(Prisma.sql`(t.entry->>'imageUrl')`)}
      FROM "Map" m CROSS JOIN LATERAL jsonb_array_elements(${listIn(Prisma.sql`m.tokens`)}) AS t(entry)
      WHERE m."campaignId" <> ${campaignId} AND jsonb_typeof(t.entry) = 'object'
      UNION ALL
      SELECT ${idNamedBy(Prisma.sql`c."tokenImageUrl"`)} FROM "Character" c
      UNION ALL
      SELECT ${idNamedBy(Prisma.sql`c."tokenImageUrl"`)} FROM "CharacterTemplate" c
      UNION ALL
      SELECT ${idNamedBy(Prisma.sql`c."imageUrl"`)} FROM "CreatureTemplate" c WHERE c."campaignId" IS DISTINCT FROM ${campaignId}
      UNION ALL
      SELECT ${idNamedBy(Prisma.sql`t."imageUrl"`)} FROM "TokenTemplate" t WHERE t."campaignId" <> ${campaignId}
      UNION ALL
      SELECT c."vibeSettings"->'atmosphereAudio'->>'assetId' FROM "Campaign" c WHERE c.id <> ${campaignId}
      UNION ALL
      SELECT p.entry->>'audio'
      FROM "Campaign" c CROSS JOIN LATERAL jsonb_array_elements(${listIn(Prisma.sql`c."vibeSettings"->'periods'`)}) AS p(entry)
      WHERE c.id <> ${campaignId}
      UNION ALL
      SELECT d."pictureId" FROM "DocumentPicture" d
      UNION ALL
      SELECT d."assetId" FROM "CampaignDocument" d WHERE d."campaignId" <> ${campaignId}
    ) AS used
    WHERE used.id = ANY(${ids}::text[])`;
  return new Set(used.map(({ id }) => id));
}

/** What a caller is shown of the uses of an asset. */
export interface AssetUsageView {
  usage: AssetUse[];
  /** Entries past the listing cap, not shown. */
  omitted: number;
  /** Whether any is their own, or of a campaign they run. */
  theirs: boolean;
}

/**
 * The documents that name an asset and were written by its uploader or a
 * member of its campaign, the only ones that can count as showing it. Each
 * statement reads one table, as for documentsShowing below.
 */
export async function documentsThatMayShow(
  asset: { id: string; uploadedById: string | null; campaignId: string | null },
  db: Prisma.TransactionClient = prisma,
): Promise<Array<{ id: string; name: string; scope: string; campaignId: string | null; uploadedById: string | null }>> {
  const members = asset.campaignId
    ? (await db.campaignMembership.findMany({ where: { campaignId: asset.campaignId }, select: { userId: true } })).map((m) => m.userId)
    : [];
  const looked = [...new Set([...(asset.uploadedById ? [asset.uploadedById] : []), ...members])];
  if (looked.length === 0) return [];
  const naming = await db.documentPicture.findMany({ where: { pictureId: asset.id }, select: { documentId: true } });
  if (naming.length === 0) return [];
  return db.asset.findMany({
    where: { id: { in: naming.map((row) => row.documentId) }, type: 'DOCUMENT', uploadedById: { in: looked } },
    select: { id: true, name: true, scope: true, campaignId: true, uploadedById: true },
  });
}

/**
 * The documents that can show an asset: of those written by the asset's
 * uploader and its campaign's members and naming it, the ones whose writer
 * can read the asset now (canReadAsset, once for each writer). That holds
 * every handout the handout grant counts for the asset's campaign, since
 * they are its current GM's, who reads every asset of it; and the GM's own
 * notes; and a player's note naming a picture they are shown. A stranger's
 * document, or a player's note naming a map picture their table has left,
 * shows nothing, and does not count.
 *
 * Each statement reads one table, so no plan the database picks from its
 * statistics can turn it into a read of every document's pictures.
 */
async function documentsShowing(assetId: string): Promise<Array<{ id: string; name: string; scope: string; campaignId: string | null; uploadedById: string }>> {
  const asset = await prisma.asset.findUnique({
    where: { id: assetId },
    select: { id: true, type: true, scope: true, uploadedById: true, campaignId: true },
  });
  if (!asset) return [];
  const docs = await documentsThatMayShow(asset);
  if (docs.length === 0) return [];
  const writers = await prisma.user.findMany({
    where: { id: { in: [...new Set(docs.flatMap((doc) => (doc.uploadedById ? [doc.uploadedById] : [])))] } },
    select: { id: true, platformRole: true },
  });
  const seeing = new Set((await Promise.all(writers.map(async (u) => ((await canReadAsset(asset, u.id, u.platformRole === 'ADMIN')) ? u.id : null))))
    .flatMap((id) => (id ? [id] : [])));
  return docs.flatMap((doc) => (doc.uploadedById && seeing.has(doc.uploadedById) ? [{ ...doc, uploadedById: doc.uploadedById }] : []));
}

/**
 * The documents that can show an asset (documentsShowing) and the caller may
 * see: their own, a global one, or one of a campaign they run, written in it
 * or shared with it, at most MAX_LISTED_USES of those, by name; the rest only
 * counted. Read from what each document names, never its file.
 */
async function documentUses(
  assetId: string,
  viewer: { userId: string; isAdmin: boolean },
  runs: ReadonlySet<string>
): Promise<{ named: AssetUse[]; notListed: number; theirs: boolean }> {
  const showing = await documentsShowing(assetId);
  if (showing.length === 0) return { named: [], notListed: 0, theirs: false };
  const linkedToRun = viewer.isAdmin || runs.size === 0 ? new Set<string>() : new Set((await prisma.campaignDocument.findMany({
    where: { assetId: { in: showing.map((doc) => doc.id) }, campaignId: { in: [...runs] } },
    select: { assetId: true },
  })).map((link) => link.assetId));
  const mayName = showing
    .filter((doc) => viewer.isAdmin || doc.uploadedById === viewer.userId || doc.scope === 'GLOBAL'
      || (doc.scope === 'CAMPAIGN' && doc.campaignId !== null && runs.has(doc.campaignId)) || linkedToRun.has(doc.id))
    .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  const listed = mayName.slice(0, MAX_LISTED_USES);
  const campaignIds = [...new Set(listed.flatMap((doc) => (doc.scope === 'CAMPAIGN' && doc.campaignId ? [doc.campaignId] : [])))];
  const campaignNames = new Map(campaignIds.length === 0 ? [] : (await prisma.campaign.findMany({
    where: { id: { in: campaignIds } }, select: { id: true, name: true },
  })).map((c) => [c.id, c.name]));
  const named = listed.map((doc): AssetUse => {
    const ofCampaign = doc.scope === 'CAMPAIGN' && doc.campaignId !== null;
    return {
      kind: 'document', name: doc.name, count: 1,
      campaignId: ofCampaign ? doc.campaignId : null,
      campaignName: ofCampaign && doc.campaignId ? campaignNames.get(doc.campaignId) ?? null : null,
    };
  });
  return {
    named,
    notListed: mayName.length - listed.length,
    theirs: mayName.some((doc) => viewer.isAdmin || doc.scope !== 'GLOBAL' || doc.uploadedById === viewer.userId),
  };
}

/**
 * The places an asset is used that the caller may see, each by name.
 *
 * An admin sees everything. Anyone else sees what is in a campaign they run,
 * their own characters, their own shown tokens on the map their table is on,
 * the shared character templates, and the documents documentUses gives them.
 * Nothing else is read, so neither the answer nor the time it takes says that
 * the asset is used somewhere they may not see: a player could ask over and
 * over whether the GM has given it to a creature they are not sent.
 */
export async function assetUsageFor(
  assetId: string,
  viewer: { userId: string; isAdmin: boolean }
): Promise<AssetUsageView> {
  const gmOf = viewer.isAdmin ? [] : await prisma.campaignMembership.findMany({
    where: { userId: viewer.userId, role: 'GM' },
    select: { campaignId: true },
  });
  const runs = gmOf.map((m) => m.campaignId);
  // What the documents from before name is read first, a few at a time:
  // the caller's own, then those of the campaigns they run, then any other.
  await readSomeUnreadDocuments({ ownerId: viewer.userId, campaignIds: runs, othersToo: true });
  const [found, tokens, documents] = await Promise.all([
    findUses(assetId, prisma, viewer.isAdmin ? undefined : { userId: viewer.userId, runs }),
    viewer.isAdmin ? [] : theirTokensOnTables(assetId, viewer.userId),
    documentUses(assetId, viewer, new Set(runs)),
  ]);
  const uses = [...found, ...tokens];
  const all = [
    ...uses.map(({ kind, name, campaignId, campaignName, count }): AssetUse => ({ kind, name, campaignId, campaignName, count })),
    ...documents.named,
  ];
  return {
    usage: all.slice(0, MAX_LISTED_USES),
    omitted: Math.max(0, all.length - MAX_LISTED_USES) + documents.notListed,
    theirs: uses.some((use) => !use.public) || documents.theirs,
  };
}

/** Whether anything uses the asset at all, a document that can show it included. */
export async function isUsedAnywhere(assetId: string): Promise<boolean> {
  return (await isAssetInUse(assetId)) || (await documentsShowing(assetId)).length > 0;
}

/**
 * Whether anything stores an address naming the asset: the places
 * `assetUsageFor` lists, but the documents, which keep a file only from a
 * delete that asks.
 */
export async function isAssetInUse(assetId: string): Promise<boolean> {
  return (await findUses(assetId)).length > 0;
}

/**
 * Whether a character template uses the asset. Each is offered to everyone on
 * the instance, so anyone may know of it.
 */
export async function usedByATemplate(assetId: string, db: Prisma.TransactionClient = prisma): Promise<boolean> {
  const templates = await db.characterTemplate.findMany({ where: { tokenImageUrl: { contains: assetId } }, select: { tokenImageUrl: true } });
  return templates.some((t) => extractAssetId(t.tokenImageUrl) === assetId);
}

/**
 * Whether anything but `userId`'s own things and a character template uses
 * the asset: anything findUses finds other than their characters, a token on
 * a map that they do not control, or a document that can show it
 * (documentsShowing) written by someone else. Their own characters, the
 * tokens they control and their own documents are theirs to lose.
 */
export async function usedByOthersThan(assetId: string, userId: string): Promise<boolean> {
  const uses = await findUses(assetId);
  if (uses.some((use) => use.kind !== 'token' && use.kind !== 'characterTemplate' && !(use.kind === 'character' && use.ownerId === userId))) return true;
  if (uses.some((use) => use.kind === 'token')) {
    for await (const { controllers } of mapsWithTokensNaming(assetId)) if (controllers.some((controlledBy) => controlledBy !== userId)) return true;
  }
  return (await documentsShowing(assetId)).some((doc) => doc.uploadedById !== userId);
}

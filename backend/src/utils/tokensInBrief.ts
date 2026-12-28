// ============================================
// What is asked of many maps' tokens, a few maps at a time
//
// A map's tokens are one JSON column, notes and stat blocks included, and may
// run to megabytes. A question about the tokens of every map of a campaign,
// or of the instance, is answered from two or three small fields of each, so
// the database takes those out of the column, and only a few maps' are held
// at once.
// ============================================

import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { escapeLikePattern } from './likePattern';
import { extractAssetId } from './asset-urls';
import { tokenPictures } from './prisma-json';
import { fewAtATime } from './rowsAtOnce';
import type { Token } from '../websocket/shared';

/** A field of a token that is small whatever the token holds. */
type SmallField = Extract<keyof Token, 'id' | 'position' | 'imageUrl' | 'controlledBy' | 'layer' | 'visible'>;

/**
 * SQL for the stored tokens of the map `m` that `which` holds of, in their
 * order, each with `fields` alone and null for one it lacks: a list as
 * readTokens and tokenPictures take it. `which` asks of `t.entry`, one entry.
 */
function tokensInBrief(fields: readonly SmallField[], which: Prisma.Sql): Prisma.Sql {
  const taken = Prisma.join(fields.map((field) => Prisma.sql`${field}::text, t.entry->${field}::text`));
  return Prisma.sql`COALESCE((
    SELECT jsonb_agg(jsonb_build_object(${taken}) ORDER BY t.at)
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(m.tokens) = 'array' THEN m.tokens ELSE '[]'::jsonb END) WITH ORDINALITY AS t(entry, at)
    WHERE jsonb_typeof(t.entry) = 'object' AND ${which}
  ), '[]'::jsonb)`;
}

/** A map with tokens whose picture is the asset asked about, and who controls each of those. */
export interface MapNaming {
  name: string;
  campaignId: string;
  campaignName: string;
  /** Of each such token, in their order, whatever is stored as its controller. */
  controllers: unknown[];
}

/**
 * The maps that have a token with the asset for its picture: of every
 * campaign, or of those in `of`. An address that only contains the id names
 * another asset or none, so each is read as the write routes read it.
 */
export async function* mapsWithTokensNaming(assetId: string, db: Prisma.TransactionClient = prisma, of?: readonly string[]): AsyncGenerator<MapNaming> {
  const mention = `%${escapeLikePattern(assetId)}%`;
  const inThose = of ? Prisma.sql`AND m."campaignId" = ANY(${[...of]}::text[])` : Prisma.empty;
  const ids = of?.length === 0 ? [] : await db.$queryRaw<{ id: string }[]>`SELECT m.id FROM "Map" m WHERE m.tokens::text LIKE ${mention} ${inThose}`;
  const maps = fewAtATime(ids.map(({ id }) => id), (batch) => db.$queryRaw<Array<Omit<MapNaming, 'controllers'> & { tokens: Prisma.JsonValue }>>`
    SELECT m.name, m."campaignId", c.name AS "campaignName",
      ${tokensInBrief(['imageUrl', 'controlledBy'], Prisma.sql`t.entry->>'imageUrl' LIKE ${mention}`)} AS tokens
    FROM "Map" m JOIN "Campaign" c ON c.id = m."campaignId"
    WHERE m.id = ANY(${batch}::text[])`);
  for await (const { tokens, ...map } of maps) {
    const controllers = tokenPictures(tokens).filter((t) => extractAssetId(t.imageUrl) === assetId).map((t) => t.controlledBy);
    if (controllers.length > 0) yield { ...map, controllers };
  }
}

/** A map with the tokens `userIds` control on it, for readTokens to read: where each is, its picture, its plane and whether it is shown. */
export interface OwnTokens {
  id: string;
  name: string;
  campaignId: string;
  tokens: Prisma.JsonValue;
}

/**
 * The tokens `userIds` control on each of the maps, and nothing of any other:
 * every map asked of is read, whatever is on it, so how long it takes tells
 * whoever asks of their own nothing of the rest.
 */
export function tokensControlledBy(userIds: readonly string[], mapIds: readonly string[]): AsyncGenerator<OwnTokens> {
  return fewAtATime(mapIds, (batch) => prisma.$queryRaw<OwnTokens[]>`
    SELECT m.id, m.name, m."campaignId",
      ${tokensInBrief(['id', 'position', 'imageUrl', 'controlledBy', 'layer', 'visible'], Prisma.sql`t.entry->>'controlledBy' = ANY(${[...userIds]}::text[])`)} AS tokens
    FROM "Map" m WHERE m.id = ANY(${batch}::text[])`);
}

/**
 * Migration Script: Normalize Asset URLs
 *
 * This script updates all asset URL fields in the database to use the full path format:
 * - Maps: imageUrl, baseLayerUrl, spiritLayerUrl
 * - Tokens: imageUrl (in map.tokens JSON array)
 * - Characters: tokenImageUrl
 *
 * UUIDs will be converted to: /api/assets/{type}/{uuid}
 * Full paths will be left unchanged.
 *
 * Run with: npx ts-node src/scripts/migrate-asset-urls.ts
 */

// Loads backend/.env, which the database client does not read itself.
import 'dotenv/config';
import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { normalizeAssetUrl } from '../utils/asset-urls';
import { withMapsLocked } from '../utils/mapTokens';
import { changeTokens, toJson } from '../utils/prisma-json';

/** Give the tokens' pictures on the maps `where` picks, or on every map, their full path. Answers how many it changed. */
export async function migrateTokenAssetUrls(where: Prisma.MapWhereInput = {}): Promise<number> {
  const mapsWithTokens = await prisma.map.findMany({
    where: { ...where, tokens: { not: [] } },
    orderBy: { id: 'asc' },
    select: { id: true, name: true },
  });

  let tokensUpdated = 0;
  for (const { id, name } of mapsWithTokens) {
    // Read and written with the map's lock held, as every change of its
    // tokens is: a token moved at the table meanwhile keeps its place.
    // Asks nobody: this is run by hand on the server.
    tokensUpdated += await withMapsLocked([id], async (tx) => {
      const map = await tx.map.findUnique({ where: { id }, select: { tokens: true } });
      if (!map) return 0;
      let changed = 0;
      const updatedTokens = changeTokens(map.tokens, (token) => {
        // A stored picture that is not text is left as it is.
        if (typeof token.imageUrl !== 'string' || !token.imageUrl || token.imageUrl.startsWith('/api/')) return token;
        const normalizedUrl = normalizeAssetUrl(token.imageUrl, 'tokens');
        console.log(`  ✅ Updated token "${token.name}" on map "${name}"`);
        console.log(`     imageUrl: ${token.imageUrl} → ${normalizedUrl}`);
        changed++;
        return { ...token, imageUrl: normalizedUrl ?? token.imageUrl };
      });
      if (changed > 0) await tx.map.update({ where: { id }, data: { tokens: toJson(updatedTokens) } });
      return changed;
    });
  }
  return tokensUpdated;
}

async function migrateAssetUrls() {
  console.log('🔄 Starting asset URL migration...\n');

  try {
    // ============================================
    // 1. Migrate Maps
    // ============================================
    console.log('📍 Migrating map asset URLs...');
    const maps = await prisma.map.findMany({ orderBy: { id: 'asc' } });

    let mapsUpdated = 0;
    for (const map of maps) {
      const needsUpdate =
        (map.imageUrl && !map.imageUrl.startsWith('/api/')) ||
        (map.baseLayerUrl && !map.baseLayerUrl.startsWith('/api/')) ||
        (map.spiritLayerUrl && !map.spiritLayerUrl.startsWith('/api/'));

      if (needsUpdate) {
        const normalizedImageUrl = normalizeAssetUrl(map.imageUrl, 'maps') || undefined;
        const normalizedBaseLayerUrl = normalizeAssetUrl(map.baseLayerUrl, 'maps') || undefined;
        const normalizedSpiritLayerUrl = map.spiritLayerUrl
          ? normalizeAssetUrl(map.spiritLayerUrl, 'maps') || undefined
          : undefined;

        await prisma.map.update({
          where: { id: map.id },
          data: {
            ...(normalizedImageUrl && { imageUrl: normalizedImageUrl }),
            ...(normalizedBaseLayerUrl && { baseLayerUrl: normalizedBaseLayerUrl }),
            ...(normalizedSpiritLayerUrl && { spiritLayerUrl: normalizedSpiritLayerUrl }),
          },
        });

        console.log(`  ✅ Updated map "${map.name}" (${map.id})`);
        console.log(`     imageUrl: ${map.imageUrl} → ${normalizedImageUrl}`);
        mapsUpdated++;
      }
    }
    console.log(`✅ Maps migrated: ${mapsUpdated}/${maps.length}\n`);

    // ============================================
    // 2. Migrate Tokens (in map.tokens JSON array)
    // ============================================
    console.log('🎭 Migrating token asset URLs...');
    const tokensUpdated = await migrateTokenAssetUrls();
    console.log(`✅ Tokens migrated: ${tokensUpdated}\n`);

    // ============================================
    // 3. Migrate Characters
    // ============================================
    console.log('🧙 Migrating character asset URLs...');
    const characters = await prisma.character.findMany({
      where: {
        tokenImageUrl: {
          not: null
        }
      },
      orderBy: { id: 'asc' },
    });

    let charactersUpdated = 0;
    for (const character of characters) {
      if (character.tokenImageUrl && !character.tokenImageUrl.startsWith('/api/')) {
        const normalizedUrl = normalizeAssetUrl(character.tokenImageUrl, 'tokens');

        await prisma.character.update({
          where: { id: character.id },
          data: { tokenImageUrl: normalizedUrl },
        });

        console.log(`  ✅ Updated character "${character.name}" (${character.id})`);
        console.log(`     tokenImageUrl: ${character.tokenImageUrl} → ${normalizedUrl}`);
        charactersUpdated++;
      }
    }
    console.log(`✅ Characters migrated: ${charactersUpdated}/${characters.length}\n`);

    // ============================================
    // Summary
    // ============================================
    console.log('📊 Migration Summary:');
    console.log(`   Maps updated: ${mapsUpdated}`);
    console.log(`   Tokens updated: ${tokensUpdated}`);
    console.log(`   Characters updated: ${charactersUpdated}`);
    console.log('\n✅ Asset URL migration completed successfully!');

  } catch (error) {
    console.error('❌ Migration failed:', error);
    throw error;
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  migrateAssetUrls()
    .then(() => {
      console.log('\n👍 All done!');
      process.exit(0);
    })
    .catch((error) => {
      console.error('\n❌ Migration failed:', error);
      process.exit(1);
    });
}

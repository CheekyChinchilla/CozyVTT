-- Takes a database back from the migration that made the game systems rows
-- (20261113200959_add_installed_game_systems) to the layout the version
-- before it reads. backend/DATABASE_MIGRATIONS.md says when to run it and how.
--
-- It needs every game system package removed first, and stops without
-- changing anything if one is installed. Every campaign, character, template
-- and creature keeps its game system. It drops the target and outcome of
-- rolls (the rolls stay) and brings the timezone setting back as UTC.
-- It runs as one transaction: a failure leaves the database as it was.

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "InstalledGameSystem" WHERE NOT "builtIn") THEN
    RAISE EXCEPTION 'A game system package is still installed. Remove each one from the Admin Panel first. Nothing was changed.';
  END IF;
  IF EXISTS (SELECT 1 FROM "Campaign" WHERE "gameSystem" NOT IN ('FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100'))
    OR EXISTS (SELECT 1 FROM "Character" WHERE "gameSystem" NOT IN ('FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100'))
    OR EXISTS (SELECT 1 FROM "CharacterTemplate" WHERE "gameSystem" NOT IN ('FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100'))
    OR EXISTS (SELECT 1 FROM "CreatureTemplate" WHERE "gameSystem" NOT IN ('FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100')) THEN
    RAISE EXCEPTION 'A row names a game system that is not one of the three. Nothing was changed.';
  END IF;
END $$;

ALTER TABLE "Campaign" DROP CONSTRAINT "Campaign_gameSystem_fkey";
ALTER TABLE "Character" DROP CONSTRAINT "Character_gameSystem_fkey";
ALTER TABLE "CharacterTemplate" DROP CONSTRAINT "CharacterTemplate_gameSystem_fkey";
ALTER TABLE "CreatureTemplate" DROP CONSTRAINT "CreatureTemplate_gameSystem_fkey";

CREATE TYPE "GameSystem" AS ENUM ('FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100');
ALTER TABLE "Campaign" ALTER COLUMN "gameSystem" TYPE "GameSystem" USING ("gameSystem"::"GameSystem");
ALTER TABLE "Character" ALTER COLUMN "gameSystem" TYPE "GameSystem" USING ("gameSystem"::"GameSystem");
ALTER TABLE "CharacterTemplate" ALTER COLUMN "gameSystem" TYPE "GameSystem" USING ("gameSystem"::"GameSystem");
ALTER TABLE "CreatureTemplate" ALTER COLUMN "gameSystem" TYPE "GameSystem" USING ("gameSystem"::"GameSystem");

DROP INDEX "Campaign_gameSystem_idx";
DROP TABLE "InstalledGameSystem";

ALTER TABLE "DiceRoll" DROP COLUMN "target", DROP COLUMN "outcome";

DROP INDEX "Message_userId_idx";
DROP INDEX "Message_recipientId_idx";
DROP INDEX "DiceRoll_userId_idx";
DROP INDEX "MapExploration_userId_idx";
DROP INDEX "MapDrawing_authorId_idx";
DROP INDEX "CreatureFavorite_creatureId_idx";
DROP INDEX "PersonalNote_campaignId_idx";
DROP INDEX "DiceMacro_campaignId_idx";
DROP INDEX "CampaignInvitation_campaignId_idx";
CREATE INDEX "User_email_idx" ON "User"("email");
CREATE INDEX "PasswordResetToken_token_idx" ON "PasswordResetToken"("token");

ALTER TABLE "SystemSettings" ADD COLUMN "timezone" TEXT NOT NULL DEFAULT 'UTC';

-- So that 1.7.0 finds only migrations it has, and a later upgrade runs this one again.
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261113200959_add_installed_game_systems';

COMMIT;

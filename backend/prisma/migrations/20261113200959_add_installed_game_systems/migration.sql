-- Game systems become rows.
--
-- InstalledGameSystem holds a row for each game system CozyVTT ships, and
-- later one for each package an administrator imports. The game system of a
-- campaign, a character, a character template and a creature becomes text
-- that refers to a row of it; every stored value stays as it is. The
-- GameSystem type is dropped once no column uses it. DiceRoll gains the
-- target a roll was made against and how it was judged.
--
-- Also here: the indexes for foreign keys that no index started with, the two
-- indexes that repeated a unique index, and SystemSettings.timezone, which
-- nothing has read since setup stopped asking for it.
--
-- No row is deleted and no JSON value is read or changed. Each step looks
-- before it changes anything, so a second run changes nothing. Every step is
-- in one DO block, which the database runs as a single statement: when any
-- part fails, none of it stays, and the migration can be run again from its
-- beginning once the cause is removed.

DO $$
DECLARE
  known text[] := ARRAY['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100'];
  t text;
  n bigint;
  found text := '';
BEGIN
  -- 1. Stop before anything changes if a row names a game system that is
  --    neither one of the three nor, on a second run, a row of the table.
  IF to_regclass('"InstalledGameSystem"') IS NOT NULL THEN
    EXECUTE 'SELECT $1 || coalesce(array_agg("id"), ARRAY[]::text[]) FROM "InstalledGameSystem"'
      INTO known USING known;
  END IF;
  FOREACH t IN ARRAY ARRAY['Campaign', 'Character', 'CharacterTemplate', 'CreatureTemplate'] LOOP
    EXECUTE format(
      'SELECT count(*) FROM %I WHERE "gameSystem" IS NOT NULL AND NOT ("gameSystem"::text = ANY ($1))', t
    ) INTO n USING known;
    IF n > 0 THEN
      found := found || format(' %s: %s.', t, n);
    END IF;
  END LOOP;
  IF found <> '' THEN
    RAISE EXCEPTION 'Rows name a game system CozyVTT does not know.% Nothing was changed.', found;
  END IF;

  -- 2. The table.
  CREATE TABLE IF NOT EXISTS "InstalledGameSystem" (
      "id" TEXT NOT NULL,
      "builtIn" BOOLEAN NOT NULL DEFAULT false,
      "enabled" BOOLEAN NOT NULL DEFAULT true,
      "name" TEXT,
      "version" TEXT,
      "definition" JSONB,
      "checksum" TEXT,
      "previousDefinition" JSONB,
      "importedById" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL,

      CONSTRAINT "InstalledGameSystem_pkey" PRIMARY KEY ("id")
  );

  CREATE INDEX IF NOT EXISTS "InstalledGameSystem_importedById_idx" ON "InstalledGameSystem"("importedById");

  ALTER TABLE "InstalledGameSystem" DROP CONSTRAINT IF EXISTS "InstalledGameSystem_importedById_fkey";
  ALTER TABLE "InstalledGameSystem" ADD CONSTRAINT "InstalledGameSystem_importedById_fkey" FOREIGN KEY ("importedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

  -- 3. The three game systems CozyVTT ships, before any key refers to them.
  INSERT INTO "InstalledGameSystem" ("id", "builtIn", "updatedAt") VALUES
    ('FIFTH_EDITION', true, CURRENT_TIMESTAMP),
    ('FANTASY_D20', true, CURRENT_TIMESTAMP),
    ('HORROR_D100', true, CURRENT_TIMESTAMP)
  ON CONFLICT ("id") DO NOTHING;

  -- 4. The four columns become text. Every value keeps its spelling; the index
  --    on each column is rebuilt by the same statement.
  ALTER TABLE "Campaign" ALTER COLUMN "gameSystem" TYPE TEXT USING ("gameSystem"::text);
  ALTER TABLE "Character" ALTER COLUMN "gameSystem" TYPE TEXT USING ("gameSystem"::text);
  ALTER TABLE "CharacterTemplate" ALTER COLUMN "gameSystem" TYPE TEXT USING ("gameSystem"::text);
  ALTER TABLE "CreatureTemplate" ALTER COLUMN "gameSystem" TYPE TEXT USING ("gameSystem"::text);

  CREATE INDEX IF NOT EXISTS "Campaign_gameSystem_idx" ON "Campaign"("gameSystem");

  -- 5. Each column refers to the table. A system cannot be deleted while a row
  --    names it.
  ALTER TABLE "Campaign" DROP CONSTRAINT IF EXISTS "Campaign_gameSystem_fkey";
  ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_gameSystem_fkey" FOREIGN KEY ("gameSystem") REFERENCES "InstalledGameSystem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  ALTER TABLE "Character" DROP CONSTRAINT IF EXISTS "Character_gameSystem_fkey";
  ALTER TABLE "Character" ADD CONSTRAINT "Character_gameSystem_fkey" FOREIGN KEY ("gameSystem") REFERENCES "InstalledGameSystem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  ALTER TABLE "CharacterTemplate" DROP CONSTRAINT IF EXISTS "CharacterTemplate_gameSystem_fkey";
  ALTER TABLE "CharacterTemplate" ADD CONSTRAINT "CharacterTemplate_gameSystem_fkey" FOREIGN KEY ("gameSystem") REFERENCES "InstalledGameSystem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  ALTER TABLE "CreatureTemplate" DROP CONSTRAINT IF EXISTS "CreatureTemplate_gameSystem_fkey";
  ALTER TABLE "CreatureTemplate" ADD CONSTRAINT "CreatureTemplate_gameSystem_fkey" FOREIGN KEY ("gameSystem") REFERENCES "InstalledGameSystem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

  -- 6. A roll's target and how it was judged. Null on every roll made so far.
  ALTER TABLE "DiceRoll" ADD COLUMN IF NOT EXISTS "target" INTEGER;
  ALTER TABLE "DiceRoll" ADD COLUMN IF NOT EXISTS "outcome" TEXT;

  -- 7. Indexes for foreign keys that no index started with.
  CREATE INDEX IF NOT EXISTS "Message_userId_idx" ON "Message"("userId");
  CREATE INDEX IF NOT EXISTS "Message_recipientId_idx" ON "Message"("recipientId");
  CREATE INDEX IF NOT EXISTS "DiceRoll_userId_idx" ON "DiceRoll"("userId");
  CREATE INDEX IF NOT EXISTS "MapExploration_userId_idx" ON "MapExploration"("userId");
  CREATE INDEX IF NOT EXISTS "MapDrawing_authorId_idx" ON "MapDrawing"("authorId");
  CREATE INDEX IF NOT EXISTS "CreatureFavorite_creatureId_idx" ON "CreatureFavorite"("creatureId");
  CREATE INDEX IF NOT EXISTS "PersonalNote_campaignId_idx" ON "PersonalNote"("campaignId");
  CREATE INDEX IF NOT EXISTS "DiceMacro_campaignId_idx" ON "DiceMacro"("campaignId");
  CREATE INDEX IF NOT EXISTS "CampaignInvitation_campaignId_idx" ON "CampaignInvitation"("campaignId");

  -- 8. Two indexes that repeat the unique index on the same column.
  DROP INDEX IF EXISTS "User_email_idx";
  DROP INDEX IF EXISTS "PasswordResetToken_token_idx";

  -- 9. SystemSettings.timezone. A value other than the default is written to
  --    the system log first, so it can still be read there.
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'SystemSettings' AND column_name = 'timezone'
  ) THEN
    EXECUTE $q$
      INSERT INTO "SystemLog" ("id", "level", "message", "context", "createdAt")
      SELECT gen_random_uuid()::text, 'INFO', 'The instance timezone setting was removed; nothing read it.',
             jsonb_build_object('timezone', "timezone"), CURRENT_TIMESTAMP
      FROM "SystemSettings" WHERE "timezone" <> 'UTC'
    $q$;
    ALTER TABLE "SystemSettings" DROP COLUMN "timezone";
  END IF;

  -- 10. The type, last, once no column uses it. Without CASCADE: if anything
  --     still used it, this fails and the whole migration is undone.
  DROP TYPE IF EXISTS "GameSystem";
END $$;

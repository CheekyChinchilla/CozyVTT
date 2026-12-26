-- The characters of people who are no longer in a campaign.
--
-- Taking a member out of a campaign, or their leaving it, takes their
-- characters out of it too: the character stays with its owner, in no
-- campaign, and its tokens stay on the maps. This does the same for each
-- character that names a campaign its owner is not a member of. A member is
-- anyone with a membership, a spectator included. Nothing is deleted, and
-- nothing else of a character changes.
--
-- Run again, it finds no such character and changes nothing.
--
-- The statement is in a DO block, which the database runs as a single
-- statement: when any part fails, none of it stays, and the migration can be
-- run again from its beginning once the cause is removed.

DO $$
BEGIN
  UPDATE "Character" AS c
  SET "campaignId" = NULL
  WHERE c."campaignId" IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM "CampaignMembership" AS m
      WHERE m."userId" = c."userId"
        AND m."campaignId" = c."campaignId"
    );
END $$;

-- How a map's picture lies under its grid.
--
-- Every map that exists keeps its picture stretched across the whole map,
-- which is how it is drawn already. Nothing existing is changed or removed.
--
-- The statement is in a DO block, which the database runs as a single
-- statement: when any part fails, none of it stays, and the migration can be
-- run again from its beginning once the cause is removed.

DO $$
BEGIN
  -- AlterTable
  ALTER TABLE "Map" ADD COLUMN     "imageCellSize" DOUBLE PRECISION,
  ADD COLUMN     "imageOffsetX" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN     "imageOffsetY" DOUBLE PRECISION NOT NULL DEFAULT 0;
END $$;

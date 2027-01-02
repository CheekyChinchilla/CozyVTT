-- How a map is laid out, and the unit and scale of its distances.
--
-- Every map that exists becomes a square map measured in feet, with no
-- decimal scale, which is how it draws and measures already. Nothing
-- existing is changed or removed.
--
-- The statement is in a DO block, which the database runs as a single
-- statement: when any part fails, none of it stays, and the migration can be
-- run again from its beginning once the cause is removed.

DO $$
BEGIN
  -- AlterTable
  ALTER TABLE "Map" ADD COLUMN     "distancePerCell" DOUBLE PRECISION,
  ADD COLUMN     "distanceUnit" TEXT NOT NULL DEFAULT 'ft',
  ADD COLUMN     "gridType" TEXT NOT NULL DEFAULT 'square';
END $$;

-- Who may read a GM's roll for a creature that not every player was sent.
--
-- Every roll that exists has no such list and is read as it was. Nothing
-- existing is changed or removed.
--
-- The statement is in a DO block, which the database runs as a single
-- statement: when any part fails, none of it stays, and the migration can be
-- run again from its beginning once the cause is removed.

DO $$
BEGIN
  -- AlterTable
  ALTER TABLE "DiceRoll" ADD COLUMN     "readerIds" TEXT[];
END $$;

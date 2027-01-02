import { databaseWasReplaced, endRestore, startReplacingDatabase, startRestore } from '../../services/restoreState';

/**
 * A restore from its claim to its end, as this process knows of it, with
 * `during` done while the database is replaced. One that `fails` leaves the
 * database there was.
 */
export async function restored(during: () => unknown = () => undefined, fails = false): Promise<void> {
  if (!startRestore()) throw new Error('A restore runs already');
  try {
    startReplacingDatabase();
    await during();
    if (!fails) databaseWasReplaced();
  } finally {
    endRestore();
  }
}

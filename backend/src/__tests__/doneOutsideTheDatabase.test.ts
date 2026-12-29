/**
 * A request that had no connection to the database in time is told that
 * nothing was done, where it had none that may have changed something
 * (middleware/itsSenders.ts). What is done outside the database counts for
 * nothing there unless it is said (`noteDone`): a stored file deleted, an email
 * sent, a sign-in ended. So whatever changes a file, starts a program, sends an
 * email or stores a session is found in the source here, and each says it, or
 * says here why nothing of it is left where the request fails.
 */

import { readdirSync, readFileSync } from 'fs';
import { join, relative, resolve } from 'path';

const SRC = resolve(__dirname, '..');

/** What does something no transaction undoes, those of utils/fileUtils.ts included. */
const DOES = /\b(?:fs|fsp|promises)\.(?:unlink|rename|writeFile|appendFile|rm|cp|copyFile|truncate|symlink|link)\(|\bcreateWriteStream\(|\b(?:spawn|execFile|execFileAsync)\(|\.sendMail\(|\bsession\.(?:regenerate|save|destroy)\(|\b(?:deleteFile|moveFile|relocateUpload)\(/g;

/** How many of those each file has, how many times it says so, and why nothing is left of what the others do. */
const FILES: Record<string, { does: number; says: number; others?: string }> = {
  'middleware/adminMfa.ts': { does: 1, says: 0, others: 'ends the sign-in, and says that it did' },
  'middleware/auth.ts': { does: 1, says: 0, others: 'ends the sign-in, and says that it did' },
  'middleware/fileValidation.ts': { does: 7, says: 0, others: 'names or removes the file the request sent, before anything is made of it' },
  'middleware/nulCharacter.ts': { does: 1, says: 0, others: 'removes the file the request sent' },
  'middleware/restoreGate.ts': { does: 1, says: 0, others: 'removes the file the request sent' },
  'routes/admin.ts': { does: 13, says: 3, others: 'a backup that is not finished, which is removed, and temporary files; a restore says so before it begins' },
  'routes/assets.ts': { does: 14, says: 0, others: 'files the request sent, or made for a row it could not make, which are removed; one put in another\'s place says so (WrittenBeside)' },
  'routes/auth.ts': { does: 3, says: 0, others: 'a sign-out says itself that it failed, and the others follow the end of the account' },
  'routes/campaigns.ts': { does: 2, says: 0, others: 'the archive the request sent' },
  'routes/maps.ts': { does: 6, says: 0, others: 'the file the request sent, and a picture made for a map it could not make, which is removed' },
  'services/campaignImporter.ts': { does: 5, says: 0, others: 'the files of a campaign it could not make, which are removed' },
  'services/email.ts': { does: 1, says: 1 },
  'services/filesOfDeletedRows.ts': { does: 1, says: 1 },
  'services/orphanedFiles.ts': { does: 1, says: 1 },
  'services/restoreState.ts': { does: 1, says: 0, others: 'uploads of a restore that never ended' },
  'utils/archive.ts': { does: 2, says: 0, others: 'unpacks into a temporary folder' },
  'utils/fileUtils.ts': { does: 12, says: 1, others: 'whoever calls it says so, but for what is put in another file\'s place' },
  'utils/pgRestore.ts': { does: 1, says: 0, others: 'a copy in a temporary folder' },
  'utils/session.ts': { does: 3, says: 3 },
};

function sourcesIn(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith('__') ? [] : sourcesIn(path);
    return entry.name.endsWith('.ts') && !/\.(test|d)\.ts$/.test(entry.name) ? [path] : [];
  });
}
const sources = sourcesIn(SRC).map((path) => ({ file: relative(SRC, path), text: readFileSync(path, 'utf8') }));

it('says of everything done outside the database that it is done, or why nothing of it is left', () => {
  const found = Object.fromEntries(sources.flatMap(({ file, text }) => {
    const [does, says] = [DOES, /\bnoteDone\(\)/g].map((of) => text.match(of)?.length ?? 0);
    return does > 0 ? [[file, { does, says }]] : [];
  }));
  expect(found).toEqual(Object.fromEntries(Object.entries(FILES).map(([file, { does, says }]) => [file, { does, says }])));
  for (const { does, says, others } of Object.values(FILES)) expect(says < does ? others : 'said').toBeDefined();
});

it('answers every failure as JSON, which is where one for want of a connection is told apart', () => {
  const bare = sources.flatMap(({ file, text }) => [...text.matchAll(/(?:status\(500\)|sendStatus\(\d+\))\s*(?!\s*\.(?:json|set)\()/g)].map(({ index }) => `${file}:${text.slice(0, index).split('\n').length}`));
  expect(bare).toEqual([]);
});

/**
 * A request that had no connection to the database in time is told that
 * nothing was done, where it had none that may have changed something
 * (middleware/route.ts). What is done outside the database counts for
 * nothing there unless it is said (`noteDone`): a stored file deleted, an email
 * sent, a sign-in ended. So a file that does any of it calls `noteDone`, or has
 * a comment that names it and says why nothing is left where the request fails.
 */

import { readFileSync } from 'fs';
import { relative } from 'path';
import { sourcesIn, SRC } from './helpers/sources';

/** What does something no transaction undoes, those of utils/fileUtils.ts included. */
const DOES = /\b(?:fs|fsp|promises)\.(?:unlink|rename|writeFile|appendFile|rm|cp|copyFile|truncate|symlink|link)\(|\bcreateWriteStream\(|\b(?:spawn|execFile|execFileAsync)\(|\.sendMail\(|\bsession\.(?:regenerate|save|destroy)\(|\b(?:deleteFile|moveFile|relocateUpload)\(/;

const sources = sourcesIn(SRC).map((path) => ({ file: relative(SRC, path), text: readFileSync(path, 'utf8') }));

it('says of what is done outside the database that it is done, or why nothing of it is left', () => {
  const doing = sources.filter(({ text }) => DOES.test(text));
  expect(doing).not.toEqual([]);
  expect(doing.filter(({ text }) => !/\bnoteDone\b/.test(text)).map(({ file }) => file)).toEqual([]);
});

it('answers every failure as JSON, which is where one for want of a connection is told apart', () => {
  const bare = sources.flatMap(({ file, text }) => [...text.matchAll(/(?:status\(500\)|sendStatus\(\d+\))\s*(?!\s*\.(?:json|set)\()/g)].map(({ index }) => `${file}:${text.slice(0, index).split('\n').length}`));
  expect(bare).toEqual([]);
});

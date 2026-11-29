/**
 * What the page's package creature editor saves is what the server keeps.
 *
 * The frontend's storedStatBlockUntouched test (in
 * frontend/src/components/campaign/npc-stat-blocks/__tests__) opens the
 * stored package creature in storedStatBlocks/ in the Creature Library's
 * form and holds what it saves, unchanged, edited and created new, to the
 * copies in storedStatBlocks/saved/. Each of them, and the stored one, is
 * taken here by the stat block schema every writer goes through, with the
 * example package held, and kept exactly as it is: nothing the editor wrote
 * is refused or dropped.
 */

import fs from 'fs';
import path from 'path';
import { NpcStatBlockSchema } from '../statBlock';
import { holdPackages } from '../../game-systems/registry';
import { packageEntry } from '../../game-systems/packageEntry';
import { readSystemPackage } from '../systemPackage';
import { bytesOf, exampleCopy } from '../systemPackage/__fixtures__/refused/cases';

const dir = path.resolve(__dirname, '../../../../frontend/src/components/campaign/npc-stat-blocks/__tests__/storedStatBlocks');

beforeAll(() => {
  const read = readSystemPackage(bytesOf(exampleCopy()));
  if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
  const made = packageEntry(read.definition);
  if (!made.ok) throw new Error(`no entry: ${JSON.stringify(made.issues)}`);
  holdPackages([{ entry: made.entry, enabled: true, rowChecksum: null }]);
});
afterAll(() => holdPackages([]));

const files = ['brine-and-bellows.json', ...fs.readdirSync(path.join(dir, 'saved')).map((file) => path.join('saved', file))];

describe('the package creature stat blocks the page\'s editor saves', () => {
  it('include the stored one and what the editor saved for it', () => {
    expect(files.sort()).toEqual([
      'brine-and-bellows.json',
      'saved/brine-and-bellows-edited.json',
      'saved/brine-and-bellows-new.json',
      'saved/brine-and-bellows-unchanged.json',
    ]);
  });

  it.each(files)('%s is kept by the stat block schema exactly as it is', (file) => {
    const statBlock: unknown = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    const parsed = NpcStatBlockSchema.safeParse(statBlock);
    if (!parsed.success) throw new Error(`refused: ${JSON.stringify(parsed.error.issues)}`);
    expect(parsed.data).toEqual(statBlock);
  });
});

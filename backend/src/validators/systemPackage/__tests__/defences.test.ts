/**
 * The index of defences against a hostile package file, in
 * docs/ARCHITECTURE.md, names the code and the test file that holds each.
 * It is kept true here: every file it names exists, and every test file of
 * the reader is named in it.
 */

import fs from 'fs';
import path from 'path';

const source = path.join(__dirname, '../../..');
const architecture = fs.readFileSync(path.join(source, '../../docs/ARCHITECTURE.md'), 'utf8');

const HEADING = '#### The hostile file: each defence and its test';

/** The index: from its heading to the next heading or bold paragraph title. */
function index(): string {
  const start = architecture.indexOf(`\n${HEADING}\n`);
  if (start === -1) throw new Error('the architecture document has no index of defences');
  const rest = architecture.slice(start + HEADING.length + 2);
  const end = rest.search(/\n(#{2,4} |\*\*The sheet's schema)/);
  return end === -1 ? rest : rest.slice(0, end);
}

/** The rows of the index's table, as their three cells. */
const rows = (): string[][] =>
  index().split('\n').filter((line) => line.startsWith('| ') && !line.startsWith('| Defence') && !line.startsWith('|---')).map((line) => line.slice(2, -2).split(' | '));

/** Every path written as code in a text that ends in .ts or .md. */
const paths = (text: string): string[] => [...text.matchAll(/`([\w./-]+\.(?:ts|md))`/g)].map((match) => match[1]);

describe('the index of defences against a hostile package file', () => {
  it('has a defence, where it is and what holds it in every row', () => {
    expect(rows().length).toBeGreaterThan(15);
    for (const cells of rows()) {
      expect(cells).toHaveLength(3);
      expect(paths(cells[2]).length).toBeGreaterThan(0);
    }
  });

  it('names only files that exist', () => {
    const named = paths(index());
    expect(named.length).toBeGreaterThan(30);
    const missing = named.filter((file) => {
      // A file named beside one with its folder (`schema.ts` after `validators/systemPackage/shape.ts`) is the reader's own.
      const candidates = file.startsWith('docs/') ? [path.join(source, '../..', file)] : [path.join(source, file), path.join(source, 'validators/systemPackage', file)];
      return !candidates.some((candidate) => fs.existsSync(candidate));
    });
    expect(missing).toEqual([]);
  });

  it('holds each defence by a test file', () => {
    for (const cells of rows()) {
      expect([cells[0], paths(cells[2]).some((file) => /\.test\.ts$/.test(file))]).toEqual([cells[0], true]);
    }
  });

  it('names every test file of the reader, and the tests of what the reader is built on', () => {
    const named = new Set(paths(index()));
    const own = fs.readdirSync(__dirname).filter((file) => file.endsWith('.test.ts')).map((file) => `validators/systemPackage/__tests__/${file}`);
    const builtOn = [
      'utils/__tests__/jsonDepth.test.ts', 'utils/__tests__/jsonRepeatedKeys.test.ts', 'utils/__tests__/formula.test.ts', 'utils/__tests__/packageSheet.test.ts',
      'game-systems/__tests__/packageSchema.test.ts', 'game-systems/__tests__/packageEntry.test.ts', 'game-systems/__tests__/packageChanges.test.ts',
      'routes/__tests__/adminGameSystems.e2e.test.ts',
    ];
    expect([...own, ...builtOn].filter((file) => !named.has(file))).toEqual([]);
  });
});

/**
 * One list of 5E conditions, not several.
 *
 * The set was written down twice: the character sheet offered all fifteen, the
 * token editor a hand-picked twelve. They drifted, and a GM could not mark an
 * NPC Deafened, Grappled or Petrified even though a player character could be.
 * The test that was meant to catch this compared each list against the
 * abbreviation table separately — and twelve of fifteen is still "every offered
 * condition has a code", so it passed while the editors disagreed.
 *
 * This checks the shape of the fix rather than its contents: no component may
 * declare its own condition array, because a single shared export is what makes
 * the divergence impossible rather than merely absent today. It lives in the
 * backend suite for the same reason the rules parity check does — this project
 * has @types/node, and the browser project does not.
 */
import { readFileSync } from 'fs';
import path from 'path';

const FRONTEND = path.resolve(__dirname, '../../../../../frontend/src');

/** Files that render a condition picker and must import the shared list. */
const CONDITION_CONSUMERS = [
  'components/campaign/NpcQuickEditor.tsx',
  'components/character-sheets/fifth-edition/FifthEditionCharacterEditor.tsx',
];

/**
 * What each takes from utils/conditions: the 5E sheet the list itself,
 * the token editor the list for the campaign's system (conditionsOffered,
 * which hands it the same list in 5E).
 */
const SHARED_IMPORT: Record<string, string> = {
  'components/campaign/NpcQuickEditor.tsx': 'conditionsOffered',
  'components/character-sheets/fifth-edition/FifthEditionCharacterEditor.tsx': 'FIFTH_EDITION_CONDITIONS',
};

/**
 * A local condition list: an array literal holding several of the fifteen
 * names. Deliberately loose — it is looking for the shape of a hand-rolled
 * list, not one exact spelling of it.
 */
function declaresOwnConditionList(source: string): boolean {
  const arrays = source.match(/\[[^[\]]*\]/gs) ?? [];
  return arrays.some((literal) => {
    const names = literal.match(
      /'(Blinded|Charmed|Deafened|Exhausted|Frightened|Grappled|Incapacitated|Invisible|Paralyzed|Petrified|Poisoned|Prone|Restrained|Stunned|Unconscious)'/g
    );
    return (names?.length ?? 0) >= 3;
  });
}

describe('5E conditions have a single source', () => {
  it.each(CONDITION_CONSUMERS)('%s does not declare its own list', (file) => {
    const source = readFileSync(path.join(FRONTEND, file), 'utf8');
    expect(declaresOwnConditionList(source)).toBe(false);
  });

  it.each(CONDITION_CONSUMERS)('%s takes its list from utils/conditions', (file) => {
    const source = readFileSync(path.join(FRONTEND, file), 'utf8');
    expect(source).toMatch(new RegExp(`import \\{[^}]*\\b${SHARED_IMPORT[file]}\\b[^}]*\\} from '@/utils/conditions'`));
  });

  it('gives the token editor the 5E list in a 5E campaign', () => {
    // conditionsOffered answers with the conditions of the system's entry in
    // the registry, the 5E entry's are the shared list, and utils/conditions
    // hands on that same list under its name.
    const conditions = readFileSync(path.join(FRONTEND, 'utils/conditions.ts'), 'utf8');
    expect(conditions).toMatch(/return systemEntry\(gameSystem\)\.conditions;/);
    expect(conditions).toMatch(/export \{[^}]*\bFIFTH_EDITION_CONDITIONS\b[^}]*\} from '@\/game-systems\/conditionLists';/);
    const entry = readFileSync(path.join(FRONTEND, 'game-systems/fifthEdition.ts'), 'utf8');
    expect(entry).toMatch(/\n {2}id: GameSystem\.FIFTH_EDITION,\n/);
    expect(entry).toMatch(/\n {2}conditions: FIFTH_EDITION_CONDITIONS,\n/);
    expect(entry).toMatch(/import \{[^}]*\bFIFTH_EDITION_CONDITIONS\b[^}]*\} from '\.\/conditionLists';/);
    expect(declaresOwnConditionList(entry)).toBe(false);
    expect(declaresOwnConditionList(conditions)).toBe(false);
  });

  it('the shared list holds all fifteen conditions', () => {
    const source = readFileSync(path.join(FRONTEND, 'game-systems/conditionLists.ts'), 'utf8');
    const block = source.slice(source.indexOf('FIFTH_EDITION_CONDITIONS'));
    const listed = (block.slice(0, block.indexOf('];')).match(/'([A-Z][a-z]+)'/g) ?? [])
      .map((s) => s.replace(/'/g, ''));
    expect(listed.sort()).toEqual([
      'Blinded', 'Charmed', 'Deafened', 'Exhausted', 'Frightened', 'Grappled',
      'Incapacitated', 'Invisible', 'Paralyzed', 'Petrified', 'Poisoned',
      'Prone', 'Restrained', 'Stunned', 'Unconscious',
    ].sort());
  });
});

/**
 * Every key a game system lists as the GM's alone is kept from everyone
 * else: left out of what they are sent, kept as stored when they save, and
 * taken out of a sheet that leaves the GM's campaign. The systems CozyVTT
 * ships list one key at most; a game system package may list several.
 */

import {
  GM_ONLY_KEYS, GM_ONLY_VALUES, OPEN_VALUES, gmOnlyPackageEntry, gmOnlySheet, withGmOnlyParts,
} from '../../__tests__/helpers/gmOnlyPackage';
import { bytesOf, exampleCopy, push } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { readSystemPackage } from '../../validators/systemPackage';
import { packageEntry } from '../../game-systems/packageEntry';
import type { PackageSystemEntry, SystemEntry } from '../../game-systems/registry';
import { NO_SYSTEM, systemEntry, systemIsHeld } from '../../game-systems/registry';
import { characterForReader, hasGmNotes, sheetKeepingGmNotes, sheetWithoutGmNotes } from '../gmNotes';

const entry = gmOnlyPackageEntry();

/** `entry` with these keys for the GM only, whatever its package says. */
function listing(keys: readonly string[]): PackageSystemEntry {
  return { ...entry, rules: { ...entry.rules, gmOnlyFields: keys } };
}

/** An object as a stored sheet is read: every key its own, `__proto__` included. */
const parsed = (json: string): Record<string, unknown> => JSON.parse(json) as Record<string, unknown>;

describe('a package with three parts for the GM only', () => {
  it('lists each as a key of the sheet', () => {
    expect(entry.rules.gmOnlyFields).toEqual(GM_ONLY_KEYS);
    expect(hasGmNotes(entry)).toBe(true);
    expect(entry.sheetSchema.safeParse(gmOnlySheet()).success).toBe(true);
  });

  it('has all three taken out of a sheet', () => {
    const sheet = gmOnlySheet();
    expect(sheetWithoutGmNotes(entry, sheet)).toEqual(OPEN_VALUES);
    // The sheet given is not changed.
    expect(sheet).toEqual(gmOnlySheet());
  });

  it('has a sheet with none of them left as it is, the same value', () => {
    const sheet = { ...OPEN_VALUES };
    expect(sheetWithoutGmNotes(entry, sheet)).toBe(sheet);
    for (const notASheet of [null, undefined, 'text', 7, ['tools']]) expect(sheetWithoutGmNotes(entry, notASheet)).toBe(notASheet);
  });

  it('has each one that is there taken out, when only some are', () => {
    expect(sheetWithoutGmNotes(entry, { ...OPEN_VALUES, favour: { current: 1 } })).toEqual(OPEN_VALUES);
  });

  // Each reader's page works a computed column out from the sheet it is sent, so the GM's table must not reach anyone else.
  it('sends anyone else nothing a GM-only table\'s worked-out column is worked out from', () => {
    const pkg = exampleCopy();
    withGmOnlyParts(pkg);
    push(pkg, 'sheet.sections.5.columns', { id: 'reach', label: 'Reach', type: 'computed', formula: 'edge * 2 + grit' });
    const read = readSystemPackage(bytesOf(pkg));
    if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
    const made = packageEntry(read.definition);
    if (!made.ok) throw new Error(`refused: ${JSON.stringify(made.issues)}`);
    const sent = characterForReader({ id: 'c1', gameSystem: made.entry.id, data: gmOnlySheet() }, false, made.entry);
    expect(sent.data).toEqual(OPEN_VALUES);
    expect(JSON.stringify(sent)).not.toMatch(/Skeleton key|"edge"|"tools"/);
  });

  describe('read', () => {
    const stored = { id: 'c1', gameSystem: entry.id, data: gmOnlySheet() };

    it('sends the GM the sheet as stored', () => {
      expect(characterForReader(stored, true, entry)).toBe(stored);
    });

    it('sends anyone else the sheet without any of them', () => {
      const sent = characterForReader(stored, false, entry);
      expect(sent.data).toEqual(OPEN_VALUES);
      expect(sent.id).toBe('c1');
      expect(JSON.stringify(sent)).not.toContain('Skeleton key');
      expect(JSON.stringify(sent)).not.toContain('harbour master');
      expect(stored.data).toEqual(gmOnlySheet());
    });

    it('writes nothing into the GM\'s copy for a part not yet filled in: only the package knows what an empty one is', () => {
      const unfilled = { gameSystem: entry.id, data: { ...OPEN_VALUES, favour: { current: 2 } } };
      expect(characterForReader(unfilled, true, entry)).toBe(unfilled);
    });
  });

  describe('saved by someone who is not the GM', () => {
    it('keeps all three as stored, whatever was sent for them', () => {
      const sent = { ...OPEN_VALUES, grit: 45, tools: [], gm_notes: 'rewritten', favour: { current: 5 } };
      expect(sheetKeepingGmNotes(entry, sent, gmOnlySheet())).toEqual({ ...OPEN_VALUES, grit: 45, ...GM_ONLY_VALUES });
    });

    it('keeps all three when none was sent', () => {
      expect(sheetKeepingGmNotes(entry, { ...OPEN_VALUES, grit: 45 }, gmOnlySheet())).toEqual({ ...OPEN_VALUES, grit: 45, ...GM_ONLY_VALUES });
    });

    it('stores none the stored sheet does not have, though one was sent', () => {
      const stored = { ...OPEN_VALUES, gm_notes: 'kept' };
      const sent = { ...OPEN_VALUES, tools: [{ tool: 'Planted' }], gm_notes: '', favour: { current: 5 } };
      expect(sheetKeepingGmNotes(entry, sent, stored)).toEqual({ ...OPEN_VALUES, gm_notes: 'kept' });
      expect(sheetKeepingGmNotes(entry, sent, null)).toEqual(OPEN_VALUES);
      expect(sheetKeepingGmNotes(entry, sent, ['tools'])).toEqual(OPEN_VALUES);
    });

    it('writes the kept ones last, in the order the system lists them, wherever the stored sheet has them', () => {
      const stored = { favour: { current: 2 }, name: 'Maren Tolk', gm_notes: 'kept', tools: [] };
      const kept = sheetKeepingGmNotes(entry, { grit: 45, name: 'Maren Tolk' }, stored) as Record<string, unknown>;
      expect(Object.keys(kept)).toEqual(['grit', 'name', 'tools', 'gm_notes', 'favour']);
    });

    it('keeps a stored value of any kind, an empty or a null one too', () => {
      const stored = { tools: [], gm_notes: '', favour: null };
      expect(sheetKeepingGmNotes(entry, { name: 'Maren Tolk', gm_notes: 'x' }, stored)).toEqual({ name: 'Maren Tolk', ...stored });
    });

    it('leaves what is no sheet as it was sent', () => {
      for (const notASheet of [null, undefined, 'text', 7, ['tools']]) expect(sheetKeepingGmNotes(entry, notASheet, gmOnlySheet())).toBe(notASheet);
    });
  });
});

describe('a key named as a member of every object', () => {
  const names = ['constructor', 'toString', 'hasOwnProperty', 'valueOf'];
  const odd = listing(names);

  it('is no key of a sheet that does not hold it', () => {
    const sheet = { name: 'Maren Tolk' };
    expect(sheetWithoutGmNotes(odd, sheet)).toBe(sheet);
    expect(sheetKeepingGmNotes(odd, sheet, {})).toBe(sheet);
    const stored = { gameSystem: entry.id, data: sheet };
    expect(characterForReader(stored, false, odd).data).toBe(sheet);
  });

  it('is taken out and kept as any other key where the sheet holds it', () => {
    const held = { name: 'Maren Tolk', constructor: 'a', toString: 'b', hasOwnProperty: 'c', valueOf: 'd' };
    const without = sheetWithoutGmNotes(odd, held);
    expect(Object.keys(without)).toEqual(['name']);
    expect(characterForReader({ gameSystem: entry.id, data: held }, false, odd).data).toEqual({ name: 'Maren Tolk' });
    const kept = sheetKeepingGmNotes(odd, { name: 'Maren Tolk', constructor: 'sent' }, held) as Record<string, unknown>;
    expect(Object.entries(kept)).toEqual([['name', 'Maren Tolk'], ['constructor', 'a'], ['toString', 'b'], ['hasOwnProperty', 'c'], ['valueOf', 'd']]);
  });

  it('is not kept from a stored sheet that only inherits it', () => {
    const kept = sheetKeepingGmNotes(odd, { name: 'Maren Tolk', constructor: 'sent' }, { name: 'Maren Tolk' }) as Record<string, unknown>;
    expect(Object.keys(kept)).toEqual(['name']);
  });
});

describe('a key named __proto__', () => {
  const odd = listing(['__proto__', 'gm_notes']);

  it('is taken out as a key of its own', () => {
    const sheet = parsed('{"name":"Maren Tolk","__proto__":{"planted":true},"gm_notes":"kept"}');
    const without = sheetWithoutGmNotes(odd, sheet);
    expect(Object.keys(without)).toEqual(['name']);
    expect(Object.getPrototypeOf(without)).toBe(Object.prototype);
    expect((without as { planted?: boolean }).planted).toBeUndefined();
  });

  it('is kept as a key of its own and never assigned through', () => {
    const stored = parsed('{"name":"Maren Tolk","__proto__":{"planted":true},"gm_notes":"kept"}');
    const sent = parsed('{"name":"Maren Tolk","__proto__":{"sent":true}}');
    const kept = sheetKeepingGmNotes(odd, sent, stored) as Record<string, unknown>;
    expect(Object.keys(kept)).toEqual(['name', '__proto__', 'gm_notes']);
    expect(Object.getPrototypeOf(kept)).toBe(Object.prototype);
    expect((kept as { planted?: boolean }).planted).toBeUndefined();
    expect(JSON.parse(JSON.stringify(kept))).toEqual(stored);
    expect(({} as { planted?: boolean }).planted).toBeUndefined();
  });

  it('is not read from a stored sheet without one of its own', () => {
    const kept = sheetKeepingGmNotes(odd, parsed('{"name":"Maren Tolk"}'), { name: 'Maren Tolk' }) as Record<string, unknown>;
    expect(Object.keys(kept)).toEqual(['name']);
  });
});

describe('the systems CozyVTT ships, given as an entry or by name', () => {
  const sheet = { characterName: 'Imra Vale', notes: 'the GM wrote this', backstory: 'hers' };
  const entries: [string | null, SystemEntry][] = [
    ['HORROR_D100', systemEntry('HORROR_D100')], ['FIFTH_EDITION', systemEntry('FIFTH_EDITION')],
    ['FANTASY_D20', systemEntry('FANTASY_D20')], [null, NO_SYSTEM],
  ];

  it.each(entries)('answer the same for %s either way', (id, itsEntry) => {
    expect(hasGmNotes(itsEntry)).toBe(hasGmNotes(id));
    expect(sheetWithoutGmNotes(itsEntry, sheet)).toEqual(sheetWithoutGmNotes(id, sheet));
    expect(sheetKeepingGmNotes(itsEntry, sheet, { notes: 'stored' })).toEqual(sheetKeepingGmNotes(id, sheet, { notes: 'stored' }));
    const stored = { gameSystem: id, data: sheet };
    for (const isGm of [true, false]) expect(characterForReader(stored, isGm, itsEntry)).toEqual(characterForReader(stored, isGm));
  });

  it('still give the GM an empty box for notes not yet written, in the place they were', () => {
    const sent = characterForReader({ gameSystem: 'HORROR_D100', data: { characterName: 'Imra Vale', notes: null, backstory: 'hers' } }, true);
    expect(Object.entries(sent.data as Record<string, unknown>)).toEqual([['characterName', 'Imra Vale'], ['notes', ''], ['backstory', 'hers']]);
    const added = characterForReader({ gameSystem: 'HORROR_D100', data: { characterName: 'Imra Vale' } }, true);
    expect(Object.entries(added.data as Record<string, unknown>)).toEqual([['characterName', 'Imra Vale'], ['notes', '']]);
  });
});

describe('a system the registry does not hold', () => {
  // A row names an installed system: one that is no built-in is a package the
  // registry has not loaded, whose GM-only keys nothing here can know.
  const notHeld = 'tide-and-tallow';
  const stored = { id: 'c1', gameSystem: notHeld, data: gmOnlySheet() };

  it('is any value but no system and the ones CozyVTT ships', () => {
    for (const held of [null, undefined, 'FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100']) expect(systemIsHeld(held)).toBe(true);
    for (const not of [notHeld, entry.id, '', 'horror_d100', 'constructor', '__proto__']) expect(systemIsHeld(not)).toBe(false);
  });

  it('has its sheet sent empty to anyone but the GM', () => {
    const sent = characterForReader(stored, false);
    expect(sent).toEqual({ id: 'c1', gameSystem: notHeld, data: {} });
    expect(stored.data).toEqual(gmOnlySheet());
    for (const data of [null, 'text', 7, ['tools'], {}]) expect(characterForReader({ gameSystem: notHeld, data }, false).data).toEqual({});
  });

  it('has its sheet sent as stored to the GM', () => {
    expect(characterForReader(stored, true)).toBe(stored);
  });

  it('is read by the entry given, when one is', () => {
    expect(characterForReader(stored, false, entry).data).toEqual(OPEN_VALUES);
  });
});

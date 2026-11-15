/**
 * The registry holding the game system packages an instance has installed:
 * what it answers for one it holds, for one it does not, and while what it
 * holds is replaced.
 */

import { bytesOf, exampleCopy, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { readSystemPackage } from '../../validators/systemPackage';
import { packageEntry } from '../packageEntry';
import {
  NO_SYSTEM, builtInEntries, heldPackages, holdPackage, holdPackages, systemEntry, systemIsHeld, systemIsOffered,
  type PackageSystemEntry,
} from '../registry';
import { SUPPORTED_GAME_SYSTEMS } from '../index';

/** The example's entry under an id the reader would refuse, built past the reader. */
function entryUnder(id: string): PackageSystemEntry {
  const read = readSystemPackage(bytesOf(exampleCopy()));
  if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
  const made = packageEntry({ ...read.definition, id });
  if (!made.ok) throw new Error(`refused: ${JSON.stringify(made.issues)}`);
  return made.entry;
}

function entryOf(id: string, change: (pkg: ReturnType<typeof exampleCopy>) => void = () => {}): PackageSystemEntry {
  const pkg = exampleCopy();
  put(pkg, 'id', id);
  change(pkg);
  const read = readSystemPackage(bytesOf(pkg));
  if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
  const made = packageEntry(read.definition);
  if (!made.ok) throw new Error(`refused: ${JSON.stringify(made.issues)}`);
  return made.entry;
}

afterEach(() => holdPackages([]));

describe('a package the registry holds', () => {
  it('is answered with its own entry, and is held', () => {
    const entry = entryOf('tide-flats');
    expect(systemEntry('tide-flats')).toBe(NO_SYSTEM);
    expect(systemIsHeld('tide-flats')).toBe(false);

    holdPackages([{ entry, enabled: true, rowChecksum: null }]);

    const answered = systemEntry('tide-flats');
    expect(answered).toBe(entry);
    expect(answered.kind).toBe('package');
    expect(systemIsHeld('tide-flats')).toBe(true);
    expect(heldPackages()).toEqual([{ entry, enabled: true, rowChecksum: null }]);
  });

  it('leaves every built-in system and no system answered as before', () => {
    const before = SUPPORTED_GAME_SYSTEMS.map((id) => systemEntry(id));
    holdPackages([{ entry: entryOf('tide-flats'), enabled: true, rowChecksum: null }]);
    expect(SUPPORTED_GAME_SYSTEMS.map((id) => systemEntry(id))).toEqual(before);
    expect(systemEntry(null)).toBe(NO_SYSTEM);
    expect(systemEntry(undefined)).toBe(NO_SYSTEM);
    expect(systemEntry('tide-flat')).toBe(NO_SYSTEM);
    expect(systemEntry('TIDE-FLATS')).toBe(NO_SYSTEM);
    expect(builtInEntries().map((entry) => entry.id)).toEqual([...SUPPORTED_GAME_SYSTEMS]);
  });

  it('finds nothing by an id named as a member of every object, and holds an entry under one only by its own id', () => {
    for (const id of ['constructor', 'toString', 'hasOwnProperty', 'valueOf', '__proto__', 'prototype']) {
      expect(systemEntry(id)).toBe(NO_SYSTEM);
      expect(systemIsHeld(id)).toBe(false);
      expect(systemIsOffered(id)).toBe(false);
    }
    // The reader refuses these two as package ids; held directly, the Map
    // still finds each by its own id alone.
    const constructor = entryUnder('constructor');
    const prototype = entryUnder('prototype');
    holdPackages([{ entry: constructor, enabled: true, rowChecksum: null }, { entry: prototype, enabled: false, rowChecksum: null }]);
    expect(systemEntry('constructor')).toBe(constructor);
    expect(systemEntry('prototype')).toBe(prototype);
    expect(systemEntry('toString')).toBe(NO_SYSTEM);
    expect(systemIsHeld('__proto__')).toBe(false);
  });

  it('is offered to new campaigns and characters only while it is enabled; a built-in system always is', () => {
    holdPackages([{ entry: entryOf('tide-flats'), enabled: true, rowChecksum: null }, { entry: entryOf('salt-road'), enabled: false, rowChecksum: null }]);
    expect(systemIsOffered('tide-flats')).toBe(true);
    expect(systemIsOffered('salt-road')).toBe(false);
    expect(systemIsHeld('salt-road')).toBe(true);
    expect(systemIsOffered('not-installed')).toBe(false);
    for (const id of SUPPORTED_GAME_SYSTEMS) expect(systemIsOffered(id)).toBe(true);
  });

  it('is listed by id, whatever order they were given in', () => {
    holdPackages([{ entry: entryOf('salt-road'), enabled: true, rowChecksum: null }, { entry: entryOf('brine'), enabled: true, rowChecksum: null }]);
    expect(heldPackages().map(({ entry }) => entry.id)).toEqual(['brine', 'salt-road']);
  });

  it('has a definition nothing can change', () => {
    const entry = entryOf('tide-flats');
    holdPackages([{ entry, enabled: true, rowChecksum: null }]);
    const held = systemEntry('tide-flats');
    if (held.kind !== 'package') throw new Error('not held');
    expect(Object.isFrozen(held)).toBe(true);
    expect(Object.isFrozen(held.definition)).toBe(true);
    expect(Object.isFrozen(held.definition.sheet.sections)).toBe(true);
    expect(Object.isFrozen(held.definition.sheet.sections[0])).toBe(true);
    expect(Object.isFrozen(held.definition.licence)).toBe(true);
    expect(() => { (held.definition as { name: string }).name = 'Other'; }).toThrow(TypeError);
  });

  it('has rules and a set of starting sheets nothing can change', () => {
    holdPackages([{ entry: entryOf('tide-flats'), enabled: true, rowChecksum: null }]);
    const held = systemEntry('tide-flats');
    if (held.kind !== 'package') throw new Error('not held');
    expect(Object.isFrozen(held.rules)).toBe(true);
    expect(Object.isFrozen(held.rules.gmOnlyFields)).toBe(true);
    expect(held.rules.hitPoints).not.toBeNull();
    expect(Object.isFrozen(held.rules.hitPoints)).toBe(true);
    expect(Object.isFrozen(held.templates)).toBe(true);
    expect(() => { (held.rules.gmOnlyFields as string[]).push('anything'); }).toThrow(TypeError);
  });

  it('never takes the place of a built-in system', () => {
    const entry = { ...entryOf('tide-flats'), id: SUPPORTED_GAME_SYSTEMS[0] } as PackageSystemEntry;
    expect(() => holdPackages([{ entry, enabled: true, rowChecksum: null }])).toThrow();
    expect(() => holdPackage(SUPPORTED_GAME_SYSTEMS[0], { entry, enabled: true, rowChecksum: null })).toThrow();
    expect(systemEntry(SUPPORTED_GAME_SYSTEMS[0]).kind).toBe('builtIn');
  });
});

describe('replacing what the registry holds', () => {
  it('one package at a time leaves the others as they are', () => {
    const tide = entryOf('tide-flats');
    const salt = entryOf('salt-road');
    holdPackages([{ entry: tide, enabled: true, rowChecksum: null }, { entry: salt, enabled: true, rowChecksum: null }]);

    const newer = entryOf('tide-flats', (pkg) => put(pkg, 'version', '2.0.0'));
    holdPackage('tide-flats', { entry: newer, enabled: false, rowChecksum: null });
    expect(systemEntry('tide-flats')).toBe(newer);
    expect(systemIsOffered('tide-flats')).toBe(false);
    expect(systemEntry('salt-road')).toBe(salt);

    holdPackage('tide-flats', null);
    expect(systemEntry('tide-flats')).toBe(NO_SYSTEM);
    expect(systemIsHeld('tide-flats')).toBe(false);
    expect(systemEntry('salt-road')).toBe(salt);
  });

  it('refuses an entry under an id that is not its own', () => {
    expect(() => holdPackage('salt-road', { entry: entryOf('tide-flats'), enabled: true, rowChecksum: null })).toThrow();
    expect(systemIsHeld('salt-road')).toBe(false);
  });

  it('whole leaves a list read before it as it was', () => {
    const tide = entryOf('tide-flats');
    holdPackages([{ entry: tide, enabled: true, rowChecksum: null }]);
    const before = heldPackages();
    holdPackages([]);
    expect(before).toEqual([{ entry: tide, enabled: true, rowChecksum: null }]);
    expect(heldPackages()).toEqual([]);
  });
});

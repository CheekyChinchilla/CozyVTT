/**
 * The character file of an installed game system package: the export names
 * the package as installed here (id, version, checksum), and the import
 * reads it against the packages this server lists. A built-in system's file
 * is written exactly as before, and a file an earlier version wrote is read
 * as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { BUILT_IN_ROWS, EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import file170 from '@/test/fixtures/characterFile-1.7.0.json';
import file170Text from '@/test/fixtures/characterFile-1.7.0.json?raw';

const api = vi.hoisted(() => ({ getGameSystemDefinition: vi.fn() }));
vi.mock('@/services/api', () => ({ api, default: api }));
const download = vi.hoisted(() => ({ downloadTextFile: vi.fn(), saveBlob: vi.fn() }));
vi.mock('@/utils/download', () => download);

import {
  downloadCharacterJSON,
  exportCharacterToJSON,
  SYSTEM_PACKAGE_UNREADABLE,
  validateImportedCharacter,
} from '../character-export';

const OTHER_CHECKSUM = 'b'.repeat(64);

const packageCharacter = (): Character => ({
  id: 'char-1',
  userId: 'u1',
  name: 'Tamsin Reed',
  gameSystem: EXAMPLE_ID,
  data: { name: 'Tamsin Reed', grit: 40 },
  createdAt: '2026-11-20T10:00:00.000Z',
  updatedAt: '2026-11-21T10:00:00.000Z',
} as unknown as Character);

/** What the file was downloaded as: its name and its text, parsed. */
function downloaded(): { name: string; text: string; json: Record<string, unknown> } {
  expect(download.downloadTextFile).toHaveBeenCalledTimes(1);
  const [name, text] = download.downloadTextFile.mock.calls[0] as [string, string, string];
  return { name, text, json: JSON.parse(text) as Record<string, unknown> };
}

const packageFile = (systemPackage?: unknown, gameSystem: unknown = EXAMPLE_ID) => ({
  cozyVttVersion: '1.0',
  exportedAt: '2026-11-21T10:00:00.000Z',
  character: {
    name: 'Tamsin Reed',
    gameSystem,
    ...(systemPackage !== undefined ? { systemPackage } : {}),
    data: { name: 'Tamsin Reed', grit: 40 },
  },
});

const stamp = (change: Record<string, unknown> = {}) => ({ id: EXAMPLE_ID, version: '1.0.0', checksum: EXAMPLE_CHECKSUM, ...change });

beforeEach(() => {
  api.getGameSystemDefinition.mockReset();
  download.downloadTextFile.mockReset();
});
afterEach(() => {
  clearInstalledSystems();
  vi.useRealTimers();
});

describe('exporting a package character', () => {
  it('names the package by its id and the version and checksum this server lists', async () => {
    holdListedSystems([...BUILT_IN_ROWS, exampleRow({ version: '2.3.4' })]);
    await downloadCharacterJSON(packageCharacter());
    const { json } = downloaded();
    expect(json.character).toEqual({
      name: 'Tamsin Reed',
      gameSystem: EXAMPLE_ID,
      systemPackage: { id: EXAMPLE_ID, version: '2.3.4', checksum: EXAMPLE_CHECKSUM },
      data: { name: 'Tamsin Reed', grit: 40 },
      createdAt: '2026-11-20T10:00:00.000Z',
      updatedAt: '2026-11-21T10:00:00.000Z',
    });
    expect(api.getGameSystemDefinition).not.toHaveBeenCalled();
  });

  it('takes them from the definition the page holds when the list leaves the package out', async () => {
    expect(holdDefinition(EXAMPLE_ID, OTHER_CHECKSUM, examplePackage())).toBe(true);
    await downloadCharacterJSON(packageCharacter());
    expect(downloaded().json.character).toMatchObject({
      systemPackage: { id: EXAMPLE_ID, version: examplePackage().version, checksum: OTHER_CHECKSUM },
    });
    expect(api.getGameSystemDefinition).not.toHaveBeenCalled();
  });

  it('fetches the definition when the page holds neither', async () => {
    api.getGameSystemDefinition.mockResolvedValue({ id: EXAMPLE_ID, checksum: OTHER_CHECKSUM, definition: { ...examplePackage(), version: '3.0.1' } });
    await downloadCharacterJSON(packageCharacter());
    expect(api.getGameSystemDefinition).toHaveBeenCalledWith(EXAMPLE_ID);
    expect(downloaded().json.character).toMatchObject({
      systemPackage: { id: EXAMPLE_ID, version: '3.0.1', checksum: OTHER_CHECKSUM },
    });
  });

  // The server has no such package for this reader: nothing is made up, and the file names the id alone.
  it('names the id alone when the server has no definition of the package', async () => {
    api.getGameSystemDefinition.mockRejectedValue({ isAxiosError: true, response: { status: 404, data: { message: 'Game system not found' } } });
    await downloadCharacterJSON(packageCharacter());
    const { json } = downloaded();
    expect(json.character).toMatchObject({ gameSystem: EXAMPLE_ID });
    expect(json.character).not.toHaveProperty('systemPackage');
  });

  it('writes nothing when the definition cannot be fetched for another reason', async () => {
    const failure = { isAxiosError: true, response: { status: 500, data: { message: 'Internal Server Error' } } };
    api.getGameSystemDefinition.mockRejectedValue(failure);
    await expect(downloadCharacterJSON(packageCharacter())).rejects.toBe(failure);
    expect(download.downloadTextFile).not.toHaveBeenCalled();
  });

  it('writes no values the server sent that are not a version and a checksum', async () => {
    api.getGameSystemDefinition.mockResolvedValue({ id: EXAMPLE_ID, checksum: 'not a checksum', definition: examplePackage() });
    await downloadCharacterJSON(packageCharacter());
    expect(downloaded().json.character).not.toHaveProperty('systemPackage');
  });
});

describe('a built-in character file', () => {
  // The text an export wrote before packages could be named, for the same character.
  const fifthEditionCharacter = {
    id: 'char-2', userId: 'u1', name: 'Wren Alder', gameSystem: 'FIFTH_EDITION',
    data: file170.character.data,
    createdAt: file170.character.createdAt, updatedAt: file170.character.updatedAt,
  } as unknown as Character;

  it('is written byte for byte as before, asking the server nothing', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(file170.exportedAt));
    holdListedSystems([...BUILT_IN_ROWS, exampleRow()]);
    await downloadCharacterJSON(fifthEditionCharacter);
    const { name, text } = downloaded();
    expect(text).toBe(JSON.stringify(JSON.parse(file170Text), null, 2));
    expect(name).toBe('wren_alder_20261112.json');
    expect(api.getGameSystemDefinition).not.toHaveBeenCalled();
  });

  it('is read back as the character it was written from', async () => {
    const written = exportCharacterToJSON(fifthEditionCharacter);
    expect(written.character).not.toHaveProperty('systemPackage');
    expect(validateImportedCharacter(JSON.parse(JSON.stringify(written)))).toEqual({
      valid: true,
      character: { name: 'Wren Alder', gameSystem: 'FIFTH_EDITION', data: file170.character.data },
    });
  });

  it('from 1.7.0 is imported as it always was', () => {
    holdListedSystems([...BUILT_IN_ROWS, exampleRow()]);
    expect(validateImportedCharacter(JSON.parse(file170Text))).toEqual({
      valid: true,
      character: { name: 'Wren Alder', gameSystem: 'FIFTH_EDITION', data: file170.character.data },
    });
  });
});

describe('importing a package character file', () => {
  it('stops when the package is not installed here, naming its id and version', () => {
    holdListedSystems([...BUILT_IN_ROWS]);
    expect(validateImportedCharacter(packageFile(stamp({ version: '1.2.0' })))).toEqual({
      valid: false,
      error: `This character is for the game system package "${EXAMPLE_ID}", version 1.2.0, which is not installed on this server or is disabled.`,
    });
  });

  // A disabled package is not listed, and the server takes no new character on one outside its campaign.
  it('stops for a package the page holds only by its definition', () => {
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
    expect(validateImportedCharacter(packageFile(stamp()))).toEqual({
      valid: false,
      error: `This character is for the game system package "${EXAMPLE_ID}", version 1.0.0, which is not installed on this server or is disabled.`,
    });
  });

  // An id every object has a member of finds only a package of that id.
  it.each(['constructor', 'prototype', 'hasownproperty'])('stops for a file naming the package id %s, as one not installed', (id) => {
    holdListedSystems([...BUILT_IN_ROWS, exampleRow()]);
    expect(validateImportedCharacter(packageFile(undefined, id))).toEqual({
      valid: false,
      error: `This character is for the game system package "${id}", which is not installed on this server or is disabled.`,
    });
    expect(validateImportedCharacter(packageFile(stamp({ id }), id))).toEqual({
      valid: false,
      error: `This character is for the game system package "${id}", version 1.0.0, which is not installed on this server or is disabled.`,
    });
  });

  it('proceeds with no line when the installed package has the same checksum, giving the file\'s version to send', () => {
    holdListedSystems([...BUILT_IN_ROWS, exampleRow()]);
    expect(validateImportedCharacter(packageFile(stamp()))).toEqual({
      valid: true,
      character: { name: 'Tamsin Reed', gameSystem: EXAMPLE_ID, data: { name: 'Tamsin Reed', grit: 40 } },
      packageVersion: '1.0.0',
    });
  });

  it('proceeds with a line when another version is installed', () => {
    holdListedSystems([...BUILT_IN_ROWS, exampleRow({ version: '1.1.0', checksum: OTHER_CHECKSUM })]);
    expect(validateImportedCharacter(packageFile(stamp()))).toEqual({
      valid: true,
      character: { name: 'Tamsin Reed', gameSystem: EXAMPLE_ID, data: { name: 'Tamsin Reed', grit: 40 } },
      notice: "This file was exported with version 1.0.0 of its game system, and this server has version 1.1.0. Any value this server's version has no place for is kept under Values no longer on the sheet.",
      packageVersion: '1.0.0',
    });
  });

  it('proceeds with a line when the same version is installed with another checksum', () => {
    holdListedSystems([...BUILT_IN_ROWS, exampleRow({ checksum: OTHER_CHECKSUM })]);
    expect(validateImportedCharacter(packageFile(stamp())).notice).toBe(
      "This file was exported with a different copy of version 1.0.0 of its game system than this server has. Any value this server's copy has no place for is kept under Values no longer on the sheet.",
    );
  });

  // A file made by hand, or one naming the package by its id alone.
  it('reads a file with no package details as naming the id alone', () => {
    holdListedSystems([...BUILT_IN_ROWS, exampleRow()]);
    expect(validateImportedCharacter(packageFile())).toEqual({
      valid: true,
      character: { name: 'Tamsin Reed', gameSystem: EXAMPLE_ID, data: { name: 'Tamsin Reed', grit: 40 } },
    });
    clearInstalledSystems();
    holdListedSystems([...BUILT_IN_ROWS]);
    expect(validateImportedCharacter(packageFile())).toEqual({
      valid: false,
      error: `This character is for the game system package "${EXAMPLE_ID}", which is not installed on this server or is disabled.`,
    });
  });

  it.each([
    ['null', null],
    ['a string', EXAMPLE_ID],
    ['a list', [EXAMPLE_ID, '1.0.0', EXAMPLE_CHECKSUM]],
    ['an id that is a number', stamp({ id: 7 })],
    ['no checksum', { id: EXAMPLE_ID, version: '1.0.0' }],
    ['no version', { id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM }],
    ['a version that is a number', stamp({ version: 1 })],
    ['a version of more than five digits', stamp({ version: '123456.0.0' })],
    ['a version that is markup', stamp({ version: '<img src=x onerror=alert(1)>' })],
    ['a checksum one character too long', stamp({ checksum: `${EXAMPLE_CHECKSUM}a` })],
    ['a checksum in capitals', stamp({ checksum: 'A'.repeat(64) })],
    ['an id over 40 characters', stamp({ id: 'a'.repeat(41) })],
    ['an id other than the game system', stamp({ id: 'another-package' })],
  ])('refuses package details that are %s', (_label, systemPackage) => {
    holdListedSystems([...BUILT_IN_ROWS, exampleRow()]);
    expect(validateImportedCharacter(packageFile(systemPackage))).toEqual({ valid: false, error: SYSTEM_PACKAGE_UNREADABLE });
  });

  it('refuses package details on a file of a built-in system or of none', () => {
    holdListedSystems([...BUILT_IN_ROWS, exampleRow()]);
    expect(validateImportedCharacter(packageFile(stamp(), 'FIFTH_EDITION'))).toEqual({ valid: false, error: SYSTEM_PACKAGE_UNREADABLE });
    expect(validateImportedCharacter(packageFile(stamp(), null))).toEqual({ valid: false, error: SYSTEM_PACKAGE_UNREADABLE });
  });

  it('says so in plain words', () => {
    expect(SYSTEM_PACKAGE_UNREADABLE).toBe("This file's details of its game system package are not as CozyVTT writes them, so it cannot be imported.");
  });
});

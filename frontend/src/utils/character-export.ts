/**
 * Character Export/Import Utilities
 *
 * Handles exporting characters to JSON with metadata
 * and importing characters from JSON files.
 */

import type { Character, CharacterData, SystemId } from '@/types';
import api from '@/services/api';
import { downloadTextFile } from '@/utils/download';
import { apiErrorStatus, SaidError } from '@/utils/errors';
import { canNamePackage, isGameSystem } from '@/constants/game-systems';
import { PACKAGE_CHECKSUM_PATTERN, PACKAGE_ID_PATTERN, PACKAGE_VERSION_PATTERN } from '@/constants/sheetLimits';
import { heldDefinition, listedSystem } from '@/game-systems/installedSystems';
import { normaliseGameSystem } from '@/legacy/gameSystemAliases';
import { RETIRED_GAME_SYSTEM } from '@/legacy/retiredGameSystem';

/** What the import window says of a file naming the unreleased system versions before 1.7.0 could hold. */
export const RETIRED_SYSTEM_FILE_NOTICE =
  "This file's game system is no longer supported, so the character is imported with none, as a Flexible sheet.";

/** What the import window says of a file that holds no character of ours. */
export const NOT_A_CHARACTER = 'This is not a character exported from CozyVTT. Choose one that is.';

/** What the import window says of a file whose `systemPackage` is not one an export writes. */
export const SYSTEM_PACKAGE_UNREADABLE =
  "This file's details of its game system package are not as CozyVTT writes them, so it cannot be imported.";

/** What the import window says when the list of game systems could not be fetched to check a package file against. */
export const GAME_SYSTEMS_UNCHECKED = "Could not check this server's game systems. Try again.";

/**
 * The installed game system package a character file names its game system
 * by: the package's id, and the version and checksum it was installed under
 * where the file was exported.
 */
export interface SystemPackageStamp {
  id: string;
  version: string;
  checksum: string;
}

export interface ExportMetadata {
  cozyVttVersion: string;
  exportedAt: string;
  character: {
    name: string;
    gameSystem: string | null;
    /** Only for a character of an installed package. */
    systemPackage?: SystemPackageStamp;
    data: CharacterData;
    createdAt?: string;
    updatedAt?: string;
  };
}

/**
 * The stamp of package `id`, when `version` and `checksum` are a version and
 * a checksum a package can have; null for anything else, so nothing that is
 * not one is written into a file or taken from one.
 */
function stampOf(id: unknown, version: unknown, checksum: unknown): SystemPackageStamp | null {
  if (typeof id !== 'string' || !PACKAGE_ID_PATTERN.test(id)) return null;
  if (typeof version !== 'string' || !PACKAGE_VERSION_PATTERN.test(version)) return null;
  if (typeof checksum !== 'string' || !PACKAGE_CHECKSUM_PATTERN.test(checksum)) return null;
  return { id, version, checksum };
}

/**
 * The installed package a character of `gameSystem` is exported with: its
 * version and checksum as the server lists it, or as the page holds its
 * definition (a disabled package is not listed), or else as the server
 * sends its definition now. Null for a built-in system or none, and for a
 * package the server has no definition of for this reader (404), whose file
 * then names the id alone. Any other failure to fetch it is thrown.
 */
export async function installedPackageStamp(gameSystem: SystemId | null | undefined): Promise<SystemPackageStamp | null> {
  if (!canNamePackage(gameSystem)) return null;
  const row = listedSystem(gameSystem);
  const listed = row ? stampOf(gameSystem, row.version, row.checksum) : null;
  if (listed) return listed;
  const held = heldDefinition(gameSystem);
  const fromHeld = held ? stampOf(gameSystem, held.definition.version, held.checksum) : null;
  if (fromHeld) return fromHeld;
  try {
    const reply = await api.getGameSystemDefinition(gameSystem);
    return reply.id === gameSystem ? stampOf(gameSystem, reply.definition?.version, reply.checksum) : null;
  } catch (err: unknown) {
    if (apiErrorStatus(err) === 404) return null;
    throw err;
  }
}

/**
 * Export a character to JSON format with metadata. `systemPackage` is
 * written for a character of an installed package only; a built-in
 * system's file, and one with none, are as they always were.
 */
export function exportCharacterToJSON(character: Character, systemPackage: SystemPackageStamp | null = null): ExportMetadata {
  return {
    cozyVttVersion: '1.0',
    exportedAt: new Date().toISOString(),
    character: {
      name: character.name,
      gameSystem: character.gameSystem,
      ...(systemPackage ? { systemPackage } : {}),
      data: character.data,
      createdAt: character.createdAt,
      updatedAt: character.updatedAt,
    },
  };
}

/**
 * Download a character as a JSON file, naming the installed package it is
 * on (installedPackageStamp). Rejects, writing nothing, when that cannot be
 * found out.
 */
export async function downloadCharacterJSON(character: Character): Promise<void> {
  const exportData = exportCharacterToJSON(character, await installedPackageStamp(character.gameSystem));
  const jsonString = JSON.stringify(exportData, null, 2);

  // Generate filename: character_name_YYYYMMDD.json
  const date = new Date();
  const dateStr = date.toISOString().split('T')[0].replace(/-/g, '');
  const safeName = character.name.replace(/[^a-z0-9]/gi, '_').toLowerCase();
  const filename = `${safeName}_${dateStr}.json`;

  downloadTextFile(filename, jsonString, 'application/json');
}

/**
 * Whether a parsed character file names a value that can be an installed
 * package's id, so the import window fetches the list of packages before
 * reading it. A file of a built-in system or of none asks for nothing.
 */
export function fileNamesPackage(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  const character = (data as { character?: unknown }).character;
  if (!character || typeof character !== 'object') return false;
  return canNamePackage((character as { gameSystem?: unknown }).gameSystem);
}

/** The refusal of a file of package `id` this server does not list, naming its version where the file gives one. */
function packageNotOffered(id: string, version: string | null): string {
  const named = version === null ? `"${id}"` : `"${id}", version ${version}`;
  return `This character is for the game system package ${named}, which is not installed on this server or is disabled.`;
}

/** The line over the preview of a file exported with another copy of an installed package. */
function otherCopyNotice(fileVersion: string, installedVersion: string | null): string {
  if (installedVersion !== null && PACKAGE_VERSION_PATTERN.test(installedVersion) && installedVersion !== fileVersion) {
    return `This file was exported with version ${fileVersion} of its game system, and this server has version ${installedVersion}. Any value this server's version has no place for is kept under Values no longer on the sheet.`;
  }
  return `This file was exported with a different copy of version ${fileVersion} of its game system than this server has. Any value this server's copy has no place for is kept under Values no longer on the sheet.`;
}

/**
 * Validate imported character JSON structure
 */
export function validateImportedCharacter(data: unknown): {
  valid: boolean;
  error?: string;
  character?: {
    name: string;
    gameSystem: SystemId | null;
    data: CharacterData;
  };
  /** Something the person importing should know about how the file was read. */
  notice?: string;
  /** The version of the package the file was exported under, where it names one. */
  packageVersion?: string;
} {
  // Check basic structure
  if (!data || typeof data !== 'object') {
    return { valid: false, error: NOT_A_CHARACTER };
  }

  // The argument is a file someone chose off disk, so nothing about its shape
  // can be assumed. Everything below is a check; this names what is being
  // checked for, and leaves the values `unknown` so each one still has to be.
  const candidate = data as {
    cozyVttVersion?: unknown;
    character?: { name?: unknown; gameSystem?: unknown; systemPackage?: unknown; data?: unknown };
  };

  // Check for cozyVttVersion
  if (!candidate.cozyVttVersion) {
    return { valid: false, error: NOT_A_CHARACTER };
  }

  // Check version compatibility
  const supportedVersions = ['1.0'];
  if (typeof candidate.cozyVttVersion !== 'string' || !supportedVersions.includes(candidate.cozyVttVersion)) {
    return {
      valid: false,
      error: `Unsupported cozyVttVersion: ${candidate.cozyVttVersion}. Supported versions: ${supportedVersions.join(', ')}`,
    };
  }

  // Check for character object
  if (!candidate.character || typeof candidate.character !== 'object') {
    return { valid: false, error: NOT_A_CHARACTER };
  }

  // Check required fields
  if (!candidate.character.name || typeof candidate.character.name !== 'string') {
    return { valid: false, error: 'The character in this file has no name, so it was not read. Give it one in the file, or choose another.' };
  }

  if (!candidate.character.data || typeof candidate.character.data !== 'object') {
    return { valid: false, error: NOT_A_CHARACTER };
  }

  // A file an older version exported names its system by the value that
  // version used, which is read as the new one. One naming the unreleased
  // system those versions could hold is read as having no system, as the
  // upgrade left such characters, and the window says so. A file made on an
  // instance with another game system cannot be stored here, so it is
  // refused, before the preview. No code is shown, as no system is shown by
  // its code anywhere else.
  const named = candidate.character.gameSystem || null;
  const retired = named === RETIRED_GAME_SYSTEM;
  const gameSystem = retired ? null : normaliseGameSystem(named) ?? named;
  const character = {
    name: candidate.character.name,
    data: candidate.character.data as CharacterData,
  };

  // A file of an installed package names it by its id, and an export also
  // writes the version and checksum it was installed under there. Every
  // value read here is held to what a package's can be before it is shown,
  // and shown as text. The server checks the sheet against the package it
  // has whatever the file says, and refuses a package it does not offer.
  const rawStamp = candidate.character.systemPackage;
  if (canNamePackage(gameSystem)) {
    let stamp: SystemPackageStamp | null = null;
    if (rawStamp !== undefined) {
      const { id, version, checksum } = typeof rawStamp === 'object' && rawStamp !== null && !Array.isArray(rawStamp)
        ? rawStamp as { id?: unknown; version?: unknown; checksum?: unknown }
        : {};
      stamp = stampOf(id, version, checksum);
      if (stamp === null || stamp.id !== gameSystem) return { valid: false, error: SYSTEM_PACKAGE_UNREADABLE };
    }
    // Only a listed package is offered: a disabled one is not, and the
    // server takes no new character or template on it outside its campaign.
    const row = listedSystem(gameSystem);
    if (row === undefined) return { valid: false, error: packageNotOffered(gameSystem, stamp?.version ?? null) };
    return {
      valid: true,
      character: { ...character, gameSystem },
      ...(stamp !== null && stamp.checksum !== row.checksum ? { notice: otherCopyNotice(stamp.version, row.version) } : {}),
      ...(stamp !== null ? { packageVersion: stamp.version } : {}),
    };
  }

  if (rawStamp !== undefined) return { valid: false, error: SYSTEM_PACKAGE_UNREADABLE };
  if (gameSystem !== null && !isGameSystem(gameSystem)) {
    return { valid: false, error: 'This character is for a game system this CozyVTT does not have.' };
  }

  // Return validated character data
  return {
    valid: true,
    character: { ...character, gameSystem },
    ...(retired ? { notice: RETIRED_SYSTEM_FILE_NOTICE } : {}),
  };
}

/**
 * Read and parse a JSON file
 */
export function readJSONFile(file: File): Promise<unknown> {
  return new Promise((resolve, reject) => {
    // Check file size (max 5MB)
    if (file.size > 5 * 1024 * 1024) {
      reject(new SaidError('File too large. Maximum size is 5MB'));
      return;
    }

    // Check file type
    if (file.type !== 'application/json' && !file.name.endsWith('.json')) {
      reject(new SaidError('That is not a JSON file. Choose a character exported as one.'));
      return;
    }

    const reader = new FileReader();

    reader.onload = (e) => {
      try {
        const content = e.target?.result as string;
        const parsed = JSON.parse(content);
        resolve(parsed);
      } catch {
        reject(new SaidError('This file could not be read. Choose a character exported as a JSON file.'));
      }
    };

    reader.onerror = () => {
      reject(new SaidError('Failed to read file. Choose it again, or another one.'));
    };

    reader.readAsText(file);
  });
}

/**
 * A game system package installed for a test: its row written as an import
 * writes it, and loaded into the registry as the server loads it.
 */

import { prisma } from './db';
import { bytesOf, exampleCopy, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { readSystemPackage } from '../../validators/systemPackage';
import { holdPackage, systemEntry, type PackageSystemEntry } from '../../game-systems/registry';
import { reloadInstalledSystem } from '../../services/loadedGameSystems';
import { toJson } from '../../utils/prisma-json';

export type PackageFile = ReturnType<typeof exampleCopy>;

export interface InstallOptions {
  enabled?: boolean;
  /** A change to the example package, which every test package is a copy of. */
  change?: (pkg: PackageFile) => void;
}

/** The example package under `id`, with `change` made, as the reader accepts it. */
export function packageOf(id: string, change: (pkg: PackageFile) => void = () => {}) {
  const pkg = exampleCopy();
  put(pkg, 'id', id);
  change(pkg);
  const read = readSystemPackage(bytesOf(pkg));
  if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
  return read;
}

/** Writes the package's row, or replaces the one of that id, and leaves the registry as it is. */
export async function storePackageRow(id: string, options: InstallOptions = {}): Promise<void> {
  const read = packageOf(id, options.change);
  const row = {
    builtIn: false, enabled: options.enabled ?? true, name: read.definition.name, version: read.definition.version,
    definition: toJson(read.definition), checksum: read.checksum,
  };
  await prisma.installedGameSystem.upsert({ where: { id }, create: { id, ...row }, update: row });
}

/**
 * Writes the example package's row under an id the reader refuses, as a
 * database edited by hand could hold, and asks the loader to load it.
 */
export async function storeRowUnderRefusedId(id: string): Promise<void> {
  const read = packageOf('refused-id-stand-in');
  const definition = { ...read.definition, id };
  const row = { builtIn: false, enabled: true, name: definition.name, version: definition.version, definition: toJson(definition), checksum: read.checksum };
  await prisma.installedGameSystem.upsert({ where: { id }, create: { id, ...row }, update: row });
  await reloadInstalledSystem(id);
}

/** Installs the package, or replaces the one of that id, and loads it. Answers its registry entry. */
export async function installPackage(id: string, options: InstallOptions = {}): Promise<PackageSystemEntry> {
  await storePackageRow(id, options);
  await reloadInstalledSystem(id);
  const entry = systemEntry(id);
  if (entry.kind !== 'package') throw new Error(`The package ${id} was not loaded`);
  return entry;
}

/** Removes the package's row, with every character, template, creature and campaign on it, and its entry. */
export async function uninstallPackage(id: string): Promise<void> {
  await prisma.creatureTemplate.deleteMany({ where: { gameSystem: id } });
  await prisma.character.deleteMany({ where: { gameSystem: id } });
  await prisma.characterTemplate.deleteMany({ where: { gameSystem: id } });
  await prisma.campaign.deleteMany({ where: { gameSystem: id } });
  await prisma.installedGameSystem.deleteMany({ where: { id } });
  holdPackage(id, null);
}

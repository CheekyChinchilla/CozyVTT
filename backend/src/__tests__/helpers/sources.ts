/** The server's own source files, for the checks that read them. */

import { readdirSync } from 'fs';
import { join, resolve } from 'path';

export const SRC = resolve(__dirname, '../..');

/** Every source file of a folder and those in it, the tests aside. */
export function sourcesIn(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith('__') ? [] : sourcesIn(path);
    return entry.name.endsWith('.ts') && !/\.(test|d)\.ts$/.test(entry.name) ? [path] : [];
  });
}

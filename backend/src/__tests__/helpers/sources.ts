/** The server's own source files, for the checks that read them. */

import { readdirSync, readFileSync } from 'fs';
import { join, relative, resolve } from 'path';
import ts from 'typescript';

export const SRC = resolve(__dirname, '../..');

/** Every source file of a folder and those in it, the tests aside. */
export function sourcesIn(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith('__') ? [] : sourcesIn(path);
    return entry.name.endsWith('.ts') && !/\.(test|d)\.ts$/.test(entry.name) ? [path] : [];
  });
}

export const parsed = (file: string): ts.SourceFile => ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);

/** Where `node` stands: its file and its line. */
export function whereIs(node: ts.Node): string {
  const source = node.getSourceFile();
  return `${relative(SRC, source.fileName)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
}

/** Whether a comment above `node`, or above what it is part of, has `words`: how an exception to a check gives its reason beside the code. */
export function saysBeside(node: ts.Node, words: string): boolean {
  const text = node.getSourceFile().getFullText();
  for (let at = node; at.parent; at = at.parent) {
    if (ts.getLeadingCommentRanges(text, at.getFullStart())?.some(({ pos, end }) => text.slice(pos, end).includes(words))) return true;
  }
  return false;
}

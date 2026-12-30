import { expect, it } from 'vitest';
import ts from 'typescript';
import { attributeOf, nodesThat, saysBeside, whereIs } from '@/test/sources';

/**
 * A text the server keeps has a longest length, and a person typing past it
 * was told only once they had sent it. Every box for such a text stops at the
 * limit, and takes it from a file the server's own copy is held to
 * (keepInStep.test.ts on the server), so no page writes a limit of its own.
 *
 * Asked of every text box of every component. One whose text is kept nowhere,
 * or is held some other way, says so in a comment in its tag: "No shared
 * limit", and why. A box to search with needs none.
 */

/** Where a shared limit comes from: files that exist on both sides, held to each other. */
const SHARED = /^@\/(?:constants\/\w+Limits|utils\/(?:validation|documentLimits|dice-parser))$/;

const BOXES = ['input', 'textarea', 'Input', 'Textarea'];
/** Boxes no text is typed in, and those for a password: cut to a length without a word, it would be another password. */
const OTHER_KINDS = /['"](?:number|checkbox|radio|file|range|color|hidden|date|submit|button|password)['"]/;

/** The boxes of components/ui are what the others are made of. */
const isTextBox = (node: ts.Node): node is ts.JsxOpeningLikeElement => ts.isJsxOpeningLikeElement(node) && BOXES.includes(node.tagName.getText())
  && !OTHER_KINDS.test(attributeOf(node, 'type') ?? '') && attributeOf(node, 'readOnly') === null && !node.getSourceFile().fileName.startsWith('components/ui/');
const isSearch = (box: ts.JsxOpeningLikeElement): boolean => ['aria-label', 'placeholder'].some((name) => /search/i.test(attributeOf(box, name) ?? ''));

/** The module a name of this file is imported from. */
function importedFrom(source: ts.SourceFile, name: string): string {
  const from = source.statements.filter(ts.isImportDeclaration).find(({ importClause }) => {
    const named = importClause?.namedBindings;
    return named && ts.isNamedImports(named) && named.elements.some((element) => element.name.text === name);
  });
  return from && ts.isStringLiteral(from.moduleSpecifier) ? from.moduleSpecifier.text : '';
}

/** Whether a box's limit is made of shared limits alone: every constant in it imported from a shared file, and no number written here. */
function isShared(box: ts.JsxOpeningLikeElement): boolean {
  const limit = attributeOf(box, 'maxLength') ?? '';
  const constants = limit.match(/\b[A-Z][A-Z0-9_]+\b/g) ?? [];
  return !/\b\d/.test(limit) && constants.length > 0 && constants.every((name) => SHARED.test(importedFrom(box.getSourceFile(), name)));
}

it('stops every text box at the length the server keeps, from the file both sides share', () => {
  const boxes = nodesThat(isTextBox);
  expect(boxes).not.toHaveLength(0);
  expect(boxes.filter((box) => !isShared(box) && !isSearch(box) && !saysBeside(box, 'No shared limit')).map(whereIs)).toEqual([]);
});

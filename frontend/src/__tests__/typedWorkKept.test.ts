/**
 * Every form that sends what is typed in it keeps it when the page turns out
 * to be signed out.
 *
 * A request refused for want of a sign-in loads the sign-in page, and takes a
 * form with it unless the form says that it holds something
 * (hooks/useUnsavedWorkGuard, components/common/KeptWhileSignedOut). A form
 * that forgets to say so looks right until somebody loses an hour's work. So
 * every file with a box to type in holds the page, or says in a comment why it
 * does not: "Not kept here". Tick boxes, lists to choose from and sliders are
 * not typed in.
 */
import { expect, it } from 'vitest';
import ts from 'typescript';
import { attributeOf, nodesThat, SOURCES } from '@/test/sources';

const HOLDS = /\b(useUnsavedWorkGuard|useReportUnsaved|holdUnsavedWork)\(|<KeptWhileSignedOut\b/;
/** Parts, which hand each keystroke to the form they are in, and pages for somebody not signed in, where a refusal loads no other page. */
const ELSEWHERE = /^(?:components\/(?:ui|character-sheets|campaign\/npc-stat-blocks)|game-systems|pages\/auth)\//;
const BOXES = ['input', 'textarea', 'Input', 'NumberField', 'ListField', 'CurrentPasswordInput'];
const NOT_TYPED = /^['"](?:checkbox|radio|file|range|button|submit|reset|hidden|image)['"]$/;

const takesTyping = (node: ts.Node): node is ts.JsxOpeningLikeElement => ts.isJsxOpeningLikeElement(node) && (attributeOf(node, 'contentEditable') !== null
  || (BOXES.includes(node.tagName.getText()) && attributeOf(node, 'readOnly') !== '' && !NOT_TYPED.test(attributeOf(node, 'type') ?? '')));

it('keeps what is typed in every form, or says why it need not', () => {
  const typedIn = SOURCES.filter((source) => nodesThat(takesTyping, [source]).length > 0);
  expect(typedIn).not.toHaveLength(0);
  const open = typedIn.filter(({ fileName, text }) => !ELSEWHERE.test(fileName) && !HOLDS.test(text) && !text.includes('Not kept here'));
  expect(open.map(({ fileName }) => fileName), 'Hold the page while something is typed there: components/common/KeptWhileSignedOut').toEqual([]);
});

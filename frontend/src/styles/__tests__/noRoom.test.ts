/**
 * A region kept in the page for a screen reader takes no room while it has
 * nothing to say.
 *
 * Out of the flow, a flex or grid gap passes over it. A `space-y` box spaces
 * each child but its last from the next one, so the element before an empty
 * region at the end of such a box would keep that space below it: the rule
 * takes it back. jsdom applies no stylesheet, so this reads the rule and
 * asks the page which elements its selector picks.
 */
import { it, expect } from 'vitest';
import indexCss from '../../index.css?raw';

const css = indexCss.replace(/\/\*[\s\S]*?\*\//g, '');
const utility = /@utility no-room \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';

/** The ids of the elements that give up the space below them, in a box holding `inside`. */
function givingUp(inside: string): string[] {
  const written = /([^{};]*&[^{};]*)\{\s*margin-block-end:\s*0;/.exec(utility)?.[1].trim();
  if (!written) throw new Error('no rule takes the space back');
  // As the class is used, `empty:no-room`; :where() gives it no weight, which matching does not ask about.
  const selector = written.split('&').join('.empty\\:no-room:empty').replace(/^:where\(([\s\S]*)\)$/, '$1');
  const box = document.createElement('div');
  box.innerHTML = inside;
  // The regions carry no id: one that gives up its own margin changes nothing.
  return [...box.querySelectorAll('[id]')].filter((element) => element.matches(selector)).map((element) => element.id);
}

const quiet = '<p class="empty:no-room"></p>';
const speaking = '<p class="empty:no-room">Full.</p>';

it('takes an empty region out of the flow', () => {
  expect(utility).toContain('@apply sr-only;');
});

it('takes back the space below the element before an empty region that ends a box', () => {
  expect(givingUp(`<i id="rows"></i><button id="add"></button>${quiet}`)).toEqual(['add']);
  // Two at the end, as under a table's columns and its rows.
  expect(givingUp(`<button id="add"></button>${quiet}${quiet}`)).toEqual(['add']);
});

it('leaves the space where something follows: the region with its words in it, or another part', () => {
  expect(givingUp(`<button id="add"></button>${speaking}`)).toEqual([]);
  expect(givingUp(`<button id="add"></button>${quiet}<i id="next"></i>`)).toEqual([]);
  expect(givingUp(`<button id="add"></button>${quiet}${speaking}`)).toEqual([]);
});

// It weighs nothing, so an element's own margin class (mb-2) still counts.
it('weighs nothing against a margin of the element\'s own', () => {
  expect(utility).toMatch(/:where\([^{]*&[^{]*\)\s*\{\s*margin-block-end:\s*0;/);
});

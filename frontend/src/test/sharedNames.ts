const wordsOf = (element: Element): string => [
  element.textContent ?? '',
  ...[...element.querySelectorAll('img')].map((picture) => picture.alt),
].join(' ').replace(/\s+/g, ' ').trim();

/** What a screen reader calls a button, a link or a box, near enough to tell two of them apart. */
export function nameOf(control: Element): string {
  const said = control.getAttribute('aria-label');
  if (said) return said;
  const pointed = (control.getAttribute('aria-labelledby') ?? '').split(' ').filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();
  if (pointed) return pointed;
  const labels = 'labels' in control ? [...((control as HTMLInputElement).labels ?? [])].map(wordsOf).join(' ').trim() : '';
  if (labels) return labels;
  return (/^(?:INPUT|SELECT|TEXTAREA)$/.test(control.tagName) ? '' : wordsOf(control)) || control.getAttribute('title') || control.getAttribute('placeholder') || '';
}

/** What a screen reader says it is: a tab and a box of one name are heard apart. */
const kindOf = (control: Element) => control.getAttribute('role') ?? (control.tagName === 'INPUT' ? (control as HTMLInputElement).type : control.tagName.toLowerCase());

const CONTROLS = ['button', 'a[href]', 'input:not([type="hidden"]):not([type="file"])', 'select', 'textarea',
  ...['button', 'link', 'checkbox', 'switch', 'radio', 'tab', 'menuitem', 'option', 'slider'].map((role) => `[role="${role}"]`)].join(', ');

/** The names that two or more buttons, links and boxes of one kind under `root` have, the groups they are in left out: a list of the page's buttons does not say those. */
export function sharedNames(root: ParentNode = document): string[] {
  const controls = [...root.querySelectorAll(CONTROLS)]
    .filter((control) => !control.closest('[aria-hidden="true"], [hidden]'))
    .map((control) => ({ heard: `${kindOf(control)} ${nameOf(control)}`, name: nameOf(control) }));
  const heard = controls.map((control) => control.heard);
  return [...new Set(controls.filter((control, index) => heard.indexOf(control.heard) !== index).map((control) => control.name))].sort();
}

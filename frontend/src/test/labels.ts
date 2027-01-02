/** The words of each label under `root` that belongs to no box, so that a click on it does nothing. */
export function labelsWithNoBox(root: ParentNode = document): string[] {
  return [...root.querySelectorAll('label')].filter((label) => label.control === null).map((label) => label.textContent ?? '');
}

/**
 * What a refused package is answered with: where in the file, and why.
 *
 * A path is written by one function, here, whichever stage found the issue.
 * A key the format names is written as it is. Any other key is the file's
 * own text, so it is written in quotes, in a few safe characters and cut
 * short; the quotes also keep a key that holds a dot in one piece.
 */

export interface PackageIssue {
  /** Where in the file: keys and list positions with dots between them; empty for the file as a whole. */
  path: string;
  /**
   * Why, as a sentence. It repeats nothing of the file but an id, which holds
   * only lowercase letters, digits and underscores, or, for a file that is not
   * JSON, up to 40 characters of the line around its first mistake, with any
   * character a person cannot see as a question mark.
   */
  reason: string;
}

/** A place in the file: the keys and list positions that lead to it. */
export type PackagePath = readonly PropertyKey[];

/** The most issues a refusal lists. A file with more is refused with the first of them. */
export const PACKAGE_ISSUES_LISTED = 50;

/** The most characters of a key of the file's own that a path shows. */
const STEP_MAX = 60;

/** The most characters of a path, before the mark that it was cut. */
const PATH_MAX = 500;

/** A key written as it is: a name as the format's keys and ids are, which cannot be taken for a list position. */
const PLAIN_KEY = /^[A-Za-z_][A-Za-z0-9_-]{0,59}$/;

function step(key: PropertyKey): string {
  if (typeof key === 'number') return String(key);
  const text = String(key);
  if (PLAIN_KEY.test(text)) return text;
  const safe = text.slice(0, STEP_MAX).replace(/[^A-Za-z0-9 _.-]/g, '?');
  return `"${safe}${text.length > STEP_MAX ? '...' : ''}"`;
}

/** A path as text: `sheet.sections.0.fields.2.id`, or `lookups."a.b"` for a key of the file's own. */
export function pathText(path: PackagePath): string {
  const text = path.map(step).join('.');
  return text.length > PATH_MAX ? `${text.slice(0, PATH_MAX)}...` : text;
}

export const packageIssue = (path: PackagePath, reason: string): PackageIssue => ({ path: pathText(path), reason });

/** The issues a stage finds, up to the most a refusal lists. */
export class Issues {
  readonly found: PackageIssue[] = [];

  get full(): boolean {
    return this.found.length >= PACKAGE_ISSUES_LISTED;
  }

  add(path: PackagePath, reason: string): void {
    if (!this.full) this.found.push(packageIssue(path, reason));
  }
}

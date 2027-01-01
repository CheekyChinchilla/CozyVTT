import './issueWords';
import type { z } from 'zod';
import { fieldInWords, fieldSentence, saysOfTheField } from '../utils/rules/fieldInWords';
import { surfaceUnionChecks } from './game-systems/unionIssues';

type Issue = Pick<z.core.$ZodIssue, 'message' | 'path'>;

/** What is wrong where nothing says which field it is. */
const WHOLE = 'What was sent';

/** Where an issue is, from `root` down. */
const placeOf = ({ path }: Issue, root: string): string => [...(root ? [root] : []), ...path.map(String)].join('.');

/**
 * One problem as a sentence that names its field: "Token notes can be at
 * most 5,000 characters". `root` is the name of what was parsed, where that
 * is itself a field.
 */
export function issueSentence(issue: Issue, root = ''): string {
  const place = placeOf(issue, root);
  return fieldSentence(fieldInWords(place) || !saysOfTheField(issue.message) ? place : WHOLE, issue.message);
}

/**
 * The first problem of a refused request. A message a schema words as a
 * sentence stays as it is; any other, such as "Must be a number", says
 * nothing of where, so it is read on from the name of its field.
 */
export function firstIssueMessage(error: z.ZodError, fallback = 'Invalid request', root = ''): string {
  const [issue] = surfaceUnionChecks(error.issues);
  if (!issue) return fallback;
  return saysOfTheField(issue.message) ? issueSentence(issue, root) : issue.message;
}

/** The most problems one message names. A body can have one for every value in it, and the first of them say what is wrong. */
export const ISSUES_IN_ONE_MESSAGE = 20;

/**
 * A refused request's problems as one message, each naming the field it is
 * about: "Stat block traits 1 description can be at most 5,000 characters".
 * The creature and token template forms show it as it comes, and a stat
 * block has dozens of fields. Past ISSUES_IN_ONE_MESSAGE of them it names
 * the first and counts the rest: "...; and 12 more".
 */
export function issueMessages(error: z.ZodError): string {
  const issues = surfaceUnionChecks(error.issues);
  const named = issues.slice(0, ISSUES_IN_ONE_MESSAGE).map((issue) => issueSentence(issue));
  const more = issues.length - named.length;
  return [...named, ...(more > 0 ? [`and ${more.toLocaleString('en-US')} more`] : [])].join('; ');
}

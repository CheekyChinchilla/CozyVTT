import { describe, expect, it } from 'vitest';
import { AxiosError } from 'axios';
import ts from 'typescript';
import { DownloadCutOff } from '../errors';
import { downloadFailure } from '../downloadFailure';
import { nodesThat, saysBeside, whereIs } from '@/test/sources';

const refusal = (status: number, data: unknown) => Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data } });

describe('downloadFailure', () => {
  it('says the server\'s own refusal as it was sent', () => {
    expect(downloadFailure(refusal(403, { message: 'Only the GM can export a campaign.' }), 'export the campaign')).toBe('Only the GM can export a campaign.');
    expect(downloadFailure(new DownloadCutOff('It stopped.'), 'export the campaign')).toBe('It stopped.');
  });

  it('says whose answer it was, and what to do, for one that is not the server\'s', () => {
    for (const data of [null, '<html><h1>502 Bad Gateway</h1></html>', { message: { not: 'words' } }, { message: '' }]) {
      const said = downloadFailure(refusal(502, data), 'export the campaign');
      expect(said).toBe(
        'Failed to export the campaign. Something in front of the server, such as a proxy, answered in its place (error 502). Try again in a moment, and tell whoever runs this server if it goes on.'
      );
    }
  });

  it('says what to do where no answer came, or the file could not be written', () => {
    for (const err of [new TypeError('Failed to fetch'), new AxiosError('Network Error', 'ERR_NETWORK')]) {
      expect(downloadFailure(err, 'export the map')).toBe('Failed to export the map. No answer came from the server. Check your connection, then try again.');
    }
    expect(downloadFailure(new DOMException('full', 'QuotaExceededError'), 'export the map')).toMatch(/could not be written\. Check that there is room/);
  });
});

/**
 * Every place that hands a person a file says a failure through
 * downloadFailure, so none stops at what failed. Found from the code: each
 * call that saves a file, or opens the address of one. One with no failure of
 * the page's to tell says so beside it: "Tells no failure", and why.
 */
describe('a file that could not be handed over', () => {
  /** What saves a file, or gives the address of one: the two at the bottom, and all that ends in them. */
  const SAVERS = new Set(['saveBlob', 'downloadTextFile']);
  const ADDRESSES = /DownloadUrl$/;

  const nameOf = (call: ts.CallExpression): string => {
    const called = call.expression;
    return ts.isPropertyAccessExpression(called) ? called.name.text : called.getText();
  };

  /** The function a call is made in, by its name: a method, a declaration, or a function kept under a name. */
  function madeIn(node: ts.Node): string | null {
    for (let at: ts.Node | undefined = node.parent; at; at = at.parent) {
      if ((ts.isMethodDeclaration(at) || ts.isFunctionDeclaration(at)) && at.name) return at.name.getText();
      if (ts.isVariableDeclaration(at) && at.initializer && /=>/.test(at.initializer.getText())) return at.name.getText();
    }
    return null;
  }

  const calls = (names: ReadonlySet<string>): ts.CallExpression[] => nodesThat(ts.isCallExpression).filter((call) => names.has(nameOf(call)) || ADDRESSES.test(nameOf(call)));

  /** Whether the call's failure is caught where it is made, by words of downloadFailure's. */
  function told(call: ts.CallExpression): boolean {
    for (let at: ts.Node | undefined = call; at; at = at.parent) {
      if (ts.isTryStatement(at) && at.catchClause) return /\bdownloadFailure\(/.test(at.catchClause.getText());
      if (ts.isCallExpression(at) && nameOf(at) === 'catch') return /\bdownloadFailure\(/.test(at.arguments[0]?.getText() ?? '');
    }
    return false;
  }

  /** Where a file is made or its address given for the caller to answer for: the shared services and helpers. */
  const PASSED_ON = /^(services|utils)\//;
  const isPassedOn = (call: ts.CallExpression): boolean => PASSED_ON.test(call.getSourceFile().fileName);

  // A page asks a service, whose method asks another: each that ends in a saved file saves one.
  for (let before = -1; before !== SAVERS.size;) {
    before = SAVERS.size;
    for (const call of calls(SAVERS)) {
      const by = isPassedOn(call) ? madeIn(call) : null;
      if (by) SAVERS.add(by);
    }
  }

  it('is told with what to do next', () => {
    const places = calls(SAVERS).filter((call) => !isPassedOn(call));
    expect(places).not.toHaveLength(0);
    expect(places.filter((call) => !told(call) && !saysBeside(call, 'Tells no failure')).map(whereIs)).toEqual([]);
  });
});

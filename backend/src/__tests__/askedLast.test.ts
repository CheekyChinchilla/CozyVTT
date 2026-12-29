/**
 * Who sent a change is asked again once it has waited (services/gmNow.ts,
 * services/platformAdmins.ts), and that is asked last: a change that asks and
 * then waits once more is made for somebody who may have signed out, or lost
 * their role, in that wait.
 *
 * A change made by changeThatWaits asks for each lock for a moment only, and
 * is begun again from its start, its asking included, where it does not get
 * one. So what it asks is never older than that moment, until it calls
 * `waitForTheRest`: from there on it waits for seconds. Those, and the
 * transactions made another way, are found in the source here, and the last
 * thing each does is to ask. One that asks nobody says why.
 */

import { readdirSync, readFileSync } from 'fs';
import { join, relative, resolve } from 'path';
import ts from 'typescript';

const SRC = resolve(__dirname, '..');

/** What asks whether the sender of a change may make it still. Each throws where they may not, which undoes the change. */
const ASKS = new Set(['stillSentBy', 'holdToSignIn', 'holdToAdmin', 'holdToGm', 'holdToWhoAsked', 'mayStill']);
/** What is handed a change and asks after it. */
const ASKS_AFTER = new Set(['keptForAdmin']);

/** The transactions that ask nobody last, by the function each is in, and why not. */
const ASKS_NOBODY: Record<string, string> = {
  'services/changeThatWaits.ts changeThatWaits': 'it is handed the change, which asks',
  'services/installedGameSystems.ts listGameSystems': 'reads the list, and changes nothing',
  'services/installedGameSystems.ts changeHoldingLock': 'it is handed the change, which asks (below)',
  'services/installedGameSystems.ts readingAsOfNow': 'reads for a preview, and changes nothing',
  'services/installedGameSystems.ts heaviestAccountsOn': 'reads, and asks before it reads whom to name',
  'services/adminMfaPolicy.ts restartAdminMfaGrace': 'the server\'s own line in the log, of a change that is made already',
  'services/sharedDocumentPictures.ts keepWhatWasRead': 'the server\'s own note of what a file names',
  'middleware/apiKeys.ts authenticateApiKey': 'the server\'s own note of when a key was used',
  'utils/serializable.ts inSerializableTransaction': 'it is handed the change, which asks',
  'legacy/storedHorrorD100Sheets.ts convertOne': 'the server\'s own, before it answers anybody',
  'scripts/migrate-sheet-fields.ts migrateSheetFields': 'run by hand on the server',
};

/** The changes of a map that say nothing of who may still make them, by the function each is in, and why not. */
const MAPS_FOR_NOBODY: Record<string, string> = {
  'websocket/handlers/initiative.ts setTokenInitiative': 'asks under the map\'s lock, and writes nothing but the map\'s own row, which it has by then',
  'websocket/handlers/initiative.ts clearStoredInitiative': 'the server\'s own, of an order that has changed already',
  'websocket/handlers/tokens.ts registerTokenHandlers': 'asks under the map\'s lock, and writes nothing but the map\'s own row, which it has by then',
  'services/characterPictures.ts repaintMap': 'asks under the map\'s lock, and writes nothing but the map\'s own row, which it has by then',
  'scripts/migrate-asset-urls.ts migrateTokenAssetUrls': 'run by hand on the server',
};

function sourcesIn(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith('__') ? [] : sourcesIn(path);
    return entry.name.endsWith('.ts') && !/\.(test|d)\.ts$/.test(entry.name) ? [path] : [];
  });
}

type Func = ts.ArrowFunction | ts.FunctionExpression;
const isFunc = (node: ts.Node | undefined): node is Func => node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));

/** What a call names: `b` of `a.b()`, and `b` of `b()`. */
const nameOf = ({ expression }: ts.CallExpression): string => (ts.isPropertyAccessExpression(expression) ? expression.name.text : expression.getText());

/** The function of the file's own that a node is in: the outermost with a name. */
function placeOf(node: ts.Node, file: string): string {
  let name = '';
  for (let at: ts.Node | undefined = node; at; at = at.parent) {
    if (ts.isFunctionDeclaration(at) && at.name) name = at.name.text;
    if (ts.isVariableDeclaration(at) && ts.isIdentifier(at.name) && ts.isSourceFile(at.parent.parent.parent)) name = at.name.text;
  }
  return `${relative(SRC, file)} ${name || node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line}`;
}

/** Whether the last thing `change` waits for, on each way through it, is to ask who sent it. */
function asksLast(change: Func): boolean {
  const awaited: ts.AwaitExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node) && node !== change) return;
    ts.forEachChild(node, visit);
    if (ts.isAwaitExpression(node)) awaited.push(node);
  };
  visit(change);
  const isAsk = (node: ts.AwaitExpression | undefined): boolean => node !== undefined && ts.isCallExpression(node.expression) && ASKS.has(nameOf(node.expression));
  const last = awaited.at(-1);
  // Of an if and its else, both ask.
  const branch = last && ts.isExpressionStatement(last.parent) && ts.isIfStatement(last.parent.parent) ? last.parent.parent : undefined;
  if (branch?.elseStatement && last && branch.elseStatement === last.parent && !isAsk(awaited.at(-2))) return false;
  return isAsk(last);
}

interface Found { place: string; asks: boolean }
const found = { rest: [] as Found[], transactions: [] as Found[], maps: [] as Found[], holdingLock: [] as Found[] };

for (const file of sourcesIn(SRC)) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const visit = (node: ts.Node): void => {
    ts.forEachChild(node, visit);
    if (!ts.isCallExpression(node)) return;
    const name = nameOf(node);
    const place = placeOf(node, file);
    const change = node.arguments.find(isFunc);
    const handed = node.arguments.some((argument) => ts.isCallExpression(argument) && ASKS_AFTER.has(nameOf(argument)));
    if ((name === 'changeThatWaits' || name === 'changeInTurn') && change && change.parameters.length > 1) found.rest.push({ place, asks: asksLast(change) });
    if (name === '$transaction' && !ts.isArrayLiteralExpression(node.arguments[0])) found.transactions.push({ place, asks: handed || (change !== undefined && asksLast(change)) });
    if (name === 'changeHoldingLock') found.holdingLock.push({ place, asks: handed });
    if (ASKS_AFTER.has(name)) found.holdingLock.push({ place, asks: change !== undefined });
    if (name === 'withMapsLocked' && !place.startsWith('utils/mapTokens.ts')) {
      const options = node.arguments[2];
      const given = options && ts.isObjectLiteralExpression(options) ? options.properties.map((property) => property.name?.getText()) : [];
      found.maps.push({ place, asks: given.includes('mayStill') });
    }
  };
  visit(source);
}

const silent = (all: Found[]): string[] => [...new Set(all.filter(({ asks }) => !asks).map(({ place }) => place))].sort();

it('asks last in each change that waits for the rest of what it needs', () => {
  expect(found.rest.map(({ place }) => place).sort()).toEqual([
    'services/accountDeletion.ts deleteAccount', 'services/campaignDeletion.ts deleteCampaignAndFiles',
    'services/campaignImporter.ts importCampaign', 'utils/mapTokens.ts withMapsLocked',
  ]);
  expect(silent(found.rest)).toEqual([]);
});

it('asks last in each transaction that waits in its own way, or says why it asks nobody', () => {
  expect(found.transactions.length).toBeGreaterThan(Object.keys(ASKS_NOBODY).length);
  expect(silent(found.transactions)).toEqual(Object.keys(ASKS_NOBODY).sort());
  expect(silent(found.holdingLock)).toEqual([]);
});

it('is told by each change of a map who may still make it, or why nobody is asked', () => {
  expect(silent(found.maps)).toEqual(Object.keys(MAPS_FOR_NOBODY).sort());
});

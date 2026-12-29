/**
 * Every list the backend reads is sorted, and to its end.
 *
 * Rows that nothing sorts, or that are equal in what they are sorted by, come
 * in any order, another one each time once a row has been changed, and a page
 * of a list then repeats an entry of the page before or leaves one out. So what
 * a query sorts by ends in something no two rows share: their id. A read whose
 * order shows nowhere is named here, with why.
 */

import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';
import ts from 'typescript';

const SRC = join(__dirname, '..');

/** The sorts that may end in something else, and why. */
const OTHERWISE = {
  onlyTheValueIsRead: [
    "services/adminMfaPolicy.ts: { createdAt: 'asc' }",
    "services/adminMfaPolicy.ts: { createdAt: 'desc' }",
    "services/sessionState.ts: { sessionNumber: 'desc' }",
  ],
  oneRowForEach: ["routes/admin.ts: { type: 'asc' }", "services/assetGrounds.ts: { campaignId: 'asc' }"],
};
/** The reads of many rows that nothing sorts, by where each is made and what it reads, and why its order shows nowhere. */
const IN_NO_ORDER = {
  // Only looked up in, counted, or asked whether any row fits.
  aSet: [
    'routes/admin.ts GET /activity: user',
    'routes/assets.ts GET /: campaignMembership',
    'routes/campaigns.ts GET /:campaignId/invitable-users: campaignInvitation',
    'routes/campaigns.ts GET /:campaignId/invitable-users: campaignMembership',
    'routes/maps.ts POST /:id/tokens/move: map',
    'services/accountDeletion.ts deleteAccount: campaignDocument',
    'services/accountDeletion.ts personalUploadUses: asset',
    'services/assetRemoval.ts mayRemoveAsset: campaignMembership',
    'services/assetUsage.ts assetUsageFor: campaignMembership',
    'services/assetUsage.ts documentUses: campaign',
    'services/assetUsage.ts documentUses: campaignDocument',
    'services/assetUsage.ts documentsShowing: user',
    'services/assetUsage.ts documentsThatMayShow: campaignMembership',
    'services/assetUsage.ts documentsThatMayShow: documentPicture',
    'services/assetUsage.ts theirTokensOnTables: campaignMembership',
    'services/assetUsage.ts usedByATemplate: characterTemplate',
    'services/campaignDeletion.ts documentsRead: campaignMembership',
    'services/orphanedFiles.ts namedFileNames: asset',
    'services/permissions.ts assetChangeFactsFor: campaignMembership',
    'services/permissions.ts assetUsedInUserCampaign: campaign',
    'services/permissions.ts assetUsedInUserCampaign: campaignMembership',
    'services/permissions.ts assetUsedInUserCampaign: campaignMembership',
    'services/permissions.ts assetUsedInUserCampaign: character',
    'services/permissions.ts assetUsedInUserCampaign: creatureTemplate',
    'services/permissions.ts assetUsedInUserCampaign: map',
    'services/permissions.ts assetUsedInUserCampaign: map',
    'services/permissions.ts assetUsedInUserCampaign: tokenTemplate',
    'services/permissions.ts mapPictureAssetIdsHiddenFrom: asset',
    'services/permissions.ts mapPictureHiddenInCampaign: map',
    'services/permissions.ts picturesAtTables: campaignMembership',
    'services/permissions.ts tablesOf: campaign',
    'services/permissions.ts tablesOf: campaignMembership',
    'services/permissions.ts tablesOf: map',
    'services/retiredSheetValues.ts retireStoredSheets: user',
    'services/sharedDocumentPictures.ts namedByUnread: asset',
    'services/sharedDocumentPictures.ts picturesInSharedDocuments: asset',
    'services/sharedDocumentPictures.ts picturesInSharedDocuments: campaignDocument',
    'services/sharedDocumentPictures.ts picturesInSharedDocuments: campaignMembership',
    'services/sharedDocumentPictures.ts picturesInSharedDocuments: documentPicture',
    'services/sharedDocumentPictures.ts readSomeUnreadDocuments: campaignDocument',
    'utils/spirit-layer.ts PLANES_SELECT: memberships',
    'utils/spirit-layer.ts getSpiritVisibilityAcrossCampaigns: campaign',
    'utils/spirit-layer.ts getSpiritVisibilityAcrossCampaigns: campaignMembership',
    'utils/spirit-layer.ts getSpiritVisibilityBatch: campaignMembership',
    'websocket/shared.ts readForPages: mapExploration',
  ],
  // Put in order by what the rows are used for.
  sortedOnceRead: [
    'routes/leftCampaigns.ts getLeftCampaignNotes: personalNote',
    'services/assetUsage.ts documentsThatMayShow: asset',
    'services/campaignArchiveAssets.ts addThose: asset',
    'services/campaignArchiveAssets.ts assetsForArchive: asset',
    'services/campaignArchiveData.ts creaturesFile: creatureTemplate',
    'services/campaignArchiveData.ts tokenTemplatesFile: tokenTemplate',
    'websocket/handlers/exploration.ts deleteExplored: mapExploration',
  ],
  // Read by the ids of a sorted list, and put in its order (utils/rowsAtOnce.ts).
  inTheOrderOfTheirIds: [
    'routes/campaigns.ts GET /:campaignId/characters: character',
    'routes/creatures.ts readCreatures: creatureTemplate',
    'routes/tokenTemplates.ts GET /: tokenTemplate',
    'services/campaignLists.ts readAdminsCampaigns: campaign',
    'services/campaignLists.ts readMembersCampaigns: campaign',
    'services/gameSystemRemoval.ts walkPackage: character',
    'services/gameSystemRemoval.ts walkPackage: characterTemplate',
  ],
  // The query can find one row and no more.
  oneRowAtMost: [
    'routes/assets.ts PATCH /:id/scope: memberships',
    'routes/campaigns.ts POST /: memberships',
    'routes/campaigns.ts transferGMSeat: memberships',
    'services/accountDeletion.ts removePersonalFile: asset',
  ],
};
/** What no two rows of a table share. */
const UNIQUE = ['id', 'creatureId'];

const productFiles = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
  const path = join(folder, entry.name);
  if (entry.isDirectory()) return /^__(tests|mocks)__$/.test(entry.name) ? [] : productFiles(path);
  return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
}).sort();

/** The name a sort's last entry goes by: null where that cannot be read here. */
function lastSortedBy(sort: ts.Expression): string | null {
  if (ts.isArrayLiteralExpression(sort)) return sort.elements.length === 0 ? null : lastSortedBy(sort.elements[sort.elements.length - 1]);
  if (!ts.isObjectLiteralExpression(sort) || sort.properties.length !== 1) return null;
  return sort.properties[0].name?.getText() ?? null;
}

const parsed = (path: string): ts.SourceFile => ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
const propertyOf = (object: ts.ObjectLiteralExpression, name: string) => object.properties.find((property) => property.name?.getText() === name);

/** The sorts written out in a file, each as it stands there. One made elsewhere (`DRAWING_ORDER`) is not among them. */
function sortsIn(path: string): { at: string; by: string | null }[] {
  const source = parsed(path);
  const found: { at: string; by: string | null }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && node.name.getText() === 'orderBy' && (ts.isArrayLiteralExpression(node.initializer) || ts.isObjectLiteralExpression(node.initializer))) {
      const spread = ts.isArrayLiteralExpression(node.initializer) && node.initializer.elements.some(ts.isSpreadElement);
      if (!spread) found.push({ at: `${relative(SRC, path)}: ${node.initializer.getText()}`, by: lastSortedBy(node.initializer) });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** The lists a row of any table has of another's: what a query reads whole with the row unless it says otherwise. */
const SCHEMA = readFileSync(join(SRC, '../prisma/schema.prisma'), 'utf8');
const LISTS_OF_A_ROW = new Set([...SCHEMA.matchAll(/^ +(\w+) +(\w+)\[\]/gm)].filter(([, , of]) => SCHEMA.includes(`\nmodel ${of} {`)).map(([, name]) => name));
/** The parts of a query that name such a list and read none. */
const READS_NONE = ['where', '_count', 'data', 'create', 'update'];

/** The function a query is made in, or the route it answers. */
function madeIn(node: ts.Node): string {
  for (let at = node.parent; !ts.isSourceFile(at); at = at.parent) {
    if (ts.isFunctionDeclaration(at) && at.name) return at.name.text;
    if (ts.isVariableDeclaration(at) && at.initializer && (ts.isArrowFunction(at.initializer) || ts.isSourceFile(at.parent.parent.parent))) return at.name.getText();
    if (ts.isCallExpression(at) && ts.isPropertyAccessExpression(at.expression) && at.expression.expression.getText() === 'router' && ts.isStringLiteral(at.arguments[0])) {
      return `${at.expression.name.text.toUpperCase()} ${at.arguments[0].text}`;
    }
  }
  return 'the file';
}

/** The reads of many rows in a file, a row's own list among them, and whether each says how it is sorted. */
function readsIn(path: string): { of: string; isSorted: boolean }[] {
  const source = parsed(path);
  const sortsThem = (query: ts.Expression | undefined): boolean => query !== undefined && ts.isObjectLiteralExpression(query) && (
    propertyOf(query, 'orderBy') !== undefined
    || query.properties.some((property) => ts.isSpreadAssignment(property) && source.statements.some((statement) => ts.isVariableStatement(statement)
      && statement.declarationList.declarations.some(({ name, initializer }) => name.getText() === property.expression.getText() && sortsThem(initializer))))
  );
  const found: { of: string; isSorted: boolean }[] = [];
  const visit = (node: ts.Node, readsNone: boolean): void => {
    const read = (what: string, isSorted: boolean) => found.push({ of: `${relative(SRC, path)} ${madeIn(node)}: ${what}`, isSorted });
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ['findMany', 'groupBy'].includes(node.expression.name.text)) {
      read(node.expression.expression.getText().replace(/^.*\./s, ''), sortsThem(node.arguments[0]));
    }
    if (ts.isPropertyAssignment(node)) {
      const { initializer } = node;
      readsNone ||= READS_NONE.includes(node.name.getText());
      const isRead = ts.isObjectLiteralExpression(initializer)
        ? ['select', 'include', 'where'].some((name) => propertyOf(initializer, name))
        : initializer.kind === ts.SyntaxKind.TrueKeyword && ts.isPropertyAssignment(node.parent.parent) && ['select', 'include'].includes(node.parent.parent.name.getText());
      if (!readsNone && isRead && LISTS_OF_A_ROW.has(node.name.getText())) read(node.name.getText(), sortsThem(initializer));
    }
    ts.forEachChild(node, (child) => visit(child, readsNone));
  };
  visit(source, false);
  return found;
}

it('sorts every read of many rows whose order can show', () => {
  const reads = productFiles(SRC).flatMap(readsIn);
  expect({ reads: reads.length > 100, ofARow: LISTS_OF_A_ROW.size > 20 }).toEqual({ reads: true, ofARow: true });
  const inNoOrder = reads.filter(({ isSorted }) => !isSorted).map(({ of }) => of);
  expect(inNoOrder.sort()).toEqual(Object.values(IN_NO_ORDER).flat().sort());
});

it('ends every sort of a query in what no two rows share', () => {
  const sorts = productFiles(SRC).flatMap(sortsIn);
  expect(sorts.length).toBeGreaterThan(40);
  const open = sorts.filter(({ by }) => by === null || !UNIQUE.includes(by)).map(({ at }) => at);
  expect(open.sort()).toEqual(Object.values(OTHERWISE).flat().sort());
});

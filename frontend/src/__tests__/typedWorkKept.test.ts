/**
 * Every form that sends what is typed in it keeps it when the page turns out
 * to be signed out.
 *
 * A request refused for want of a sign-in loads the sign-in page, and takes a
 * form with it unless the form says that it holds something
 * (hooks/useUnsavedWorkGuard, components/common/KeptWhileSignedOut). A form
 * that forgets to say so looks right until somebody loses an hour's work.
 *
 * So this reads every component for boxes to type in, and asks for each file
 * that has one: a form that holds the page, with how many boxes it has and
 * the test that sends it signed out; a part of such forms; or a reason to go
 * without. That test also holds the form to one message, the notice, with no
 * other word of the refusal beside it (test/onlyTheNotice). A new form, and
 * a new box in one listed, fail until they are looked at. Tick boxes, lists to
 * choose from and sliders are not typed in.
 */
import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const SOURCES = Object.fromEntries(
  Object.entries(import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/__tests__/**'], { query: '?raw', import: 'default', eager: true }))
    .filter(([file]) => !file.includes('/__tests__/') && !file.includes('.test.') && !file.startsWith('/src/test/'))
    .map(([file, source]) => [file.replace('/src/', ''), source])
);

/** The tests that send a form signed out, and see its words stay. */
const SHOWN = Object.entries(import.meta.glob<string>(
  ['/src/**/*{signedOut,SignedOut}*.test.tsx', '/src/**/MapCanvas{Draw,Paint}.test.tsx'],
  { query: '?raw', import: 'default', eager: true }
)).map(([file, source]) => ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));

/** The test a name is of: the one it names, or, for a row of a table, the one given the table. */
function testOf(name: ts.Node): ts.Node | null {
  let table: string | null = null;
  for (let node = name.parent; node; node = node.parent) {
    if (ts.isCallExpression(node) && /^(?:it|test|describe)\b/.test(node.expression.getText()) && node.arguments[0] === name) return node;
    if (ts.isVariableDeclaration(node)) table = node.name.getText();
  }
  let given: ts.Node | null = null;
  const find = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isCallExpression(node.expression) && /\.each$/.test(node.expression.expression.getText()) && node.expression.arguments[0]?.getText() === table) given = node;
    ts.forEachChild(node, find);
  };
  if (table) find(name.getSourceFile());
  return given;
}

/** The source of every test of that name. */
function testsNamed(name: string): string[] {
  return SHOWN.flatMap((file) => {
    const found: string[] = [];
    const find = (node: ts.Node): void => {
      if (ts.isStringLiteral(node) && node.text === name) found.push(testOf(node)?.getText() ?? '');
      ts.forEachChild(node, find);
    };
    find(file);
    return found.filter((source) => source !== '');
  });
}

/**
 * The forms: how many boxes each has, its parts counted (one drawn for every
 * row of a list is one), and the tests that send it signed out.
 */
const FORMS: Record<string, [boxes: number, ...shown: string[]]> = {
  'components/CreateCampaignModal.tsx': [2, 'a new campaign'],
  'components/admin/SignInPanel.tsx': [3, 'the sign-in settings'],
  'components/admin/game-systems/RemovalDialog.tsx': [1, 'the id a game system is removed by'],
  'components/assets/AssetUploadModal.tsx': [3, 'an upload'],
  'components/campaign/CampaignImportDialog.tsx': [1, 'a campaign from an archive'],
  'components/campaign/CampaignSettingsModal.tsx': [4, 'the campaign’s settings'],
  'components/campaign/ChatPanel.tsx': [1, 'keeps what is in the box, and sends it once signed in again'],
  'components/campaign/ConfigureVibeModal.tsx': [3, 'the vibe’s periods'],
  'components/campaign/CreateMapModal.tsx': [6, 'a new map'],
  'components/campaign/CreatureLibrary.tsx': [22, 'a creature'],
  'components/campaign/CustomRollFooter.tsx': [2, 'stays in the menu when it is refused, and is made once signed in again'],
  'components/campaign/DiceMacroManager.tsx': [8, 'a new saved roll', 'a saved roll'],
  'components/campaign/DiceRoller.tsx': [3, 'keeps the formula, whom it is for and what for, and rolls it once signed in again'],
  'components/campaign/EditMapModal.tsx': [4, 'a map'],
  'components/campaign/EndSessionModal.tsx': [1, 'the notes a session is ended with'],
  'components/campaign/InvitePlayerModal.tsx': [1, 'an invitation'],
  'components/campaign/MapCanvas.tsx': [
    2, 'keeps its words in the box when nobody is signed in, and stores them once somebody is',
    'keeps the page for words still in their box, on a map nothing is painted on yet',
  ],
  'components/campaign/NpcQuickEditor.tsx': [11, 'stay in the box, and are saved by themselves once signed in again'],
  'components/campaign/PersonalNotes.tsx': [2, 'stays on screen, and is saved by itself once signed in again'],
  'components/campaign/SessionHistory.tsx': [1, 'a recap'],
  'components/campaign/TokenManager.tsx': [7, 'a token being added'],
  'components/campaign/TokenTemplateLibrary.tsx': [7, 'a token template'],
  'components/character/CharacterSheetEditorModal.tsx': [2, 'a character sheet'],
  'components/character/CharacterTemplateEditorModal.tsx': [3, 'a template’s name', 'a template’s sheet'],
  'components/character/ImportCharacterModal.tsx': [2, 'a character from a file'],
  'components/character/NewCharacterModal.tsx': [1, 'a new character'],
  'components/character/NewCharacterTemplateModal.tsx': [2, 'a new template'],
  'components/documents/DocumentReader.tsx': [1, 'a document'],
  'components/documents/NewDocumentDialog.tsx': [2, 'a new document'],
  'components/profile/ApiKeyEditor.tsx': [2, 'a new API key', 'an API key’s new name'],
  'components/profile/ApiKeysSection.tsx': [1, 'the password an API key is made again with'],
  'components/profile/ChangeEmailForm.tsx': [2, 'a new email address'],
  'components/profile/MFASection.tsx': [3, 'turning off two-factor authentication', 'new backup codes'],
  'components/profile/ProviderSection.tsx': [1, 'the password a provider is connected with'],
  'pages/AdminPage.tsx': [7, 'the instance’s settings', 'a new account', 'the email address typed to delete an account'],
  'pages/CharacterEditorPage.tsx': [1, 'keeps the editor and the edits, and says how to carry on'],
  'pages/ProfilePage.tsx': [8, 'a profile', 'a new password', 'deleting the account', 'colours and a font, which save themselves'],
};

/** Parts, which hand each keystroke to the form they are in: a file, or everything in a folder. */
const PARTS = [
  'components/appearance/ThemePicker.tsx',
  'components/campaign/MapDimensionField.tsx',
  'components/campaign/TokenRotationField.tsx',
  'components/campaign/TokenVisionField.tsx',
  'components/campaign/npc-stat-blocks/',
  'components/character-sheets/',
  'components/profile/CurrentPasswordInput.tsx',
  'components/ui/Input.tsx',
  'components/ui/ListField.tsx',
  'components/ui/NumberField.tsx',
  'game-systems/sheetPages.tsx',
  'game-systems/sheetWindows.tsx',
];

const SIGNED_OUT_PAGE = 'a page for somebody not signed in, where a refusal loads no other page (utils/publicRoutes)';
const SEARCH = 'what is typed finds things in a list, and is sent nowhere';
const TOOL = 'sets how the next thing is drawn, or changes the one selected at once';
const NUMBER = 'one number, sent as it is entered';

const NOT_KEPT: Record<string, string> = {
  'components/assets/AssetPicker.tsx': SEARCH,
  'components/campaign/DistanceBox.tsx': NUMBER,
  'components/campaign/DrawControls.tsx': TOOL,
  'components/campaign/DrawStrip.tsx': TOOL,
  'components/campaign/GmLightControls.tsx': TOOL,
  'components/campaign/GmWallControls.tsx': TOOL,
  'components/campaign/HpAmountBox.tsx': NUMBER,
  'components/campaign/InitiativeTracker.tsx': NUMBER,
  'components/campaign/PaintControls.tsx': TOOL,
  'components/campaign/PaintStrip.tsx': TOOL,
  'components/campaign/SpiritLayerControls.tsx': TOOL,
  'components/campaign/TemporaryHpDialog.tsx': NUMBER,
  'components/character-sheets/package/RollNumberControl.tsx': NUMBER,
  'pages/AssetLibraryPage.tsx': SEARCH,
  'pages/CharacterTemplatesPage.tsx': SEARCH,
  'pages/MFASetupPage.tsx': SIGNED_OUT_PAGE,
  'pages/SetupWizardPage.tsx': SIGNED_OUT_PAGE,
  'pages/auth/ChangePasswordPage.tsx': SIGNED_OUT_PAGE,
  'pages/auth/ForgotPasswordPage.tsx': SIGNED_OUT_PAGE,
  'pages/auth/LoginPage.tsx': SIGNED_OUT_PAGE,
  'pages/auth/MFAVerifyPage.tsx': SIGNED_OUT_PAGE,
  'pages/auth/RegisterPage.tsx': SIGNED_OUT_PAGE,
  'pages/auth/ResetPasswordPage.tsx': SIGNED_OUT_PAGE,
};

const HOLDS = /\b(useUnsavedWorkGuard|useReportUnsaved|holdUnsavedWork)\(|<KeptWhileSignedOut\b/;
const NOT_TYPED = new Set(['checkbox', 'radio', 'file', 'range', 'button', 'submit', 'reset', 'hidden', 'image']);

/** One declaration of a file: its own boxes, and the components and functions it uses. */
interface Declared {
  name: string;
  boxes: number;
  uses: string[];
}

interface FileRead {
  imported: Set<string>;
  declared: Declared[];
}

function attribute(tag: ts.JsxOpeningLikeElement, name: string): ts.JsxAttribute | undefined {
  return tag.attributes.properties.filter(ts.isJsxAttribute).find((one) => one.name.getText() === name);
}

/** Whether an element takes typing. A type worked out as the page runs (a password shown or not) does. */
function takesTyping(tag: ts.JsxOpeningLikeElement): boolean {
  if (attribute(tag, 'contentEditable')) return true;
  if (!['input', 'textarea'].includes(tag.tagName.getText())) return false;
  const readOnly = attribute(tag, 'readOnly');
  if (readOnly && !readOnly.initializer) return false;
  const type = attribute(tag, 'type')?.initializer;
  return !(type && ts.isStringLiteral(type) && NOT_TYPED.has(type.text));
}

function look(name: string, node: ts.Node): Declared {
  const found: Declared = { name, boxes: 0, uses: [] };
  const visit = (at: ts.Node) => {
    if (ts.isJsxSelfClosingElement(at) || ts.isJsxOpeningElement(at)) {
      if (takesTyping(at)) found.boxes += 1;
      else found.uses.push(at.tagName.getText());
    } else if (ts.isCallExpression(at) && ts.isIdentifier(at.expression)) {
      found.uses.push(at.expression.text);
    }
    ts.forEachChild(at, visit);
  };
  visit(node);
  return found;
}

/** A component loaded when it is first drawn is imported as any other is. */
const isLoadedLater = (node: ts.VariableDeclaration) => {
  const made = node.initializer;
  return made !== undefined && ts.isCallExpression(made) && /^lazy\b/.test(made.getText()) && made.getText().includes('import(');
};

function read(file: string, source: string): FileRead {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const imported = new Set<string>();
  const declared: Declared[] = [];
  for (const statement of tree.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (clause?.name) imported.add(clause.name.text);
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) clause.namedBindings.elements.forEach((one) => imported.add(one.name.text));
    } else if (ts.isVariableStatement(statement)) {
      for (const one of statement.declarationList.declarations) {
        if (isLoadedLater(one)) imported.add(one.name.getText());
        else declared.push(look(one.name.getText(), one));
      }
    } else {
      const named = ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) ? statement.name?.text : undefined;
      declared.push(look(named ?? '', statement));
    }
  }
  return { imported, declared };
}

const FILES = Object.entries(SOURCES).map(([file, source]) => ({ file, ...read(file, source) }));
const isPart = (file: string) => !(file in NOT_KEPT) && PARTS.some((part) => (part.endsWith('/') ? file.startsWith(part) : file === part));

/** The parts with a box, by name: those with one of their own, then those that draw one of these, until there are no more. */
const boxedParts = new Set<string>();
for (let before = -1; before !== boxedParts.size;) {
  before = boxedParts.size;
  for (const { file, declared } of FILES) {
    if (!isPart(file)) continue;
    for (const { name, boxes, uses } of declared) if (name && (boxes > 0 || uses.some((one) => boxedParts.has(one)))) boxedParts.add(name);
  }
}

/** How many boxes a file has, its own and those of the parts it draws. */
const BOXES = new Map(FILES.map(({ file, imported, declared }) => [
  file, declared.reduce((sum, { boxes, uses }) => sum + boxes + uses.filter((one) => imported.has(one) && boxedParts.has(one)).length, 0),
]));

describe('what is typed in the app', () => {
  it('is in a form that keeps it, a part of one, or a box with a reason to go without', () => {
    const unlisted = [...BOXES].filter(([file, boxes]) => boxes > 0 && !(file in FORMS) && !(file in NOT_KEPT) && !isPart(file)).map(([file]) => file);
    expect(unlisted, 'Hold the page while something is typed there (components/common/KeptWhileSignedOut), show it in a test, and list it here').toEqual([]);
  });

  it('is listed once, in a file that has a box', () => {
    const listed = [...Object.keys(FORMS), ...Object.keys(NOT_KEPT)];
    expect(listed.filter((file) => !BOXES.get(file))).toEqual([]);
    expect(Object.keys(FORMS).filter((file) => file in NOT_KEPT || isPart(file))).toEqual([]);
    expect(PARTS.filter((part) => ![...BOXES].some(([file, boxes]) => boxes > 0 && file.startsWith(part)))).toEqual([]);
  });

  it.each(Object.entries(FORMS))('holds the page in %s, each box of it counted', (file, [boxes, ...shown]) => {
    expect(HOLDS.test(SOURCES[file]), 'It no longer says that it holds something').toBe(true);
    expect(BOXES.get(file), 'Another box: does the form say it holds something once this one is typed in?').toBe(boxes);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.filter((name) => testsNamed(name).length === 0)).toEqual([]);
  });

  it.each(Object.entries(FORMS))('is told once that nobody is signed in, in %s', (_file, [, ...shown]) => {
    expect(
      shown.filter((name) => !testsNamed(name).some((source) => source.includes('expectOnlyTheNotice('))),
      'The refusal is said beside the notice too, or no test looks: utils/signedOut (saidByNotice), test/onlyTheNotice'
    ).toEqual([]);
  });
});

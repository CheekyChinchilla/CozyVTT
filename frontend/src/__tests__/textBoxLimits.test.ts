import { describe, expect, it } from 'vitest';
import ts from 'typescript';

/**
 * A text the server keeps has a longest length, and a person typing past it
 * was told only once they had sent it. Every box for such a text stops at the
 * limit, and takes it from a file the server's own copy is held to
 * (keepInStep.test.ts on the server), so no page writes a limit of its own.
 *
 * Found from the code: every text box of every component. One that has no
 * limit is listed here with why, and a new one that is neither fails.
 */

const SOURCES = Object.entries(import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/__tests__/**'], { query: '?raw', import: 'default', eager: true }))
  .filter(([file]) => !/\.test\.tsx$|^\/src\/test\//.test(file))
  .map(([file, text]) => ts.createSourceFile(file.replace('/src/', ''), text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));

/** Where a shared limit comes from: files that exist on both sides, held to each other. */
const SHARED = /^@\/(?:constants\/\w+Limits|utils\/(?:validation|documentLimits|dice-parser))$/;

const BOXES: ReadonlySet<string> = new Set(['input', 'textarea', 'Input', 'Textarea']);
/** Boxes no text is typed in, and those for a password: cut to a length without a word, it would be another password. */
const OTHER_KINDS: ReadonlySet<string> = new Set([
  'number', 'checkbox', 'radio', 'file', 'range', 'color', 'hidden', 'date', 'submit', 'button', 'password',
]);

interface Box { place: string; limit: ts.Expression | null; source: ts.SourceFile }

/** The words a box is known by: its label, else its id, its placeholder or what it shows. */
function nameOf(attributes: ReadonlyMap<string, ts.Expression | null>): string {
  for (const key of ['aria-label', 'id', 'placeholder', 'value']) {
    const given = attributes.get(key);
    if (given) return ts.isStringLiteral(given) ? given.text : given.getText();
  }
  return '(no name)';
}

function boxesIn(source: ts.SourceFile): Box[] {
  const found: Box[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && BOXES.has(node.tagName.getText())) {
      const attributes = new Map<string, ts.Expression | null>();
      for (const property of node.attributes.properties) {
        if (!ts.isJsxAttribute(property)) continue;
        const given = property.initializer;
        attributes.set(property.name.getText(), !given ? null : ts.isJsxExpression(given) ? given.expression ?? null : ts.isStringLiteral(given) ? given : null);
      }
      const type = attributes.get('type');
      const kinds = !type ? ['text'] : [...type.getText().matchAll(/['"](\w+)['"]/g)].map((match) => match[1]);
      if (!kinds.some((kind) => OTHER_KINDS.has(kind))) {
        found.push({ place: `${source.fileName}: ${nameOf(attributes)}`, limit: attributes.get('maxLength') ?? null, source });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** The module a name of this file is imported from. */
function importedFrom(source: ts.SourceFile, name: string): string | null {
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const named = statement.importClause?.namedBindings;
    if (named && ts.isNamedImports(named) && named.elements.some((element) => element.name.text === name)) return statement.moduleSpecifier.text;
  }
  return null;
}

/** Whether a limit is made of shared limits alone: every constant in it imported from a shared file, and no number written here. */
function isShared({ limit, source }: Box): boolean {
  const constants: string[] = [];
  let numbers = 0;
  const visit = (node: ts.Node): void => {
    if (ts.isNumericLiteral(node)) numbers += 1;
    if (ts.isIdentifier(node) && /^[A-Z][A-Z0-9_]+$/.test(node.text)) constants.push(node.text);
    ts.forEachChild(node, visit);
  };
  if (limit) visit(limit);
  return numbers === 0 && constants.length > 0 && constants.every((name) => SHARED.test(importedFrom(source, name) ?? ''));
}

/** Boxes with a length of their own: a code or a colour, which is never longer, and one that holds more than is sent. */
const OF_A_FORM: ReadonlyMap<string, string> = new Map([
  ['pages/MFASetupPage.tsx: codeBoxId', 'a code of six digits'],
  ['components/profile/MFASection.tsx: `${fieldId}-code`', 'a code of six digits'],
  ['pages/auth/MFAVerifyPage.tsx: token', 'a code of six digits'],
  ['pages/auth/MFAVerifyPage.tsx: backupCode', 'a backup code'],
  ['components/campaign/ConfigureVibeModal.tsx: Hex code', 'a colour as #RRGGBB'],
  ['components/campaign/GmLightControls.tsx: Light colour', 'a colour as #RRGGBB'],
  ['components/campaign/ChatPanel.tsx: Chat message', 'the longest message, and room for the whisper command before it'],
  ['components/campaign/HpAmountBox.tsx: `${words.text.charAt(0).toUpperCase()}${words.text.slice(1)} to change, ${label}`', 'an amount, by its digits'],
]);

/** Boxes with no limit, each with why. */
const WITHOUT: ReadonlyMap<string, string> = new Map([
  // Looks for something, and is kept nowhere.
  ['pages/AdminPage.tsx: Search by name or email...', 'a search'],
  ['pages/AdminPage.tsx: Search by name…', 'a search'],
  ['pages/AssetLibraryPage.tsx: Search assets', 'a search'],
  ['pages/CharacterTemplatesPage.tsx: Search templates', 'a search'],
  ["components/assets/AssetPicker.tsx: searchPlaceholder.replace(/\\.+$/, '')", 'a search'],
  ['components/campaign/CreatureLibrary.tsx: Search creatures', 'a search'],
  ['components/campaign/NpcQuickEditor.tsx: Search token pictures', 'a search'],
  ['components/campaign/TokenManager.tsx: Search token pictures', 'a search'],
  ['components/campaign/TokenTemplateLibrary.tsx: Search templates...', 'a search'],
  // Must say exactly what is asked, and is kept nowhere.
  ['pages/AdminPage.tsx: u.email', 'confirms a deletion'],
  ['pages/ProfilePage.tsx: Type DELETE to confirm', 'confirms a deletion'],
  ['components/campaign/CampaignSettingsModal.tsx: cs-delete-confirm', 'confirms a deletion'],
  ['components/admin/game-systems/RemovalDialog.tsx: boxId', 'confirms a removal'],
  ['pages/SetupWizardPage.tsx: setupToken', 'the token from the server log'],
  // Finds an account, and is kept nowhere.
  ['pages/auth/LoginPage.tsx: email', 'signs in'],
  ['pages/auth/ForgotPasswordPage.tsx: email', 'asks for a letter'],
  ['components/profile/ApiKeyReveal.tsx: API key', 'only read'],
  // Says so before anything is sent.
  ['components/documents/DocumentReader.tsx: `Edit ${name}`', 'measured in bytes, and says so on Save'],
  ['components/documents/NewDocumentDialog.tsx: Document content', 'measured in bytes, and says so on Save'],
  ['components/character-sheets/fantasy-d20/FantasyD20CharacterEditor.tsx: Custom colour hex code', 'only a whole #RRGGBB is taken'],
  ['components/character-sheets/fifth-edition/FifthEditionCharacterEditor.tsx: Custom colour hex code', 'only a whole #RRGGBB is taken'],
  ['components/character-sheets/horror-d100/HorrorD100CharacterEditor.tsx: Custom colour hex code', 'only a whole #RRGGBB is taken'],
  // A list written as text: each entry stops at its own limit.
  ['components/character-sheets/fifth-edition/FifthEditionCharacterEditor.tsx: Cantrips', 'each cantrip stops at its limit'],
  ['components/ui/ListField.tsx: (no name)', 'each entry stops at its limit'],
  // The boxes the others are made of.
  ['components/ui/Input.tsx: (no name)', 'the box itself; its users are the boxes here'],
  // Writes a distance, which is a number.
  ['components/campaign/DistanceBox.tsx: draft', 'a number'],
]);

const boxes = SOURCES.flatMap(boxesIn);

describe('the length of a text box', () => {
  it('is found in every component', () => {
    expect(SOURCES.length).toBeGreaterThan(200);
    expect(boxes.length).toBeGreaterThan(200);
  });

  it('is the one the server keeps, from the file both sides share', () => {
    const own = boxes.filter((box) => box.limit && !isShared(box) && !OF_A_FORM.has(box.place));
    expect(own.map((box) => `${box.place}: ${box.limit?.getText()}`)).toEqual([]);
  });

  it('is given wherever the text is kept', () => {
    expect(boxes.filter((box) => !box.limit && !WITHOUT.has(box.place)).map((box) => box.place)).toEqual([]);
  });

  it('lists no box that is gone, or that has a limit after all', () => {
    const without = new Set(boxes.filter((box) => !box.limit).map((box) => box.place));
    expect([...WITHOUT.keys()].filter((place) => !without.has(place))).toEqual([]);
    const limited = new Set(boxes.filter((box) => box.limit).map((box) => box.place));
    expect([...OF_A_FORM.keys()].filter((place) => !limited.has(place))).toEqual([]);
  });
});

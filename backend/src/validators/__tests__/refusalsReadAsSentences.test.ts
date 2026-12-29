/**
 * What the server says of a value it refuses is shown to the person who
 * typed it, so it is a sentence about their field, with the limit it went
 * over. A note over its length was answered "Too big: expected string to
 * have <=5000 characters", the schema library's words for a program.
 *
 * Three questions, each asked of the code itself, so a new schema, a new
 * answer or a new reader of a schema's problems is asked too: what every
 * schema says of the values it refuses, what every answer calls the field it
 * is about, and which files put a schema's problems in words.
 */

import fs from 'fs';
import path from 'path';
import ts from 'typescript';
import { z } from 'zod';
import { issueSentence } from '../issueMessages';
import { surfaceUnionChecks } from '../game-systems/unionIssues';

const src = path.join(__dirname, '..', '..');
const files = fs.readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts') && !/__tests__|__fixtures__|\.test\.ts$|\.d\.ts$|^scripts\/|^server\.ts$/.test(file))
  .sort();
const read = (file: string) => fs.readFileSync(path.join(src, file), 'utf8');

/** The library's own words, and marks that are read by a program. */
const FOR_A_PROGRAM = /Too (?:big|small)|Invalid (?:input|option|string|number|key|value|discriminator|element|UUID|URL|ISO)|\bexpected\b|\breceived\b|Unrecognized|<=|>=|undefined|\bnull\b.*\bnull\b/;
const NAME_IN_CODE = /\b[a-z]+[A-Z][a-zA-Z]*\b/;

/**
 * The answers that name a field as the API does. A page always sends these
 * fields, or never does, so only somebody writing a script can be answered
 * with one, and the name is what they need. What a person can type wrongly
 * is never in this list.
 */
const FOR_SCRIPTS: readonly string[] = [
  // Sent by the page itself, never typed.
  'updatedAt must be the ISO timestamp the template was loaded with',
  'updatedAt must be the ISO timestamp the character was loaded with',
  'systemChecksum must be the checksum GET /api/game-systems lists the package by',
  'drawnFrom must be the fingerprint of the stat block the save was drawn from',
  'packageVersion must be three numbers of up to five digits with dots between them, such as 1.0.0',
  'Send the id of the game system to confirm the removal as confirmId, as text.',
  'This game system is in use. Nothing was removed. To convert everything on it and remove it, send its id as confirmId.',
  'clientId must be 1 to 64 letters, digits, hyphens or underscores',
  'previewId must be 1 to 64 letters, digits, hyphens or underscores',
  "A drawing's sortKey must be a whole number from -${} to ${}",
  "authorId must be a member's id",
  'avatarUrl must be ${} or null',
  'A roll from a token takes its tokenId and mapId together, both text',
  // A value of another kind than the page's control for it can send.
  'expiresAt must be a date and time, or null',
  'currentPassword must be text',
  'rememberMe must be true or false',
  'saveState must be true or false',
  'deleteFiles must be a list of file ids',
  'characterIds must be a list of character ids',
  'campaignId must be a campaign id',
  'campaignId must be a campaign id, or null to unassign',
  'campaignId is required when scope is CAMPAIGN',
  'vibeSettings is required',
  'spiritLayerEnabled must be true or false',
  'spiritLayerStyle must be a string',
  'spiritLayerStyle must be wispy, ethereal, shadow, dream, or custom:#RRGGBB with an optional :<look>',
  'chatCooldownEnabled must be true or false',
  'playersMayDraw must be true or false',
  'templateEditor must be a boolean',
  'globalAssetManager must be a boolean',
  'apiKeysEnabled must be a boolean',
  'diagonalRule must be "flat" or "alternating"',
  'lightingEnabled must be a boolean',
  'fogEnabled must be a boolean',
  'globalIllumination must be a boolean',
  'explorationEnabled must be a boolean',
  'Token autoPlace must be true or false',
  'Token keepClear must be true or false',
  // Live-table messages without the id the page always puts in them.
  'orderedTokenIds must be an array',
  'mapId required',
  'tokenId required',
  'tokenId and mapId required',
  'mapId and lightId required',
  'mapId and segmentId required',
  'mapId, tokenId, and visible (boolean) required',
  'characterId (string) and delta (number) are required',
  'characterId (string) and temporary (number) are required',
  'characterId (string) and index (integer) are required',
];

/** Whether `message` is one of the above, its numbers filled in or not. */
const forScripts = (message: string): boolean => FOR_SCRIPTS.some((text) => {
  const parts = text.split('${}');
  return message.startsWith(parts[0]) && message.endsWith(parts[parts.length - 1]) && (parts.length > 1 || message === text);
});

/** Files whose sentences are not answers about a field that was sent. */
const NOT_ANSWERS: ReadonlyMap<string, string> = new Map([
  ['services/apiKeyPermissions.ts', 'the routes a key may use, as written in the API'],
  ['utils/sheetFieldMigrations.ts', 'the log of a sheet brought up to date'],
  ['game-systems/sheetShapes.ts', 'how a sheet is known, for the log'],
  ['services/email.ts', 'letters sent by email'],
  ['utils/proxyLimits.ts', "the server's log at its start"],
  ['utils/shutdown.ts', "the server's log at its end"],
  ['utils/dice-parser.ts', 'how a roll is written, with its own marks'],
  ['validators/systemPackage/check.ts', "a package file's own keys, named to the person who wrote the file"],
]);

/** Every schema a module gives out, and every schema inside one. */
function schemasIn(schema: unknown, seen: Set<z.ZodType>): void {
  if (!(schema instanceof z.ZodType) || seen.has(schema)) return;
  seen.add(schema);
  const def = schema.def as unknown as Record<string, unknown>;
  for (const value of Object.values(def)) {
    if (value instanceof z.ZodType) schemasIn(value, seen);
    else if (Array.isArray(value)) value.forEach((inner) => schemasIn(inner, seen));
    else if (value && typeof value === 'object') Object.values(value).forEach((inner) => schemasIn(inner, seen));
  }
}

/** Values one schema or another refuses: of each kind, too large, too small, too long, too many. */
const WRONG: readonly unknown[] = [
  undefined, null, true, 1.5, 0, -1e12, 1e12, '', ' ', 'x', 'x'.repeat(250_000), [], Array.from({ length: 30_000 }, () => 0), {}, { notAKey: 1 },
];

describe('what is said of a refused value', () => {
  it('is a sentence for a person, whichever schema refused it', async () => {
    const schemas = new Set<z.ZodType>();
    let modules = 0;
    for (const file of files) {
      if (!/from 'zod'/.test(read(file)) || /^(?:routes|websocket|middleware)\//.test(file)) continue;
      const given = (await import(path.join(src, file))) as Record<string, unknown>;
      modules += 1;
      Object.values(given).forEach((value) => schemasIn(value, schemas));
    }
    expect(modules).toBeGreaterThan(35);
    expect(schemas.size).toBeGreaterThan(500);

    const wrong = new Set<string>();
    let answers = 0;
    for (const schema of schemas) {
      for (const value of WRONG) {
        let parsed: ReturnType<typeof schema.safeParse>;
        try {
          parsed = schema.safeParse(value);
        } catch {
          continue; // A check that reads what its schema has already held to its shape.
        }
        if (parsed.success) continue;
        for (const issue of surfaceUnionChecks(parsed.error.issues).slice(0, 20)) {
          answers += 1;
          const said = issueSentence({ message: issue.message, path: issue.path.filter((part) => part !== 'notAKey') }, 'box');
          // The choices of a list the page sends one of, and the sender's own names, are repeated as they are.
          const ours = issue.message.replace(/(?:one of|no place there): .*$/s, '');
          if (FOR_A_PROGRAM.test(said) || (NAME_IN_CODE.test(ours) && !forScripts(ours))) wrong.add(said.slice(0, 200));
        }
      }
    }
    expect(answers).toBeGreaterThan(2_000);
    expect([...wrong]).toEqual([]);
  }, 60_000);

  it('names the field as a person would, in every answer a person can be given', () => {
    const LOGGED = /^(?:logger\.|console\.|writeAdminLog|Prisma\.|\w+\.\$)/;
    const found = new Map<string, string>();
    for (const file of files) {
      if (NOT_ANSWERS.has(file)) continue;
      const tree = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && LOGGED.test(node.expression.getText())) return;
        if (ts.isTaggedTemplateExpression(node) || (ts.isNewExpression(node) && node.expression.getText() === 'Error')) return;
        const text = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text
          : ts.isTemplateExpression(node) ? node.head.text + node.templateSpans.map((span) => `\${}${span.literal.text}`).join('') : null;
        if (text !== null && text.length > 10 && text.includes(' ') && (NAME_IN_CODE.test(text) || FOR_A_PROGRAM.test(text))) found.set(text, file);
        ts.forEachChild(node, visit);
      };
      visit(tree);
    }
    expect([...found].filter(([text]) => !forScripts(text)).map(([text, file]) => `${file}: ${text}`)).toEqual([]);
    expect(FOR_SCRIPTS.filter((text) => !found.has(text))).toEqual([]);
  });

  /** Who reads a schema's problems, and how each comes to a person. */
  const READERS: ReadonlyMap<string, string> = new Map([
    ['validators/issueMessages.ts', 'makes the sentences'],
    ['validators/issueWords.ts', 'gives the words of the problems a schema does not word itself'],
    ['validators/game-systems/unionIssues.ts', 'chooses among problems, and words none'],
    ['validators/game-systems/index.ts', 'lists the fields of a sheet with their reasons, which the page makes sentences of'],
    ['validators/statBlock.ts', 'passes problems up to the whole stat block'],
    ['validators/systemPackage/reasons.ts', "the package reader's own words"],
    ['validators/systemPackage/shape.ts', "hands them to the package reader's own words"],
    ['validators/systemPackage/read.ts', "in the package reader's own words"],
    ['validators/systemPackage/presets.ts', "in the package reader's own words"],
    ['services/campaignImportContent.ts', 'as issueSentence words them, in the import report'],
    ['services/signInSettings.ts', "in the server's log, for a variable that is not valid"],
    ['legacy/horrorD100Sheet.ts', "beside the field's name, among what was kept of an old sheet"],
  ]);

  it('is worded in one place: every file that reads a schema\'s problems is known', () => {
    const reading = files.filter((file) => /\b(?:error|errors|ctx|parsed|merged)\??\.(?:error\??\.)?issues\b|\bZodIssue\b/.test(read(file)));
    expect(reading.filter((file) => !READERS.has(file))).toEqual([]);
    expect(reading.length).toBeGreaterThan(8);
  });
});

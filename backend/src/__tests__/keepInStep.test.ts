/**
 * Facts recorded in more than one place, with nothing keeping them in
 * step but a comment. A comment is not a check, so these are.
 *
 * The proxy image. nginx/Dockerfile copies three files into the image
 * docker-compose.yml runs as the proxy, and nginx/.dockerignore lets the
 * build see those three and nothing else of the folder, where a self-hoster
 * keeps a certificate's key and settings of their own. The two lists are
 * held to each other, each file to the path nginx reads it from, and the
 * compose file to mounting no single file of the repository over them: a
 * mounted copy would hide the image's, and a changed file would no longer
 * be a changed image, which is what makes Compose recreate the container
 * on an upgrade.
 *
 * The database client. The backend image installs a pinned PostgreSQL client
 * major for pg_dump and psql, and the server image is pinned separately in
 * three files. A client older than the server cannot dump it.
 *
 * The restore script. backend/scripts/restore.sh prepares the file psql loads
 * in its own awk step, apart from the Admin Dashboard's restore, and has to
 * end the load with the same statements, or a backup restored from the
 * command line brings back what the dashboard's restore removes.
 *
 * The password rule's special characters, checked in the browser as you type
 * and decided on the server. The email address check, likewise.
 *
 * What someone who may not change their own email address is told: the
 * server refuses with it and Profile shows it in place of Change Email. And
 * the fields the server adds to the signed-in user, which the frontend's
 * User declares. And what a refusal for want of a sign-in is called, by which
 * a form tells it from a wrong password.
 *
 * The combat state. The server sends it and the client reads it, and each
 * package declares it; the first field added to it after the split already
 * disagreed (required on one side, optional on the other). The fields are
 * compared here, comments aside.
 *
 * The map limits. The server enforces them and the map dialogs offer what
 * they allow; a dialog offering more than the server takes is a map the GM
 * fills in and cannot save. The file is kept identical in both packages.
 *
 * The socket flood ceilings, applied by the server and listed in the
 * WebSocket guide, which is what a self-hoster or the author of a scripted
 * client reads to know what the server will take.
 *
 * The limits on an upload's name, description and tags. The server refuses
 * an upload over them and the upload dialog stops each box at them. The file
 * is kept identical in both packages.
 *
 * The Invite Player search limits: the shortest search that matches part of
 * a name and the most matches one search returns. The server applies them and
 * the Invite Player dialog tells the GM what they are. The file is kept
 * identical in both packages.
 *
 * The character sheet limits. The server refuses a sheet over them and the
 * sheet editors stop each box at them; an editor allowing more is a sheet the
 * player fills in and cannot save. The file is kept identical in both packages.
 *
 * The creature and stat block limits. The server refuses a creature, token
 * template or token over them and the forms stop each box at them. The file is
 * kept identical in both packages.
 *
 * The limits on a token's conditions. The server refuses a token over them and
 * the token editor's condition box stops at them. The file is kept identical in
 * both packages.
 *
 * The conditions that cancel advantage on initiative. The initiative rules read
 * them from a 5E sheet by the name its condition boxes write, in lower case,
 * and the boxes come from the list of conditions the browser keeps. A name the
 * rules read that no box writes would never cancel anything.
 *
 * The limits on a campaign's name and description. The server refuses a
 * campaign over them and the campaign dialogs stop each box at them. The file
 * is kept identical in both packages.
 *
 * The longest chat message. The server refuses a message over it and the
 * chat box stops at it. The file is kept identical in both packages.
 *
 * The drawing limits: the kinds of drawing, how many a map's markup layer
 * holds and how many points, a stroke's width, a label's length. The server
 * refuses a drawing outside them and the draw tool keeps to them. The file is
 * kept identical in both packages, and its audiences and layers are the
 * database's two enums.
 *
 * The fields of a drawing: what the schema takes, what the server sends,
 * the API document's Drawing schema and the WebSocket guide's table of them;
 * and what a campaign archive carries of one, which the import reads with
 * the same schema. The browser declares a drawing as it is sent, and each
 * drawing event the draw tool sends, in frontend/src/types/drawings.ts:
 * those are held to the server's interface and to the schemas the events
 * are read with.
 *
 * The files each kind of asset may be uploaded as. The server decides by a
 * file's bytes; the Upload Asset dialog checks a file's extension against the
 * same list, and refused Ogg, WAV and Markdown files the server takes while
 * its own list differed. The file is kept identical in both packages.
 *
 * The Campaign Settings the server sends every member's page when the GM
 * saves them, `campaign.settings.updated`: Players may draw was added to
 * the route, and the payload is declared on each side.
 *
 * The chat message the server sends and the client reads, and the kinds of
 * chat message: the database names them, and the frontend declares its own
 * enum, which has to name the same values. A whisper added a type and two
 * fields to both. And the chat message the client sends, whose fields and
 * types are the ones ChatMessageSchema takes.
 *
 * The dice roll the client sends. The server ignores a field it does not
 * know, so the token a roll is made from, sent under another name, would put
 * the roll of a creature under fog in everyone's dice log.
 *
 * The campaign archive format version. The import window reads an archive's
 * manifest in the browser and shows it only for the version the server
 * imports; for any other it asks the server, sending the archive twice.
 *
 * The session secret examples. A production server refuses the example values
 * for SESSION_SECRET, so a self-hoster who copies a block as written is told
 * to generate one; the guide's example was once changed without the list of
 * refused values, and the new example line started a server.
 *
 * The database address in the backup and restore scripts. Each reads
 * DATABASE_URL in its own copy of the same block; a fix to one (decoding the
 * password, the default port) has to reach the other.
 *
 * The kinds of thing that can use an asset. The server lists them when it
 * refuses to delete one, the client describes each kind and drops a kind it
 * does not know, and the API document lists them; a kind added on the server
 * alone shows the GM a shorter list than the server sent.
 *
 * The themes and fonts. The server accepts a theme or font only from its
 * list, for a user's preferences and the instance's default theme alike; a
 * theme the app offers that the list lacks is one nobody can save.
 *
 * The token centre. The server decides which tokens a player is sent by
 * what each of the player's tokens can see from its centre, and the client
 * draws sight from the same point. Two formulas once put the centre of a
 * token two squares or taller in different places, so the server answered
 * for a point the player's token was not at. The file is kept identical in
 * both packages.
 *
 * The env files kept out of the images. Both Dockerfiles copy the whole of
 * their folder (`COPY . .`), so only the folder's .dockerignore stands between
 * a stray .env.local or .env.production and the image's layers. The two files
 * are copies of one rule.
 *
 * The Node.js major. It is written in `.nvmrc`, every Dockerfile stage built
 * on Node, every CI job that sets Node up, the `engines` field of both
 * projects, each project's `@types/node`, and the version the README and the
 * guides ask a reader to install. A move to a new major that misses one runs
 * CI, the images or a manual install on a different Node from the rest.
 * `.nvmrc` holds the major alone and the others are compared with it.
 *
 * The npm settings the images install with. Each project's `.npmrc` turns
 * on strict-allow-scripts, which fails an install at a package with an
 * install script that `allowScripts` does not name. A Dockerfile stage reads
 * the file only if it copies it in before it runs npm; one that copies
 * `package*.json` alone installs as if the setting were off.
 *
 * Each project's npm overrides. Each one holds a package under another at a
 * newer version than that package asks for, because the version it asks for
 * has a published advisory. The override names a version, and the package
 * above it names one too; when an update of that package asks for the same
 * version or a newer one, the override is no longer needed, and left in place
 * it would hold the package back.
 *
 * The character sheets. Each is declared twice: the Zod schema, which decides
 * what is stored, and the frontend type every sheet component trusts. The
 * frontend cannot import the schema, so the TypeScript compiler compares the
 * two here, field by field: names, whether a field can be absent or null,
 * arrays and the values a field takes (helpers/sheetTypeParity.ts). The
 * rebuilt Horror d100 sheet's skills block is written out in its schema and
 * listed in the rules (utils/rules/horrorD100.ts) with each skill's base
 * chance; the two name the same skills.
 *
 * The Basic Flexible sheet. The server offers it as a starter sheet, and its
 * four sections are the Flexible editor's Attributes, Skills, Inventory and
 * Background section templates. Compared here, ids aside.
 *
 * The fields of a wall and a light. The schemas decide what is stored; the
 * comparisons that decide whether a change reaches players read the fields
 * one by one, and one missing there is a change players are never sent. The
 * types are declared in each package, and compared here.
 *
 * The game systems. The rules file both projects share lists the ones
 * CozyVTT ships (BUILT_IN_SYSTEM_IDS in utils/rules/systemRules.ts); the
 * backend names each by its stored value (GameSystem in
 * game-systems/index.ts), and the frontend declares its own enum, which has
 * to name the same ones. In the database each is a row of
 * InstalledGameSystem, and a model that names a system refers to a row; the
 * schema has no enum of them. The values older versions used are
 * read through an alias table, held once in each package
 * (legacy/gameSystemAliases.ts), and the two copies are the same file.
 *
 * The columns of a map. What a member is sent of a map is built from three
 * lists in utils/spirit-layer.ts: the columns sent to everyone as stored, the
 * ones decided for each recipient, and the ones never sent. Every column of
 * the Map model is in exactly one, so a column added later fails here until
 * someone decides who may see it. The frontend's CampaignMap and the API
 * document's Map schema describe what the first two lists send, and the API
 * document's map list and campaign fetch what the first list selects.
 * The grid types and units of distance those name are the lists in
 * utils/rules/mapGrid.ts, and so are the ones a refusal names. The
 * limits the document gives distancePerCell are those in MAP_LIMITS.
 *
 * Where a map's picture is drawn. The page draws it
 * (frontend/src/components/campaign/map/picturePlacement.ts) and the server
 * moves walls, lights and tokens with it (utils/picturePlacement.ts). Were
 * the two to disagree, lining a grid up would take the walls off the picture.
 * The page's module is compiled here and both are asked about the same maps.
 * So is the page's rule for how many squares hold a picture (utils/mapSize.ts),
 * which the Universal VTT import follows.
 *
 * Where a new token is free to stand on a map of hexes, and a copy of one on
 * any map. The page sends one to a free place and the server keeps it there
 * or finds another (utils/tokenPlacement.ts), by the same files
 * (utils/rules/hexPlaces.ts and clearPlaces.ts). The page's own modules
 * (frontend/src/components/campaign/map/hexGrid.ts and coords.ts) are
 * compiled here with all they are built on, and asked about the same maps:
 * were the two to disagree, tokens added at once would stand between the
 * page's hexes or on each other, and a copy would not be where the page put it.
 *
 * The Universal VTT import's longest wait. An import waits for its turn and
 * then runs, each up to a limit (services/uvttImportQueue.ts), so the GM is
 * told why it failed before the bundled nginx gives up on the request and
 * shows a proxy error instead. Both limits together, and five seconds more,
 * stay within the proxy_read_timeout of the location in nginx/locations.conf
 * that serves the import, chosen as nginx chooses it. So does a save over a
 * document or a drawn picture that the disk stops (services/fileSaves.ts).
 *
 * The password fields the U+0000 refusal leaves alone. The refusal
 * (middleware/nulCharacter.ts) lists each route that reads a password from
 * its body and the fields it reads; the routes decide which those are, by
 * the schemas they parse their bodies with and the fields they take from
 * req.body by name. A password field the list missed is refused, and an
 * account whose password holds the character could not use it there.
 *
 * Where a game system is named. What the app knows about a system is in its
 * registry entry (game-systems/registry.ts and utils/rules/systemRules.ts),
 * and code asks the entry in place of comparing identifiers. A source file
 * that writes a system's identifier is therefore one of a short list with a
 * reason each, or one of the files that still compare identifiers, listed by
 * path; a file leaves that list when it stops, and never joins it.
 */

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { Pool } from 'pg';
import { RESTORE_TRAILER } from '../utils/pgRestore';
import { sessionSecretProblem } from '../config/sessionSecret';
import { OWN_EMAIL_HELD_BY_PROVIDER } from '../services/signInSettings';
import { RESTORING_MESSAGE } from '../services/restoreState';
import { SOCKET_CEILINGS, SOCKET_EVENTS_PER_SECOND, type CeilingWindow } from '../websocket/shared';
import { MAX_QUEUED_PACKETS, MAX_QUEUED_BYTES, MAX_QUEUED_BYTES_PER_USER, QUEUED_IN_ALL } from '../websocket/outgoingQueue';
import { REVEALS_PER_SECOND } from '../websocket/handlers/exploration';
import { THEME_IDS, FONT_IDS } from '../validators/appearance';
import { sheetTypeMismatches } from './helpers/sheetTypeParity';
import ts from 'typescript';
import { flexibleBasicTemplate } from '../utils/character-templates/flexible-templates';
import { IMPORT_LIMITS } from '../validators/campaignImport';
import { DistanceUnitSchema, GridTypeSchema, MAP_LIMITS, PicturePlacementSentSchema, STRETCHED_PICTURE, picturePlacementAfter, picturePlacementProblem, toHundredths, type PicturePlacement } from '../validators/maps';
import { movedASquare, pictureMove, pictureStart, squaresToHold } from '../utils/picturePlacement';
import { DrawnMapSchema, WallSegmentSchema, LightSourceSchema } from '../validators/walls';
import { CHAT_TYPES, ChatMessageSchema } from '../validators/chat';
import { DiceRollSchema } from '../validators/dice';
import { DRAWING_AUDIENCES, DRAWING_KINDS, DRAWING_LAYERS } from '../validators/drawingLimits';
import {
  NewDrawingSchema, DrawingPreviewSchema, DrawingAddEventSchema, DrawingRemoveEventSchema, DrawingClearMineEventSchema,
  DrawingClearEventSchema, DrawingPreviewEventSchema, DrawingsRequestEventSchema,
} from '../validators/drawings';
import { ACCOUNT_DELETION, FILE_REMOVAL } from '../services/accountDeletion';
import { CAMPAIGN_DELETION } from '../services/campaignDeletion';
import { ASKING, beforeALiveChange, LIVE_CHANGE, longestChange, WAITING_AT_ONCE, WAITING_TRANSACTION } from '../services/changeThatWaits';
import { SIGN_IN_ASKED } from '../services/signedIn';
import { CONNECT_TIMEOUT_MS } from '../config/prismaClient';
import { connectionShares } from '../config/sharedPool';
import { FILE_SAVE_LIMITS, longestSave } from '../services/fileSaves';
import { UVTT_IMPORT_MAX_WAIT_MS, UVTT_IMPORT_TIME_LIMIT_MS } from '../services/uvttImportQueue';
import { Prisma, type MapDrawing } from '@prisma/client';
import { GameSystem, SUPPORTED_GAME_SYSTEMS, isSupportedGameSystem } from '../game-systems';
import { BUILT_IN_SYSTEM_IDS } from '../utils/rules/systemRules';
import * as mapGrid from '../utils/rules/mapGrid';
import { DISTANCE_UNITS, GRID_REPEAT, GRID_TYPES, HEX_GRID_TYPES, type GridType, type HexLayout } from '../utils/rules/mapGrid';
import * as tokenCentre from '../utils/tokenCentre';
import { placeKeptClear, placeWithNoDrop } from '../utils/tokenPlacement';
import { drawingForArchive } from '../services/mapDrawings';
import { MAP_FIELDS_SENT_TO_EVERYONE, MAP_FIELDS_FOR_THE_GM, MAP_FIELDS_DECIDED_PER_RECIPIENT, MAP_FIELDS_NEVER_SENT } from '../utils/spirit-layer';
import { PASSWORD_FIELDS } from '../middleware/nulCharacter';
import { PICTURE_LIMITS } from '../utils/pictureLimits';
import { PICTURE_SIZE_LIMITS } from '../validators/pictureSizeLimits';
import { FIFTH_EDITION_CHECK_DISADVANTAGE_CONDITIONS } from '../utils/rules/initiative';
import { HORROR_D100_FIXED_SKILLS, HORROR_D100_SPECIALISED_SKILLS } from '../utils/rules/horrorD100';
import { HorrorD100SheetSchema } from '../validators/game-systems/horrorD100Sheet.schema';
import { PACKAGE_FIELD_ID_PATTERN, PACKAGE_NUMBER_MAX } from '../validators/game-systems/sheetLimits';
import { PACKAGE_ISSUES_LISTED } from '../validators/systemPackage';
import { ARCHIVE_PACKAGE_FILE } from '../validators/campaignImport';
import { PACKAGE_PIECES, PACKAGE_RESERVED_IDS } from '../validators/systemPackage/schema';
import { readStoredPackage } from '../validators/systemPackage/read';
import { exampleCopy } from '../validators/systemPackage/__fixtures__/refused/cases';
import { withGmOnlyParts } from './helpers/gmOnlyPackage';
import { openPartIds, provenOpenPartIds } from '../game-systems/gmOnlyMarks';
import {
  BUNDLED_PROXY_ANSWER_MS, HEAVIEST_ACCOUNTS_TRANSACTION, PACKAGE_FILE_READ_MS, REPLACING_LOCK, REPLACING_TRANSACTION,
} from '../services/installedGameSystems';
import { PACKAGE_RETIRED_KEY } from '../utils/rules/packageRetired';
import { PACKAGE_SHEET_ID_MAX, PACKAGE_SHEET_ISSUES_LISTED, PACKAGE_SHEET_NUMBER_MAX } from '../utils/rules/packageSheet';
import { CREATURE_HIT_POINTS_MAX } from '../utils/rules/packageCreatures';
import { STAT_BLOCK_LIMITS } from '../validators/statBlockLimits';
import { GUARDED_TRANSACTION_MS, PACKAGE_ROW } from '../services/statBlockInCampaign';
import { notSignedIn, signInTooOld } from '../middleware/auth';
import { REQUEST_WAITS } from '../middleware/oneAfterAnother';
import { ANSWER_BY_MS } from '../utils/backgroundWork';
import { LONG_WORK_LIMITS } from '../utils/longWork';
import { MAP_TURN_LIMITS } from '../utils/mapTokens';

const root = path.resolve(__dirname, '../../..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

/**
 * The single files the nginx service mounts from the repository, in the
 * order its volumes list them. A mounted folder (certificates, local
 * settings) is left out: those are the self-hoster's own.
 */
function nginxMountedFiles(compose: string): string[] {
  const start = compose.indexOf('\n  nginx:\n');
  if (start === -1) throw new Error('docker-compose.yml no longer has an nginx service');
  const rest = compose.slice(start + 1);
  const end = rest.slice(1).search(/\n {2}[a-z]|\n[a-z]/);
  const service = end === -1 ? rest : rest.slice(0, end + 1);
  return [...service.matchAll(/^ {6}- \.\/([^:\s]+):/gm)]
    .map((m) => m[1])
    .filter((rel) => fs.existsSync(path.join(root, rel)) && fs.statSync(path.join(root, rel)).isFile());
}

/**
 * A file's instructions, one per line. Comment lines are left out: both
 * Dockerfiles explain the pinned client in a comment that names it, and a
 * check that read the comments would pass with the install line itself back
 * on the unpinned name. A line continued with a backslash is joined to the
 * next, so an install split over several lines is still one.
 */
function instructions(rel: string): string[] {
  return read(rel)
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n')
    .replace(/\\\n/g, ' ')
    .split('\n');
}

/** The majors `pattern` finds in a file's instructions. */
function majors(rel: string, pattern: RegExp): number[] {
  const found = [...instructions(rel).join('\n').matchAll(pattern)].map((m) => Number(m[1]));
  if (found.length === 0) throw new Error(`${rel} no longer matches ${pattern}; update the pattern with the file`);
  return found;
}

describe('the proxy image', () => {
  // Where nginx reads each of the three files; the entrypoint runs only the
  // scripts in /docker-entrypoint.d that it may execute.
  // A mode on a file whose folder COPY makes is given to that folder too,
  // which would lose its search bit, so only the script carries one.
  const PLACED: Record<string, { to: string; mode?: string }> = {
    'nginx.conf': { to: '/etc/nginx/templates/default.conf.template' },
    'locations.conf': { to: '/etc/nginx/cozyvtt/locations.conf' },
    'trusted-proxies.envsh': { to: '/docker-entrypoint.d/19-cozyvtt-trusted-proxies.envsh', mode: '755' },
  };
  const dockerfile = instructions('nginx/Dockerfile');
  const copies = dockerfile.filter((line) => /^\s*(COPY|ADD)\s/.test(line));

  it('copies each of its three files to the path nginx reads it from, the script executable', () => {
    expect(copies.map((line) => line.trim())).toEqual(
      Object.entries(PLACED).map(([file, { to, mode }]) => `COPY ${mode ? `--chmod=${mode} ` : ''}${file} ${to}`),
    );
  });

  it('is built from those three files alone: the allow-list admits them and nothing else of the folder', () => {
    const rules = read('nginx/.dockerignore').split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('#'));
    expect(rules[0]).toBe('*');
    expect(rules.slice(1).sort()).toEqual(Object.keys(PLACED).map((file) => `!${file}`).sort());
  });

  it('runs nothing while it is built, so it is the same on every kind of processor', () => {
    expect(dockerfile.filter((line) => /^\s*RUN\s/.test(line))).toEqual([]);
  });

  it('is what the compose file builds and runs as the proxy, with no file of the repository mounted over it', () => {
    const compose = read('docker-compose.yml');
    expect(nginxMountedFiles(compose)).toEqual([]);
    const service = compose.slice(compose.indexOf('\n  nginx:\n'), compose.indexOf('\nvolumes:'));
    // Nor a folder over one of them, in the short form or the long one.
    const targets = [
      ...[...service.matchAll(/^ {6}- [^:\s]+:(\/[^:\s]+)/gm)].map((m) => m[1]),
      ...[...service.matchAll(/^\s+target:\s*(\S+)/gm)].map((m) => m[1]),
    ];
    expect(targets.sort()).toEqual(['/etc/nginx/certs', '/etc/nginx/cozyvtt.d', '/var/cache/nginx']);
    for (const { to } of Object.values(PLACED)) {
      expect(targets.filter((target) => to === target || to.startsWith(`${target.replace(/\/$/, '')}/`))).toEqual([]);
    }
    expect(service).toMatch(/\n {4}build: \.\/nginx\n/);
    expect(service).toMatch(/\n {4}image: ghcr\.io\/cheekychinchilla\/cozyvtt-proxy:/);
    expect(compose).not.toContain('NGINX_CONF_STAMP');
  });
});

describe('the PostgreSQL client the backend image installs', () => {
  const clientFiles = ['backend/Dockerfile', 'backend/Dockerfile.prod'];
  const serverFiles = ['docker-compose.yml', 'docker-compose.dev.yml', '.github/workflows/ci.yml', '.github/workflows/coverage.yml'];
  const clients = clientFiles.flatMap((f) => majors(f, /postgresql(\d+)-client/g));
  const servers = serverFiles.flatMap((f) => majors(f, /image:\s*postgres:(\d+)-alpine/g));

  it('is one major, in every Dockerfile stage', () => {
    expect(new Set(clients).size).toBe(1);
  });

  it('is named by its pinned major on every line that installs it', () => {
    // Line by line: the majors above are gathered from every stage of a file
    // at once, so one stage back on the unpinned postgresql-client passed as
    // long as another stage still named the pinned one.
    const unpinned = clientFiles.flatMap((f) => {
      const installs = instructions(f).filter((line) => /\bapk add\b/.test(line) && /postgresql\d*-client/.test(line));
      if (installs.length === 0) throw new Error(`${f} no longer installs a PostgreSQL client with apk add; update this test with the file`);
      return installs
        .filter((line) => [...line.matchAll(/postgresql(\d*)-client/g)].some((m) => m[1] === ''))
        .map((line) => `${f}: ${line.trim()}`);
    });
    expect(unpinned).toEqual([]);
  });

  // Per file, the checks above were satisfied by any stage: the builder stage
  // of Dockerfile.prod installs the client too, so the production stage, the
  // image that runs pg_dump and psql, could lose it and every check passed.
  it('is installed in the stage that runs, in every Dockerfile', () => {
    const missing = clientFiles.filter((f) => {
      const stages = instructions(f).join('\n').split(/^FROM\s/m);
      const last = stages[stages.length - 1];
      return !/\bapk add\b[^\n]*postgresql\d+-client/.test(last);
    });
    expect(missing).toEqual([]);
  });

  it('is pinned against one server major, the same in both compose files and CI', () => {
    expect(new Set(servers).size).toBe(1);
  });

  it('is not older than the server image, or pg_dump refuses to dump it', () => {
    expect(clients[0]).toBeGreaterThanOrEqual(servers[0]);
  });
});

describe('backend/scripts/restore.sh', () => {
  const script = read('backend/scripts/restore.sh').replace(/\r\n/g, '\n');

  it('ends the load with the statements the dashboard restore ends it with, emptying the login sessions', () => {
    // The statements, as the script holds them.
    const held = /^RESTORE_TRAILER=\$\(cat <<'SQL'\n([\s\S]*?)\nSQL\n\)$/m.exec(script);
    if (!held) throw new Error('restore.sh no longer holds RESTORE_TRAILER in a heredoc; update this test with the script');
    expect(held[1].split('\n')).toEqual(RESTORE_TRAILER);

    // Handed to the awk step that writes the file psql loads.
    const awk = /awk -v key="\$RESTRICT_KEY" -v trailer="\$RESTORE_TRAILER" '\n([\s\S]*?)\n' > "\$PREPARED"/.exec(script);
    if (!awk) throw new Error('restore.sh no longer hands RESTORE_TRAILER to its awk step; update this test with the script');
    const program = awk[1];

    // Printed once, as the last thing the END block does: END runs after
    // every line of the dump has gone through, and only once it has passed
    // the checks. Anywhere else, the sessions are emptied before the dump
    // brings them back, or not at all.
    expect(program.match(/\bprint trailer\b/g) ?? []).toHaveLength(1);
    const end = /\n\s*END \{\n([\s\S]*)\n\s*\}\s*$/.exec(program);
    if (!end) throw new Error("restore.sh's awk step no longer ends with an END block; update this test with the script");
    const statements = end[1].split('\n').map((line) => line.trim()).filter(Boolean);
    expect(statements[statements.length - 1]).toBe('print trailer');
  });
});

describe('the special characters a password needs one of', () => {
  // Written in both packages: the browser checks as you type, the server
  // decides. The two used to differ, so a password the checklist passed was
  // refused on submit.
  const pattern = (rel: string) => {
    const m = /export const SPECIAL_CHARACTER = (\/.+\/[a-z]*);/.exec(read(rel));
    if (!m) throw new Error(`${rel} no longer declares SPECIAL_CHARACTER; update this test with the file`);
    return m[1];
  };

  it('are the same in the browser and on the server', () => {
    expect(pattern('frontend/src/utils/validation.ts')).toBe(pattern('backend/src/utils/validation.ts'));
  });
});

describe('the email address check', () => {
  // Written in both packages. The browser's copy decides whether the sign-in
  // page sends an address at all, so it must never refuse one the server
  // would take.
  const body = (rel: string, name: string) => {
    const m = new RegExp(`export function ${name}\\(email: string\\): boolean \\{\\n([\\s\\S]*?)\\n\\}`).exec(read(rel));
    if (!m) throw new Error(`${rel} no longer declares ${name}; update this test with the file`);
    return m[1];
  };
  const limit = (rel: string) => {
    const m = /export const MAX_EMAIL_LENGTH = (\d+);/.exec(read(rel));
    if (!m) throw new Error(`${rel} no longer declares MAX_EMAIL_LENGTH; update this test with the file`);
    return m[1];
  };

  it('is the same in the browser and on the server', () => {
    expect(body('frontend/src/utils/validation.ts', 'isValidEmail')).toBe(body('backend/src/utils/validation.ts', 'validateEmail'));
    expect(limit('frontend/src/utils/validation.ts')).toBe(limit('backend/src/utils/validation.ts'));
  });
});

describe('what someone who may not change their own email address is told', () => {
  // Profile shows it in place of Change Email, and the server refuses the
  // change with it.
  it('is one sentence on the Profile page and in the server\'s refusal', () => {
    const shown = /const OWN_EMAIL_HELD_BY_PROVIDER = '([^']*)';/.exec(read('frontend/src/components/profile/ChangeEmailForm.tsx'))?.[1];
    expect(shown).toBe(OWN_EMAIL_HELD_BY_PROVIDER);
  });
});

describe('what someone is told while a backup is restored', () => {
  // A sign-in through a provider ends on a page, which has the sentence of its own.
  it('is one sentence in the server\'s answers and after a sign-in through a provider', () => {
    const shown = /^ {2}restoring: '([^']*)',$/m.exec(read('frontend/src/services/openidErrors.ts'))?.[1];
    expect(shown).toBe(RESTORING_MESSAGE);
  });
});

describe('a refusal for want of a sign-in', () => {
  // A form that checks the password shows every 401 itself, and holds its page
  // for this one alone: it goes by the code.
  it('carries a code the frontend knows, which no wrong password has', () => {
    const known = /export function signInHasEnded[\s\S]*?\[([^\]]*)\]/.exec(read('frontend/src/utils/errors.ts'))?.[1].split(',').map((code) => code.trim().slice(1, -1));
    expect(known).toEqual([notSignedIn(null).code, signInTooOld().code]);
    // The guards have it from there alone.
    for (const file of ['stillAllowed.ts', 'rbac.ts', 'adminMfa.ts', 'auth.ts']) {
      expect([file, read(`backend/src/middleware/${file}`).match(/status\(401\)/g)]).toEqual([file, null]);
    }
    const wrong = read('backend/src/services/confirmIdentity.ts');
    for (const code of known ?? []) expect(wrong).not.toContain(code);
  });
});

describe('the signed-in user, which the server sends and the client reads', () => {
  // clientUser adds fields to the sanitised account; the frontend's User
  // declares what the pages may read of it.
  it('declares on the frontend every field clientUser adds', () => {
    const fn = /export async function clientUser\([\s\S]*?\n\}\n/.exec(read('backend/src/routes/auth.ts'))?.[0] ?? '';
    const returned = /return \{([\s\S]*?)\n {2}\};/.exec(fn)?.[1] ?? '';
    const named = [...returned.matchAll(/^\s+(\w+):/gm)].map((m) => m[1]);
    const spread = [...fn.matchAll(/let \w+: \{ (\w+):/g)].map((m) => m[1]);
    const added = [...named, ...spread];
    const declared = interfaceFields(read('frontend/src/types/index.ts'), 'User').map((line) => line.split(/\??:/)[0]);

    expect(added).toEqual(expect.arrayContaining(['apiKeysAllowed', 'emailChangeAllowed', 'adminMfaDeadline']));
    expect(added.filter((field) => !declared.includes(field))).toEqual([]);
  });
});

/** An interface's fields, one per line, with comments and spacing removed; what it extends comes first. */
function interfaceFields(source: string, name: string): string[] {
  const m = new RegExp(`export interface ${name} (extends [\\w, ]+ )?\\{([\\s\\S]*?)\\n\\}`).exec(source);
  if (!m) throw new Error(`no interface ${name}; update this test with the declaration`);
  return [m[1] ?? '', m[2]
    .replace(/\/\*[\s\S]*?\*\//g, '')].join('\n')
    .split('\n')
    .map((line) => line.replace(/\/\/.*$/, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

describe('the combat state the server sends and the client reads', () => {
  const server = read('backend/src/websocket/initiativeState.ts');
  const client = read('frontend/src/types/index.ts');

  it.each(['CombatantEntry', 'CombatState'])('%s has the same fields on both sides', (name) => {
    expect(interfaceFields(client, name)).toEqual(interfaceFields(server, name));
  });
});

describe('campaign.access.revoked, which the server sends and the client reads', () => {
  const server = read('backend/src/websocket/utils.ts');
  const client = read('frontend/src/types/index.ts');
  const reasons = (source: string) => {
    const m = /export type AccessRevokedReason = ([^;]+);/.exec(source);
    if (!m) throw new Error('no AccessRevokedReason; update this test with the declaration');
    return m[1].replace(/\s+/g, ' ').trim();
  };

  it('has the same fields and reasons on both sides', () => {
    expect(interfaceFields(client, 'AccessRevoked')).toEqual(interfaceFields(server, 'AccessRevoked'));
    expect(reasons(client)).toBe(reasons(server));
  });
});

describe('chat.message, which the server sends and the client reads', () => {
  it('has the same fields on both sides', () => {
    expect(interfaceFields(read('frontend/src/types/index.ts'), 'ChatMessageBroadcast')).toEqual(
      interfaceFields(read('backend/src/websocket/handlers/chat.ts'), 'ChatMessageBroadcast')
    );
  });
});

describe('campaign.settings.updated, which the server sends and the client reads', () => {
  it('has the same fields on both sides', () => {
    expect(interfaceFields(read('frontend/src/types/index.ts'), 'CampaignSettingsUpdatedBroadcast')).toEqual(
      interfaceFields(read('backend/src/routes/campaigns.ts'), 'CampaignSettingsUpdatedBroadcast')
    );
  });
});

describe('gameSystem.changed, which the server sends and the client reads', () => {
  const client = read('frontend/src/types/index.ts');
  const server = read('backend/src/routes/adminGameSystems.ts');

  it('has the same fields on both sides', () => {
    expect(interfaceFields(client, 'GameSystemChangedBroadcast')).toEqual(interfaceFields(server, 'GameSystemChangedBroadcast'));
  });

  it('names the same changes on both sides', () => {
    const line = (source: string) => /export type GameSystemChange = .*;/.exec(source)?.[0] ?? 'missing';
    expect(line(client)).toBe(line(server));
  });
});

describe('dice.roll, which the client sends and the server checks', () => {
  it('names the fields DiceRollSchema takes, and no others', () => {
    const declared = interfaceFields(read('frontend/src/types/index.ts'), 'DiceRollEvent').map((line) => /^(\w+)\??:/.exec(line)?.[1] ?? line);
    expect(declared.sort()).toEqual(Object.keys(DiceRollSchema.shape).sort());
  });
});

describe('chat.message, which the client sends and the server checks', () => {
  const fields = interfaceFields(read('frontend/src/types/index.ts'), 'ChatMessageEvent');

  it('names the fields ChatMessageSchema takes, and no others', () => {
    const declared = fields.map((line) => {
      const m = /^(\w+)\??:/.exec(line);
      if (!m) throw new Error(`ChatMessageEvent has a line this test cannot read: ${line}`);
      return m[1];
    });
    expect(declared.sort()).toEqual(Object.keys(ChatMessageSchema.shape).sort());
  });

  it('asks for the types the schema takes', () => {
    const line = fields.find((l) => l.startsWith('type:')) ?? '';
    expect([...line.matchAll(/MessageType\.(\w+)/g)].map((m) => m[1]).sort()).toEqual([...CHAT_TYPES].sort());
  });
});

describe('the kinds of chat message', () => {
  it('are the same in the database schema and the frontend', () => {
    const prismaBlock = /enum MessageType \{([^}]*)\}/.exec(read('backend/prisma/schema.prisma'));
    const frontendBlock = /export enum MessageType \{([^}]*)\}/.exec(read('frontend/src/types/index.ts'));
    if (!prismaBlock || !frontendBlock) throw new Error('a MessageType enum moved; update this test');
    const database = prismaBlock[1].split('\n').map((l) => l.replace(/\/\/.*$/, '').trim()).filter(Boolean);
    const frontend = [...frontendBlock[1].matchAll(/(\w+)\s*=\s*'(\w+)'/g)].map((m) => {
      expect(m[1]).toBe(m[2]);
      return m[2];
    });
    expect(frontend).toEqual(database);
  });
});

// The Role picker under Members offers every role but the GM, read from the
// frontend's enum; the role route takes the database's.
describe('the roles in a campaign', () => {
  it('are the same in the database schema and the frontend', () => {
    const prismaBlock = /enum CampaignRole \{([^}]*)\}/.exec(read('backend/prisma/schema.prisma'));
    const frontendBlock = /export enum CampaignRole \{([^}]*)\}/.exec(read('frontend/src/types/index.ts'));
    if (!prismaBlock || !frontendBlock) throw new Error('a CampaignRole enum moved; update this test');
    const database = prismaBlock[1].split('\n').map((l) => l.replace(/\/\/.*$/, '').trim()).filter(Boolean);
    const frontend = [...frontendBlock[1].matchAll(/(\w+)\s*=\s*'(\w+)'/g)].map((m) => {
      expect(m[1]).toBe(m[2]);
      return m[2];
    });
    expect(frontend).toEqual(database);
  });
});

describe('the map limits', () => {
  it('are the same file in the browser and on the server', () => {
    expect(read('frontend/src/constants/mapLimits.ts')).toBe(read('backend/src/validators/mapLimits.ts'));
  });
});

describe('the drawing limits', () => {
  it('are the same file in the browser and on the server', () => {
    expect(read('frontend/src/constants/drawingLimits.ts')).toBe(read('backend/src/validators/drawingLimits.ts'));
  });

  it.each([
    ['DrawingAudience', DRAWING_AUDIENCES],
    ['DrawingLayer', DRAWING_LAYERS],
  ] as const)('name the values of %s the database has, in its order', (name, values) => {
    const block = new RegExp(`enum ${name} \\{([^}]*)\\}`).exec(read('backend/prisma/schema.prisma'));
    if (!block) throw new Error(`no enum ${name} in the schema; update this test`);
    const database = block[1].split('\n').map((l) => l.replace(/\/\/.*$/, '').trim()).filter(Boolean);
    expect([...values]).toEqual(database);
  });
});

// A drawing is declared in several places: the schema that decides what is
// stored (NewDrawingSchema), the shape every path sends (DrawingSent), the
// API document's Drawing schema and the WebSocket guide's table of fields.
// A field added to one and not the others is one a script is told nothing
// of, or one the server drops.
describe('the fields of a drawing', () => {
  const taken = Object.keys(NewDrawingSchema.shape).sort();
  const sentFields = interfaceFields(read('backend/src/services/mapDrawings.ts'), 'DrawingSent').map((line) => {
    const m = /^(\w+)\??:/.exec(line);
    if (!m) throw new Error(`DrawingSent has a line this test cannot read: ${line}`);
    return m[1];
  });
  const drawingSchema = () => {
    const m = /\n {4}Drawing:\n[\s\S]*?\n {6}properties:\n([\s\S]*?)\n {6}required: \[([^\]]*)\]/.exec(read('backend/docs/API_DOCUMENTATION.yaml'));
    if (!m) throw new Error('the API document no longer has the Drawing schema where this test looks; update this test with the file');
    return { properties: m[1], required: m[2].split(',').map((f) => f.trim()) };
  };

  it('are sent as the schema takes them, with the id, the author and the time the server sets', () => {
    expect([...sentFields].sort()).toEqual([...taken, 'authorId', 'createdAt', 'id'].sort());
  });

  it('are the properties of the Drawing schema in the API document, every one required', () => {
    const { properties, required } = drawingSchema();
    expect([...properties.matchAll(/^ {8}(\w+):/gm)].map((p) => p[1]).sort()).toEqual([...sentFields].sort());
    expect([...required].sort()).toEqual([...sentFields].sort());
  });

  it('take the kinds of drawing the limits file names, in the API document', () => {
    const kinds = /^ {8}kind:\n {10}type: string\n {10}enum: \[([^\]]*)\]/m.exec(drawingSchema().properties);
    if (!kinds) throw new Error('the Drawing schema no longer lists its kinds where this test looks; update this test with the file');
    expect(kinds[1].split(',').map((k) => k.trim())).toEqual([...DRAWING_KINDS]);
  });

  it('are the rows of the WebSocket guide\'s table of what a drawing is', () => {
    const guide = read('backend/docs/WEBSOCKET_DOCUMENTATION.md');
    const at = guide.indexOf('**What a drawing is.**');
    if (at === -1) throw new Error('the WebSocket guide no longer has "What a drawing is"; update this test with the file');
    const table = guide.slice(at).split('\n\n')[1] ?? '';
    const rows = table.split('\n').filter((l) => /^\| `\w+` \|/.test(l)).map((l) => /^\| `(\w+)`/.exec(l)![1]);
    expect(rows.sort()).toEqual(taken);
  });
});

// The page holds a drawing as the server sends it, and the draw tool sends
// each drawing event in the shape its schema reads. A field the server adds
// and the page does not declare is one it never draws; one the tool sends
// that the schema does not take is dropped on the way.
describe('a drawing as the page holds it, and the drawing events the page sends', () => {
  const types = read('frontend/src/types/drawings.ts');
  const names = (name: string) => interfaceFields(types, name).map((line) => {
    const m = /^(\w+)\??:/.exec(line);
    if (!m) throw new Error(`${name} has a line this test cannot read: ${line}`);
    return m[1];
  });

  it('has the fields DrawingSent has, of the same types', () => {
    expect(interfaceFields(types, 'Drawing')).toEqual(interfaceFields(read('backend/src/services/mapDrawings.ts'), 'DrawingSent'));
  });

  // `opId` is no field of an event's schema: the handlers read it from the
  // payload as it came (websocket/opId.ts) and echo it.
  const sent: Array<[string, { shape: object }, string[]]> = [
    ['NewDrawing', NewDrawingSchema, []],
    ['DrawingPreview', DrawingPreviewSchema, []],
    ['DrawingAddEvent', DrawingAddEventSchema, ['opId']],
    ['DrawingRemoveEvent', DrawingRemoveEventSchema, ['opId']],
    ['DrawingClearMineEvent', DrawingClearMineEventSchema, ['opId']],
    ['DrawingClearEvent', DrawingClearEventSchema, ['opId']],
    ['DrawingPreviewEvent', DrawingPreviewEventSchema, []],
    ['DrawingsRequestEvent', DrawingsRequestEventSchema, []],
  ];
  it.each(sent)('%s names the fields its schema takes, and no others', (name, schema, echoed) => {
    expect(names(name).sort()).toEqual([...Object.keys(schema.shape), ...echoed].sort());
  });

  // What the page reads of each drawing event the server sends. The server
  // declares each payload where it builds it (services/mapDrawings.ts) and
  // the handlers hold what they send to it; the names and which may be
  // left out must agree. The drawing inside is the check above's.
  const withOptional = (source: string, name: string) => interfaceFields(source, name).map((line) => {
    const m = /^(\w+)(\??):/.exec(line);
    if (!m) throw new Error(`${name} has a line this test cannot read: ${line}`);
    return `${m[1]}${m[2]}`;
  }).sort();
  it.each(['DrawingAddedBroadcast', 'DrawingRemovedBroadcast', 'DrawingsClearedBroadcast', 'DrawingPreviewedBroadcast', 'DrawingsStateBroadcast'])(
    '%s has the fields the server sends, the same ones optional',
    (name) => {
      expect(withOptional(types, name)).toEqual(withOptional(read('backend/src/services/mapDrawings.ts'), name));
    },
  );
});

// A campaign archive carries each drawing as the exporter writes it and the
// importer reads it with the schema that decides what is stored. A field the
// schema takes and the exporter leaves out is lost on every round trip.
describe('a drawing as a campaign archive carries it', () => {
  const row: MapDrawing = {
    id: 'drawing', mapId: 'map', authorId: null, audience: 'ALL', layer: 'MARKUP', kind: 'line', color: '#1a1a1a',
    fillColor: null, pattern: null, stamp: null, width: 2, rotation: 0, sortKey: 0, points: [[0, 0], [1, 1]], text: null,
    createdAt: new Date(0),
  };

  // And the share of the map's markup layer it counts to, which the
  // import reads beside the schema, to give it back to its share.
  it('has the fields the import takes, and its share, and no others', () => {
    expect(Object.keys(drawingForArchive(row, null)).sort()).toEqual([...Object.keys(NewDrawingSchema.shape), 'share'].sort());
  });

  it('is stored by the import in columns of MapDrawing, every field of it', () => {
    const columns: string[] = Object.values(Prisma.MapDrawingScalarFieldEnum);
    expect(Object.keys(NewDrawingSchema.shape).filter((field) => !columns.includes(field))).toEqual([]);
  });
});

describe('the token centre', () => {
  it('is the same file in the browser and on the server', () => {
    expect(read('frontend/src/utils/tokenCentre.ts')).toBe(read('backend/src/utils/tokenCentre.ts'));
  });
});

describe('sight on the map', () => {
  it('is cast by the same file in the browser and on the server', () => {
    expect(read('frontend/src/utils/raycasting.ts')).toBe(read('backend/src/utils/raycasting.ts'));
  });

  it('finds walls near a point with the same file in the browser and on the server', () => {
    expect(read('frontend/src/utils/spatialIndex.ts')).toBe(read('backend/src/utils/spatialIndex.ts'));
  });

  it('reads where a stored wall or light is with the same file in the browser and on the server', () => {
    expect(read('frontend/src/utils/storedGeometry.ts')).toBe(read('backend/src/utils/storedGeometry.ts'));
  });
});

// A map drawn in CozyVTT is made no wider or taller than the server keeps,
// so its picture is never refused on Save.
describe('the largest side a picture may have', () => {
  it('is the same file in the browser and on the server', () => {
    expect(read('frontend/src/constants/pictureSizeLimits.ts')).toBe(read('backend/src/validators/pictureSizeLimits.ts'));
  });

  it('is the one the server checks pictures against', () => {
    expect(PICTURE_LIMITS.maxSide).toBe(PICTURE_SIZE_LIMITS.maxSide);
    expect(read('backend/src/utils/pictureLimits.ts')).toContain('maxSide: PICTURE_SIZE_LIMITS.maxSide,');
  });
});

describe('the limits on an upload\'s name, description and tags', () => {
  it('are the same file in the browser and on the server', () => {
    expect(read('frontend/src/constants/assetLimits.ts')).toBe(read('backend/src/validators/assetLimits.ts'));
  });
});

// The server takes display names of 1 to 50 characters; Profile, Sign Up and
// the setup wizard refused one-letter names it accepts, each with its own
// numbers, and Sign Up said "less than 50" where 50 passes.
describe('the display name limits', () => {
  it('are the same file in the browser and on the server', () => {
    expect(read('frontend/src/constants/accountLimits.ts')).toBe(read('backend/src/validators/accountLimits.ts'));
  });

  it.each(['frontend/src/pages/ProfilePage.tsx', 'frontend/src/pages/auth/RegisterPage.tsx', 'frontend/src/pages/SetupWizardPage.tsx'])(
    'are what %s uses, with no number of its own',
    (page) => {
      const source = read(page);
      expect(source).toContain("from '@/constants/accountLimits'");
      expect(source).not.toMatch(/Display name must be (at least|less than|50)|maxLength=\{50\}|\.length\}\/50</);
    }
  );
});

// Profile said "of 10 backup codes left", repeating the server's count.
describe('the number of two-factor backup codes', () => {
  it('is the one the server makes, read by the profile', () => {
    expect(read('backend/src/utils/backupCodes.ts')).toContain('BACKUP_CODE_COUNT');
    const profile = read('frontend/src/components/profile/MFASection.tsx');
    expect(profile).toContain("from '@/constants/accountLimits'");
    expect(profile).not.toMatch(/of \d+ backup codes/);
  });
});

describe('the Invite Player search limits', () => {
  it('are the same file in the browser and on the server', () => {
    expect(read('frontend/src/constants/inviteSearchLimits.ts')).toBe(read('backend/src/validators/inviteSearchLimits.ts'));
  });

  it('are what the Invite Player dialog uses, with no number of its own', () => {
    const dialog = read('frontend/src/components/campaign/InvitePlayerModal.tsx');
    expect(dialog).toContain("from '@/constants/inviteSearchLimits'");
    expect(dialog).not.toMatch(/first \d+ matches|Type \d+ or more/);
  });
});

describe('the character sheet limits', () => {
  it('are the same file in the browser and on the server', () => {
    expect(read('frontend/src/constants/sheetLimits.ts')).toBe(read('backend/src/validators/game-systems/sheetLimits.ts'));
  });
});

describe('the creature and stat block limits', () => {
  it('are the same file in the browser and on the server', () => {
    expect(read('frontend/src/constants/statBlockLimits.ts')).toBe(read('backend/src/validators/statBlockLimits.ts'));
  });
});

describe('the limits on a token\'s conditions and size', () => {
  it('are the same file in the browser and on the server', () => {
    expect(read('frontend/src/constants/tokenLimits.ts')).toBe(read('backend/src/validators/tokenLimits.ts'));
  });
});

// Poisoned is one of the 5E sheet's condition boxes. Exhausted is not any
// more, since the sheet records exhaustion as a level, but a sheet saved before
// 1.3.0 can hold it; it is still a name in the shared list the token editor
// offers.
describe('the conditions that cancel advantage on initiative', () => {
  it('are names in the shared 5E condition list', () => {
    const list = /export const FIFTH_EDITION_CONDITIONS[^=]*=\s*\[([^\]]*)\]/.exec(read('frontend/src/game-systems/conditionLists.ts'));
    if (!list) throw new Error('frontend/src/game-systems/conditionLists.ts no longer declares FIFTH_EDITION_CONDITIONS as a list');
    const written = [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1].toLowerCase());
    expect(FIFTH_EDITION_CHECK_DISADVANTAGE_CONDITIONS.length).toBeGreaterThan(0);
    expect(FIFTH_EDITION_CHECK_DISADVANTAGE_CONDITIONS.filter((name) => !written.includes(name))).toEqual([]);
  });

  it('are written in lower case by the sheet', () => {
    const editor = read('frontend/src/components/character-sheets/fifth-edition/FifthEditionCharacterEditor.tsx');
    expect(editor).toContain("updateField('conditions', [...currentConditions, condition.toLowerCase()]);");
  });
});

describe('the limits on a campaign\'s name and description', () => {
  it('are the same file in the browser and on the server', () => {
    expect(read('frontend/src/constants/campaignLimits.ts')).toBe(read('backend/src/validators/campaignLimits.ts'));
  });
});

describe('the chat limits', () => {
  it('are the same file in the browser and on the server', () => {
    expect(read('frontend/src/constants/chatLimits.ts')).toBe(read('backend/src/validators/chatLimits.ts'));
  });

  it('give the chat box its longest message, with no number of its own', () => {
    const panel = read('frontend/src/components/campaign/ChatPanel.tsx');
    expect(panel).toContain("from '@/constants/chatLimits'");
    expect(panel).not.toMatch(/\b2000\b|MAX_MESSAGE_LENGTH = /);
  });

  it('give the history route its longest page, which the chat reads as it looks back', () => {
    expect(read('backend/src/routes/campaigns.ts')).toContain('limitNum > MAX_CHAT_HISTORY_PAGE');
    const walk = read('frontend/src/utils/messageHistory.ts');
    expect(walk).toContain("from '@/constants/chatLimits'");
    expect(walk).toContain('let limit = MAX_CHAT_HISTORY_PAGE;');
    expect(walk).toContain('read(limit, cursor)');
  });
});

describe('the limits of a note, and of the texts of the sign-in settings', () => {
  it.each(['noteLimits.ts', 'signInLimits.ts'])('are the same file in the browser and on the server: %s', (file) => {
    expect(read(`frontend/src/constants/${file}`)).toBe(read(`backend/src/validators/${file}`));
  });
});

describe('the dice limits', () => {
  it('are the same file in the browser and on the server', () => {
    expect(read('frontend/src/constants/diceLimits.ts')).toBe(read('backend/src/validators/diceLimits.ts'));
  });

  it.each([
    'frontend/src/components/campaign/DiceRoller.tsx',
    'frontend/src/components/campaign/DiceMacroManager.tsx',
  ])('give the boxes in %s their longest, with no number of their own', (file) => {
    const source = read(file);
    expect(source).toContain("from '@/constants/diceLimits'");
    expect(source).not.toMatch(/maxLength=\{\d+\}/);
  });
});

describe('the refusal of the tag kept for drawn maps', () => {
  it.each([
    'backend/src/validators/assets.ts',
    'frontend/src/components/assets/AssetUploadModal.tsx',
  ])('is the mirrored asset limits file\'s in %s, with no wording of its own', (file) => {
    const source = read(file);
    expect(source).toContain('DRAWN_MAP_TAG_REFUSAL');
    expect(source).not.toMatch(/is kept for maps drawn in CozyVTT/);
  });
});

describe('the files each kind of asset may be uploaded as', () => {
  it('are the same file in the browser and on the server', () => {
    expect(read('frontend/src/constants/uploadTypes.ts')).toBe(read('backend/src/validators/uploadTypes.ts'));
  });
});

describe('the campaign archive format version', () => {
  it('is the one the import window reads in the browser', () => {
    const reader = read('frontend/src/utils/archiveManifest.ts').match(/^const FORMAT_VERSION = (\d+);$/m);
    expect(Number(reader?.[1])).toBe(IMPORT_LIMITS.FORMAT_VERSION);
  });
});

describe('the socket flood ceilings in the WebSocket guide', () => {
  const guide = read('backend/docs/WEBSOCKET_DOCUMENTATION.md');
  const per: Record<number, string> = { 1000: 'a second', 10000: 'every ten seconds', 60000: 'a minute' };
  const inWords = (windows: readonly CeilingWindow[]) =>
    windows.map(({ limit, windowMs }) => `${limit} ${per[windowMs] ?? `every ${windowMs} ms`}`).join(' and ');
  /** The rows of the guide's table of ceilings, as cells. */
  const rows = guide
    .slice(guide.indexOf('**Flood ceilings.**'), guide.indexOf('**Connections per user.**'))
    .split('\n')
    .filter((line) => line.startsWith('| '))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
  /** The ceiling the guide gives `event`: its row's second cell, up to the first comma or semicolon. */
  const stated = (event: string) =>
    rows.find((cells) => cells[0].includes(`\`${event}\``))?.[1].split(/[;,]/)[0].trim();

  it.each(Object.entries(SOCKET_CEILINGS))('%s is stated as the server applies it', (event, ceiling) => {
    expect(stated(event)).toBe(inWords(ceiling.windows));
  });

  it('exploration:reveal is stated as the server applies it', () => {
    expect(stated('exploration:reveal')).toBe(inWords([{ limit: REVEALS_PER_SECOND, windowMs: 1000 }]));
  });

  it('every event one socket sends is stated as the server counts it', () => {
    expect(guide).toContain(`one socket may send at most ${SOCKET_EVENTS_PER_SECOND} events a second`);
  });

  it('what is held for a client that does not read is stated as the server bounds it', () => {
    expect(guide).toContain(
      `more than ${MAX_QUEUED_PACKETS.toLocaleString('en-US')} packets, or ${MAX_QUEUED_BYTES / (1024 * 1024)} MiB of them, wait`
    );
    expect(guide).toContain(`more than ${MAX_QUEUED_BYTES_PER_USER / (1024 * 1024)} MiB waiting over all its connections`);
    expect(guide).toContain(`more than ${QUEUED_IN_ALL.atMostBytes / (1024 * 1024)} MiB wait for everybody together`);
  });
});

describe('the SESSION_SECRET examples in the example files and the guides', () => {
  const files = ['.env.example', 'backend/.env.example', 'docs/DEPLOYMENT.md', 'docs/DEVELOPMENT.md', 'README.md'];
  /** Each `SESSION_SECRET=value` line, with the file it is in and the value as dotenv reads it. */
  const examples = files.flatMap((rel) =>
    [...read(rel).matchAll(/^\s*SESSION_SECRET=(.+)$/gm)].map((m) => ({ file: rel, value: m[1].trim().replace(/^(["'])(.*)\1$/, '$2') }))
  );

  it('are all refused by a production server, so a block copied as written does not run on a known secret', () => {
    expect(examples.length).toBeGreaterThan(0);
    expect(examples.filter(({ value }) => sessionSecretProblem(value) === null)).toEqual([]);
  });
});

describe('the themes and fonts the server accepts', () => {
  const themes = read('frontend/src/themes.ts');
  /** The `id` of every entry in one of the file's exported arrays. */
  const ids = (name: string) => {
    const start = themes.indexOf(`export const ${name}`);
    if (start === -1) throw new Error(`frontend/src/themes.ts no longer declares ${name}; update this test with the file`);
    const block = themes.slice(start, themes.indexOf('\n];', start));
    return [...block.matchAll(/^\s+id: '([^']+)',$/gm)].map((m) => m[1]);
  };

  it('are the themes the app offers, and custom', () => {
    expect([...THEME_IDS].sort()).toEqual([...ids('PRESET_THEMES'), 'custom'].sort());
  });

  it('are the fonts the app offers', () => {
    expect([...FONT_IDS].sort()).toEqual(ids('FONT_OPTIONS').sort());
  });
});

describe('the DATABASE_URL block in backup.sh and restore.sh', () => {
  const block = (rel: string) => {
    const source = read(rel);
    const start = source.indexOf('# Parse DATABASE_URL');
    if (start === -1) throw new Error(`${rel} no longer has its "# Parse DATABASE_URL" block; update this test with the file`);
    return source.slice(start, source.indexOf('\nfi\n', start));
  };

  it('is the same in both scripts', () => {
    expect(block('backend/scripts/restore.sh')).toBe(block('backend/scripts/backup.sh'));
  });
});

describe('the kinds of thing that can use an asset', () => {
  /** The members of `export type AssetUseKind = | 'a' | 'b';` in a file. */
  const union = (rel: string) => {
    const m = /export type AssetUseKind =([^;]+);/.exec(read(rel));
    if (!m) throw new Error(`${rel} no longer declares AssetUseKind; update this test with the file`);
    return [...m[1].matchAll(/'([A-Za-z]+)'/g)].map((k) => k[1]).sort();
  };
  const server = union('backend/src/services/assetUsage.ts');

  it('are the same in the browser and on the server', () => {
    expect(union('frontend/src/types/index.ts')).toEqual(server);
  });

  it('are all kept by the client when it reads a refusal', () => {
    const m = /const ASSET_USE_KINDS: readonly AssetUseKind\[\] = \[([^\]]+)\]/.exec(read('frontend/src/utils/errors.ts'));
    if (!m) throw new Error('frontend/src/utils/errors.ts no longer declares ASSET_USE_KINDS; update this test with the file');
    expect([...m[1].matchAll(/'([A-Za-z]+)'/g)].map((k) => k[1]).sort()).toEqual(server);
  });

  it('are listed in the API document', () => {
    const m = /enum: \[(map, token, character[^\]]*)\]/.exec(read('backend/docs/API_DOCUMENTATION.yaml'));
    if (!m) throw new Error('the API document no longer lists the asset use kinds; update this test with the file');
    expect(m[1].split(',').map((k) => k.trim()).sort()).toEqual(server);
  });
});

describe('the .dockerignore of each image', () => {
  /** A .dockerignore pattern as a regular expression: * stays inside a name, **\/ crosses folders. */
  function patternToRegExp(pattern: string): RegExp {
    let out = '';
    for (let i = 0; i < pattern.length; i++) {
      if (pattern.startsWith('**/', i)) {
        out += '(?:.*/)?';
        i += 2;
      } else if (pattern[i] === '*') out += '[^/]*';
      else if (pattern[i] === '?') out += '[^/]';
      else out += pattern[i].replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp(`^${out}/?$`);
  }

  /** Whether Docker leaves `file` out of the build context: the last pattern that matches decides, and ! puts a file back. */
  function ignored(rel: string, file: string): boolean {
    let result = false;
    for (const line of read(rel).split(/\r?\n/)) {
      const pattern = line.trim();
      if (!pattern || pattern.startsWith('#')) continue;
      const negated = pattern.startsWith('!');
      if (patternToRegExp(negated ? pattern.slice(1) : pattern).test(file)) result = !negated;
    }
    return result;
  }

  // Each image's Dockerfile copies its whole folder. The lists named four env
  // files, so a .env.staging or .env.test, or whatever a tool writes next,
  // went into the build context and the image.
  it.each(['backend/.dockerignore', 'frontend/.dockerignore'])('%s keeps every env file out of the build context except .env.example', (rel) => {
    const strays = ['.env', '.env.local', '.env.development', '.env.production', '.env.staging', '.env.test', '.env.production.local'];
    expect(strays.filter((file) => !ignored(rel, file))).toEqual([]);
    expect(ignored(rel, '.env.example')).toBe(false);
  });

  it('is the same rule in the two images', () => {
    const envLines = (rel: string) =>
      read(rel)
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.startsWith('.env') || line.startsWith('!.env'));
    expect(envLines('frontend/.dockerignore')).toEqual(envLines('backend/.dockerignore'));
  });
});

describe('the Node.js major', () => {
  const expected = read('.nvmrc').trim();

  /** The leading major of a version or range ("26", "26.x", ">=26.0.0", "^26.6.5"), or the text itself when it has none. */
  const majorOf = (version: string): string => /^\D{0,2}(\d+)/.exec(version)?.[1] ?? version;

  /** Every match of `pattern` in a file, as majors; a file the pattern no longer matches fails the check. */
  function found(rel: string, text: string, pattern: RegExp): string[] {
    const versions = [...text.matchAll(pattern)].map((m) => majorOf(m.slice(1).find((g) => g !== undefined) ?? ''));
    if (versions.length === 0) throw new Error(`${rel} no longer matches ${pattern}; update this test with the file`);
    return versions;
  }

  const pkg = (rel: string) =>
    JSON.parse(read(rel)) as { engines?: { node?: string }; devDependencies?: Record<string, string> };
  const lockedTypesNode = (rel: string) =>
    (JSON.parse(read(rel)) as { packages: Record<string, { version?: string }> }).packages['node_modules/@types/node']
      ?.version ?? 'missing';
  const workflows = ['.github/workflows/ci.yml', '.github/workflows/coverage.yml'];

  // A tag with no leading number (node:lts-alpine, node:current) is kept as
  // written, so it shows up as a disagreement.
  const places: [string, string[]][] = [
    ...['backend/Dockerfile', 'backend/Dockerfile.prod', 'frontend/Dockerfile', 'frontend/Dockerfile.prod'].map(
      (rel): [string, string[]] => [rel, found(rel, instructions(rel).join('\n'), /^FROM\s+node:(\S+)/gm)]
    ),
    ...workflows.map((rel): [string, string[]] => [rel, found(rel, read(rel), /^\s*node-version:\s*['"]?([^'"\s]+)/gm)]),
    [
      '.github/actions/build-and-smoke/action.yml',
      found('.github/actions/build-and-smoke/action.yml', read('.github/actions/build-and-smoke/action.yml'), /^\s*node-version:\s*['"]?([^'"\s]+)/gm),
    ],
    ['backend/package.json engines', [majorOf(pkg('backend/package.json').engines?.node ?? 'missing')]],
    ['frontend/package.json engines', [majorOf(pkg('frontend/package.json').engines?.node ?? 'missing')]],
    ...['backend', 'frontend'].flatMap((dir): [string, string[]][] => [
      [`${dir}/package.json @types/node`, [majorOf(pkg(`${dir}/package.json`).devDependencies?.['@types/node'] ?? 'missing')]],
      [`${dir}/package-lock.json @types/node`, [majorOf(lockedTypesNode(`${dir}/package-lock.json`))]],
    ]),
    ['README.md', found('README.md', read('README.md'), /^- Node\.js (\d+)\+/gm)],
    ['docs/DEVELOPMENT.md', found('docs/DEVELOPMENT.md', read('docs/DEVELOPMENT.md'), /\| Node\.js \| (\d+)\.x \||Comes with Node\.js (\d+)/g)],
    ['docs/DEPLOYMENT.md', found('docs/DEPLOYMENT.md', read('docs/DEPLOYMENT.md'), /Install Node\.js (\d+)|setup_(\d+)\.x/g)],
    ['docs/DEPLOYMENT.md, what node --version prints', found('docs/DEPLOYMENT.md', read('docs/DEPLOYMENT.md'), /prints `v(\d+)`/g)],
  ];

  it('is a major alone in .nvmrc, and an even one, which is what gets long-term support', () => {
    expect(expected).toMatch(/^\d+$/);
    expect(Number(expected) % 2).toBe(0);
  });

  it('is the same in every Dockerfile stage, CI job, engines field, @types/node and guide', () => {
    const disagree = places
      .filter(([, majors]) => majors.some((m) => m !== expected))
      .map(([where, majors]) => `${where}: ${majors.join(', ')}`);
    expect(disagree).toEqual([]);
  });

  // The jobs are counted so that a job added without a node-version, which
  // would run on the runner's own Node, fails here too.
  it.each(workflows)('is set in every job of %s that sets Node up', (rel) => {
    const setups = read(rel).match(/uses: actions\/setup-node@/g) ?? [];
    const versions = read(rel).match(/^\s*node-version:/gm) ?? [];
    expect(versions.length).toBe(setups.length);
  });
});

describe('the .npmrc each image installs with', () => {
  const dockerfiles = ['backend/Dockerfile', 'backend/Dockerfile.prod', 'frontend/Dockerfile', 'frontend/Dockerfile.prod'];

  /** The files a COPY line takes from the build context; none for a copy from another stage. */
  const copied = (line: string): string[] => {
    const words = line.trim().split(/\s+/).slice(1);
    if (words.some((word) => word.startsWith('--from='))) return [];
    const paths = words.filter((word) => !word.startsWith('--'));
    return paths.slice(0, -1);
  };

  it.each(dockerfiles)('is copied into every stage of %s before npm installs there', (rel) => {
    const stages = instructions(rel).join('\n').split(/^FROM\s/m).slice(1);
    const installing = stages.filter((stage) => /^RUN\b.*\bnpm (ci|install)\b/m.test(stage));
    if (installing.length === 0) throw new Error(`${rel} no longer runs npm ci or npm install; update this test with the file`);
    const late = installing.filter((stage) => {
      const lines = stage.split('\n');
      const install = lines.findIndex((line) => /^RUN\b.*\bnpm (ci|install)\b/.test(line));
      return !lines.slice(0, install).some((line) => /^COPY\s/.test(line) && copied(line).includes('.npmrc'));
    });
    expect(late.map((stage) => `${rel}: FROM ${stage.split('\n')[0]}`)).toEqual([]);
  });
});

describe.each(['backend', 'frontend'])('the npm overrides in %s/package.json', (dir) => {
  type LockPackage = { version?: string; dependencies?: Record<string, string> };
  const manifest = JSON.parse(read(`${dir}/package.json`)) as { overrides?: Record<string, unknown> };
  const lock = JSON.parse(read(`${dir}/package-lock.json`)) as { packages: Record<string, LockPackage> };

  /** Each override as [package above, package held, version held at]. */
  const overrides = Object.entries(manifest.overrides ?? {}).flatMap(([parent, held]) => {
    if (typeof held !== 'object' || held === null) throw new Error(`the override for ${parent} is not a map of packages to versions`);
    return Object.entries(held).map(([name, version]): [string, string, string] => {
      if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
        throw new Error(`the override of ${name} under ${parent} is not an exact version`);
      }
      return [parent, name, version];
    });
  });

  /** The x.y.z a version or a simple range starts from ("^7.1.5" gives 7.1.5). */
  const numbers = (version: string) => {
    const m = /(\d+)\.(\d+)\.(\d+)/.exec(version);
    if (!m) throw new Error(`${version} has no x.y.z version in it`);
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  };
  const newer = (a: string, b: string) => {
    const [x, y] = [numbers(a), numbers(b)];
    const i = x.findIndex((n, k) => n !== y[k]);
    return i !== -1 && x[i] > y[i];
  };

  /** Where npm installed `name` for the package at `where`: beside it, or higher up. */
  const installedFor = (where: string, name: string): LockPackage | undefined => {
    for (let base = where; ; base = base.slice(0, Math.max(base.lastIndexOf('/node_modules/'), 0))) {
      const found = lock.packages[`${base ? `${base}/` : ''}node_modules/${name}`];
      if (found || !base) return found;
    }
  };

  it('are installed at the version they name, wherever the package above them is', () => {
    const wrong = overrides.flatMap(([parent, name, version]) => {
      const parents = Object.keys(lock.packages).filter((where) => where.endsWith(`node_modules/${parent}`));
      if (parents.length === 0) return [`${parent}: not in the lockfile, so its override of ${name} does nothing`];
      return parents.flatMap((where) => {
        const installed = installedFor(where, name)?.version;
        return installed === version ? [] : [`${name} under ${where}: the lockfile has ${installed ?? 'nothing'}, the override ${version}`];
      });
    });
    expect(wrong).toEqual([]);
  });

  it('hold each package newer than the package above it asks for, or they are holding it back', () => {
    const wrong = overrides.flatMap(([parent, name, version]) => {
      const asked = lock.packages[`node_modules/${parent}`]?.dependencies?.[name];
      if (!asked) return [`${parent} no longer asks for ${name}: remove the override`];
      return newer(version, asked) ? [] : [`${parent} asks for ${name} ${asked}, the override holds it at ${version}: remove the override`];
    });
    expect(wrong).toEqual([]);
  });
});

describe('the character sheets, as the schemas take them and the frontend types describe them', () => {
  const schemas = 'backend/src/validators/game-systems';
  const types = 'frontend/src/types';
  const mismatches = sheetTypeMismatches([
    { label: '5E', schemaModule: `${schemas}/fifthEdition.schema`, schemaExport: 'fifthEditionCharacterDataSchema',
      typeModule: `${types}/game-systems/fifthEdition`, typeExport: 'FifthEditionCharacterData' },
    { label: 'Fantasy d20', schemaModule: `${schemas}/fantasyD20.schema`, schemaExport: 'fantasyD20CharacterDataSchema',
      typeModule: `${types}/game-systems/fantasyD20`, typeExport: 'FantasyD20CharacterData' },
    { label: 'Horror d100', schemaModule: `${schemas}/horrorD100Sheet.schema`, schemaExport: 'HorrorD100SheetSchema',
      typeModule: `${types}/game-systems/horrorD100Sheet`, typeExport: 'HorrorD100Sheet' },
    { label: 'Flexible', schemaModule: `${schemas}/flexible.schema`, schemaExport: 'flexibleCharacterDataSchema',
      typeModule: `${types}/flexible-character-sheet`, typeExport: 'FlexibleCharacterData' },
  ]);

  it.each(Object.keys(mismatches))('%s: the frontend type matches what the schema takes', (label) => {
    expect(mismatches[label]).toEqual([]);
  });
});

describe('the rebuilt Horror d100 sheet\'s skills, as the schema takes them and the rules list them', () => {
  it('are every skill of the rules\' list, the own language and the character\'s own skills, and no others', () => {
    expect(Object.keys(HorrorD100SheetSchema.shape.skills.unwrap().shape).sort()).toEqual(
      [...Object.keys(HORROR_D100_FIXED_SKILLS), ...Object.keys(HORROR_D100_SPECIALISED_SKILLS), 'languageOwn', 'own'].sort()
    );
  });
});

describe('the Basic Flexible sheet and the editor\'s section templates', () => {
  /** A literal from the frontend source as a plain value; every id is '<id>'. */
  function literal(node: ts.Expression): unknown {
    if (ts.isParenthesizedExpression(node)) return literal(node.expression);
    if (ts.isObjectLiteralExpression(node)) {
      return Object.fromEntries(node.properties.map((p) => {
        if (!ts.isPropertyAssignment(p)) throw new Error(`unexpected ${ts.SyntaxKind[p.kind]} in a section template`);
        const name = p.name.getText();
        return [name, name === 'id' ? '<id>' : literal(p.initializer)];
      }));
    }
    if (ts.isArrayLiteralExpression(node)) return node.elements.map((e) => literal(e));
    if (ts.isStringLiteral(node)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    throw new Error(`unexpected ${ts.SyntaxKind[node.kind]} in a section template; teach this test to read it`);
  }

  function editorSection(id: string): unknown {
    const file = 'frontend/src/components/character-sheets/flexible/utils/section-templates.ts';
    const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
    let found: unknown;
    const visit = (node: ts.Node): void => {
      if (ts.isObjectLiteralExpression(node)) {
        const idProp = node.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText() === 'id');
        const create = node.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText() === 'create');
        if (idProp && create && ts.isPropertyAssignment(idProp) && ts.isStringLiteral(idProp.initializer) && idProp.initializer.text === id
          && ts.isPropertyAssignment(create) && ts.isArrowFunction(create.initializer)) {
          found = literal(create.initializer.body as ts.Expression);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    if (found === undefined) throw new Error(`no '${id}' section template in ${file}`);
    return found;
  }

  const withoutIds = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, v) => (key === 'id' ? '<id>' : v)));

  it('has the editor\'s Attributes, Skills, Inventory and Background sections', () => {
    const sections = (flexibleBasicTemplate().data as { sections: unknown[] }).sections;
    expect(withoutIds(sections)).toEqual(['attributes', 'skills', 'inventory', 'background'].map(editorSection));
  });
});

describe('the fields of a wall and a light', () => {
  /** The fields a comparison in utils/spirit-layer.ts reads, as `a.<field> === b.<field>`. */
  function compared(name: string): string[] {
    const m = new RegExp(`function ${name}\\(a: \\w+, b: \\w+\\): boolean \\{([\\s\\S]*?)\\n\\}`).exec(read('backend/src/utils/spirit-layer.ts'));
    if (!m) throw new Error(`no ${name} in utils/spirit-layer.ts; update this test with the declaration`);
    return [...m[1].matchAll(/\ba\.(\w+) === b\.(\w+)/g)].map(([, left, right]) => {
      expect(left).toBe(right);
      return left;
    });
  }

  it('are all compared when a wall change is judged, as the schema takes them', () => {
    expect(compared('sameWall').sort()).toEqual(Object.keys(WallSegmentSchema.shape).sort());
  });

  it('are all compared when a light change is judged, as the schema takes them', () => {
    expect(compared('sameLight').sort()).toEqual(Object.keys(LightSourceSchema.shape).sort());
  });

  it.each(['WallSegment', 'SkippedWall', 'WallsAdded', 'FogState', 'LightSource'])('%s has the same fields in the browser and on the server', (name) => {
    expect(interfaceFields(read('frontend/src/types/walls.ts'), name)).toEqual(interfaceFields(read('backend/src/types/walls.ts'), name));
  });

  it('take the same wall types in the browser and on the server', () => {
    const wallType = (rel: string) => /export type WallType = ([^;]+);/.exec(read(rel))?.[1].replace(/\s+/g, ' ').trim();
    expect(wallType('frontend/src/types/walls.ts')).toBeDefined();
    expect(wallType('frontend/src/types/walls.ts')).toBe(wallType('backend/src/types/walls.ts'));
  });
});

describe('the game systems', () => {
  const schema = read('backend/prisma/schema.prisma');
  const frontendBlock = /export enum GameSystem \{([^}]*)\}/.exec(read('frontend/src/types/gameSystem.ts'));
  if (!frontendBlock) throw new Error('the frontend\'s GameSystem enum moved; update this test');

  it('are the supported ones in the frontend', () => {
    const frontend = [...frontendBlock[1].matchAll(/(\w+)\s*=\s*'(\w+)'/g)].map((m) => {
      expect(m[1]).toBe(m[2]);
      return m[2];
    });
    expect(frontend).toEqual([...SUPPORTED_GAME_SYSTEMS]);
  });

  it('are the ones the rules file lists, each named by its own stored value', () => {
    expect([...SUPPORTED_GAME_SYSTEMS]).toEqual([...BUILT_IN_SYSTEM_IDS]);
    expect(Object.entries(GameSystem)).toEqual(BUILT_IN_SYSTEM_IDS.map((id) => [id, id]));
    expect(BUILT_IN_SYSTEM_IDS.every((value) => isSupportedGameSystem(value))).toBe(true);
  });

  // The database lists them as rows of InstalledGameSystem, which the
  // migration and ensureBuiltInSystems insert from the same list
  // (installedGameSystemsMigration.test.ts, builtInSystems.test.ts).
  it('are no enum of the database schema: each model that names one refers to a row, which cannot go while it is named', () => {
    expect(schema).not.toMatch(/\benum GameSystem\b/);
    const naming = [...schema.matchAll(/\nmodel (\w+) \{([\s\S]*?)\n\}/g)].filter(([, , body]) => /^\s+gameSystem\s/m.test(body));
    expect(naming.map(([, model]) => model).sort()).toEqual(['Campaign', 'Character', 'CharacterTemplate', 'CreatureTemplate']);
    for (const [, , body] of naming) {
      expect(body).toMatch(/^\s+gameSystem\s+String\?$/m);
      expect(body).toMatch(/^\s+system\s+InstalledGameSystem\?\s+@relation\(fields: \[gameSystem\], references: \[id\], onDelete: Restrict\)$/m);
    }
  });

  it('are read from the values older versions used by the same alias table in the browser and on the server', () => {
    expect(read('frontend/src/legacy/gameSystemAliases.ts')).toBe(read('backend/src/legacy/gameSystemAliases.ts'));
  });

  it('name the value of the unreleased system older files can carry in one file, the same in the browser and on the server', () => {
    expect(read('frontend/src/legacy/retiredGameSystem.ts')).toBe(read('backend/src/legacy/retiredGameSystem.ts'));
  });
});

describe('the formula evaluator', () => {
  it('is the same file in the browser and on the server', () => {
    expect(read('frontend/src/utils/formula.ts')).toBe(read('backend/src/utils/formula.ts'));
  });

  it('imports nothing, so both projects can hold it', () => {
    expect(read('backend/src/utils/formula.ts')).not.toMatch(/^\s*import\b|\brequire\(|\bimport\(/m);
  });

  /**
   * The file's code alone: comments removed, and the text of every string
   * emptied, a template's `${}` parts kept. It reads no regular expression
   * literal, which the file must not have and the check below refuses.
   */
  function codeAlone(source: string): string {
    let code = '';
    let at = 0;
    while (at < source.length) {
      const char = source[at];
      if (source.startsWith('//', at)) {
        const end = source.indexOf('\n', at);
        at = end === -1 ? source.length : end;
      } else if (source.startsWith('/*', at)) {
        const end = source.indexOf('*/', at + 2);
        at = end === -1 ? source.length : end + 2;
        code += ' ';
      } else if (char === "'" || char === '"' || char === '`') {
        code += char;
        at += 1;
        while (at < source.length && source[at] !== char) {
          if (source[at] === '\\') {
            at += 2;
          } else if (char === '`' && source.startsWith('${', at)) {
            const end = source.indexOf('}', at);
            code += source.slice(at, end + 1);
            at = end + 1;
          } else {
            at += 1;
          }
        }
        code += char;
        at += 1;
      } else {
        code += char;
        at += 1;
      }
    }
    return code;
  }

  // A formula is text from a stranger, so the file should never run text,
  // build a pattern from it, or read a member by a name. This reads the
  // file's code for the usual ways that slips in. It is a check of the
  // text: it catches a slip, and proves nothing more.
  describe('keeps clear, in its code, of the usual ways text gets run or a member read by name', () => {
    const code = codeAlone(read('backend/src/utils/formula.ts'));

    it('names nothing that runs text, reaches the global object or reads a member by name', () => {
      const named = code.match(/\b(eval|Function|RegExp|Reflect|Proxy|constructor|prototype\.(?!forEach\.call\()|__proto__|globalThis|window|self|global|process|setTimeout|setInterval|setImmediate|queueMicrotask|import|require|in|with)\b|\bObject\.(?!freeze\()|\.(match|matchAll|replace|replaceAll|search|split|test|exec|apply|bind)\(/g);
      expect(named ?? []).toEqual([]);
    });

    it('has no regular expression literal: every slash is a division between two values', () => {
      const slashes = code.match(/\//g) ?? [];
      const divisions = code.match(/[\w)\]] \/ [\w(-]/g) ?? [];
      expect(slashes.length).toBe(divisions.length);
      expect(divisions.length).toBeGreaterThan(0);
    });

    it('opens a square bracket only where this list says, each read and found to be no member by name', () => {
      // Every `[...]` that follows a name, a closing bracket, `?.` or a space:
      // the indexes, and with them the array types, lists and destructurings
      // that look the same. An index is a number or a counter, never a name
      // from a formula. A new line of code that opens a bracket fails here
      // until it is read and added.
      const brackets = [...code.matchAll(/(?:[\w)\]]|\?\.|\s)\[([^[\]]*)\]/g)].map((m) => m[1]);
      expect([...new Set(brackets)].sort()).toEqual(['', '0', '1', '2', 'PARSED', 'next', 'placed']);
    });
  });

  it('answers to the same tests in both, the frontend\'s under one line importing Vitest', () => {
    expect(read('frontend/src/utils/__tests__/formula.test.ts'))
      .toBe(`import { describe, it, expect } from 'vitest';\n${read('backend/src/utils/__tests__/formula.test.ts')}`);
  });
});

describe('the time budgets of the tests both projects share', () => {
  it('come from the same file in both', () => {
    expect(read('frontend/src/__tests__/helpers/timeBudget.ts')).toBe(read('backend/src/__tests__/helpers/timeBudget.ts'));
  });
});

describe('a condition\'s name, as both projects compare it', () => {
  it('is read by the same file in the browser and on the server, which imports nothing', () => {
    expect(read('frontend/src/utils/rules/conditionNames.ts')).toBe(read('backend/src/utils/rules/conditionNames.ts'));
    expect(read('backend/src/utils/rules/conditionNames.ts')).not.toMatch(/^\s*import\b|\brequire\(|\bimport\(/m);
  });

  it('is the one the page matches a condition by, and the package reader compares a package\'s by', () => {
    expect(read('frontend/src/utils/conditions.ts')).toMatch(/^import \{ conditionKey \} from '\.\/rules\/conditionNames';$/m);
    expect(read('backend/src/validators/systemPackage/check.ts')).toMatch(/^import \{ conditionKey \} from '\.\.\/\.\.\/utils\/rules\/conditionNames';$/m);
  });
});

describe('a game system package, as both projects describe it', () => {
  it('has its type in the same file in the browser and on the server', () => {
    expect(read('frontend/src/utils/rules/packageDefinition.ts')).toBe(read('backend/src/utils/rules/packageDefinition.ts'));
  });

  it('has a type that imports nothing, so the browser holds it without the schema', () => {
    expect(read('backend/src/utils/rules/packageDefinition.ts')).not.toMatch(/^\s*import\b|\brequire\(|\bimport\(/m);
  });

  it('has its formulas read by the same file in the browser and on the server', () => {
    expect(read('frontend/src/utils/rules/packageSheet.ts')).toBe(read('backend/src/utils/rules/packageSheet.ts'));
  });

  it('has that file import the formula language, the type and the rule a current value is read by alone, by paths both projects have', () => {
    const imports = [...read('backend/src/utils/rules/packageSheet.ts').matchAll(/^import\b[^;]*?from '([^']+)';/gms)].map((match) => match[1]);
    expect([...new Set(imports)].sort()).toEqual(['../formula', './hitPoints', './packageDefinition']);
    expect(read('backend/src/utils/rules/packageSheet.ts')).not.toMatch(/\brequire\(|\bimport\(/);
  });

  it('has its initiative settled by the same file in the browser and on the server', () => {
    expect(read('frontend/src/utils/rules/packageInitiative.ts')).toBe(read('backend/src/utils/rules/packageInitiative.ts'));
  });

  it('has that file import the dice parser, the package\'s sheet and type and the initiative answer alone, by paths both projects have', () => {
    const source = read('backend/src/utils/rules/packageInitiative.ts');
    const imports = [...source.matchAll(/^import\b[^;]*?from '([^']+)';/gms)].map((match) => match[1]);
    expect([...new Set(imports)].sort()).toEqual(['../dice-parser', './initiative', './packageDefinition', './packageSheet']);
    // The rules of the built-in systems are no part of it: only the answer's type.
    expect(source).toMatch(/^import type \{ InitiativeResolution \} from '\.\/initiative';$/m);
    expect(source).not.toMatch(/\brequire\(|\bimport\(/);
  });

  it('answers to the same tests in both, the frontend\'s under one line importing Vitest', () => {
    expect(read('frontend/src/utils/__tests__/packageSheet.test.ts'))
      .toBe(`import { describe, it, expect } from 'vitest';\n${read('backend/src/utils/__tests__/packageSheet.test.ts')}`);
  });

  it('has a sheet\'s record of values no longer on the sheet read by the same file in the browser and on the server', () => {
    expect(read('frontend/src/utils/rules/packageRetired.ts')).toBe(read('backend/src/utils/rules/packageRetired.ts'));
  });

  it('has that file import the package\'s type alone, by a path both projects have', () => {
    const source = read('backend/src/utils/rules/packageRetired.ts');
    const imports = [...source.matchAll(/^import\b[^;]*?from '([^']+)';/gms)].map((match) => match[1]);
    expect([...new Set(imports)]).toEqual(['./packageDefinition']);
    expect(source).toMatch(/^import type \{[^}]*\} from '\.\/packageDefinition';$/m);
    expect(source).not.toMatch(/\brequire\(|\bimport\(/);
  });

  it('keeps that record under the id a package may not take', () => {
    expect(PACKAGE_RESERVED_IDS).toContain(PACKAGE_RETIRED_KEY);
  });

  it('fingerprints a stat block by the same file in the browser and on the server, which imports nothing', () => {
    const source = read('backend/src/utils/rules/statBlockFingerprint.ts');
    expect(read('frontend/src/utils/rules/statBlockFingerprint.ts')).toBe(source);
    expect(source).not.toMatch(/^import\b|\brequire\(|\bimport\(/m);
  });

  it('has its creatures read by the same file in the browser and on the server', () => {
    expect(read('frontend/src/utils/rules/packageCreatures.ts')).toBe(read('backend/src/utils/rules/packageCreatures.ts'));
  });

  it('has that file import the package\'s sheet, initiative and type and the initiative answer alone, by paths both projects have', () => {
    const source = read('backend/src/utils/rules/packageCreatures.ts');
    const imports = [...source.matchAll(/^import\b[^;]*?from '([^']+)';/gms)].map((match) => match[1]);
    expect([...new Set(imports)].sort()).toEqual(['./initiative', './packageDefinition', './packageInitiative', './packageSheet']);
    expect(source).toMatch(/^import type \{ InitiativeResolution \} from '\.\/initiative';$/m);
    expect(source).not.toMatch(/\brequire\(|\bimport\(/);
  });

  it('answers to the same creature tests in both, the frontend\'s under one line importing Vitest', () => {
    expect(read('frontend/src/utils/__tests__/packageCreatures.test.ts'))
      .toBe(`import { describe, it, expect } from 'vitest';\n${read('backend/src/utils/__tests__/packageCreatures.test.ts')}`);
  });

  it('holds the numbers the shared file cannot import to the ones they repeat', () => {
    expect(CREATURE_HIT_POINTS_MAX).toBe(STAT_BLOCK_LIMITS.maxHitPoints);
    expect(PACKAGE_SHEET_NUMBER_MAX).toBe(PACKAGE_NUMBER_MAX);
    expect(PACKAGE_SHEET_ISSUES_LISTED).toBe(PACKAGE_ISSUES_LISTED);
    expect(PACKAGE_FIELD_ID_PATTERN.test('a'.repeat(PACKAGE_SHEET_ID_MAX))).toBe(true);
    expect(PACKAGE_FIELD_ID_PATTERN.test('a'.repeat(PACKAGE_SHEET_ID_MAX + 1))).toBe(false);
  });

  it('has the page read the package file of a campaign archive under the name the export writes it to', () => {
    // Written in two parts there (the page's About window test reads the whole name followed by a quote as the build's package.json).
    const [stem, extension] = [ARCHIVE_PACKAGE_FILE.slice(0, -'.json'.length), ARCHIVE_PACKAGE_FILE.slice(-'.json'.length)];
    expect(extension).toBe('.json');
    expect(read('frontend/src/utils/archiveManifest.ts')).toContain(`export const ARCHIVE_PACKAGE_FILE = '${stem}' + '${extension}';`);
  });

  it('has the example package the frontend\'s tests read in the same file as the server\'s', () => {
    expect(read('frontend/src/test/fixtures/examplePackage.json'))
      .toBe(read('backend/src/validators/systemPackage/__fixtures__/examplePackage.json'));
  });

  it('has the example package a self-hoster is offered in Examples/ in the same file as the server\'s', () => {
    expect(read('Examples/game_system_package.json'))
      .toBe(read('backend/src/validators/systemPackage/__fixtures__/examplePackage.json'));
  });

  it('reads a creature\'s stat block by the same table on the page and on the server', () => {
    expect(read('frontend/src/test/fixtures/statBlockReadings.json'))
      .toBe(read('backend/src/game-systems/__tests__/fixtures/statBlockReadings.json'));
  });

  it('has, in that type, every key the format\'s schema takes and no other', () => {
    const mismatches = sheetTypeMismatches([{
      label: 'package',
      schemaModule: 'backend/src/validators/systemPackage/schema',
      schemaExport: 'SystemPackageSchema',
      typeModule: 'frontend/src/utils/rules/packageDefinition',
      typeExport: 'SystemPackage',
    }]);
    expect(mismatches.package).toEqual([]);
  });

  it('gives a creature\'s field of each type every key the sheet\'s field of that type takes, gmOnly alone left out', () => {
    const keysOf = (options: readonly { shape: Record<string, unknown> }[]) => new Map(options.map((option) => [
      (option.shape.type as { value: string }).value, Object.keys(option.shape).filter((key) => key !== 'gmOnly').sort(),
    ]));
    const sheet = keysOf(PACKAGE_PIECES.field.options);
    const creature = keysOf(PACKAGE_PIECES.creatureField.options);
    expect([...creature.keys()].sort()).toEqual(['boolean', 'computed', 'number', 'select', 'text']);
    for (const [type, keys] of creature) expect([type, keys]).toEqual([type, sheet.get(type)]);
  });
});

describe('a creature\'s stat block, as the server checks it and the page types it', () => {
  it('has, in the page\'s NpcStatBlock, every key the stat block schema names and no other', () => {
    const mismatches = sheetTypeMismatches([{
      label: 'stat block',
      schemaModule: 'backend/src/validators/statBlock',
      schemaExport: 'NpcStatBlockSchema',
      typeModule: 'frontend/src/types/index',
      typeExport: 'NpcStatBlock',
    }]);
    // The schema lets keys it does not name through (MAX_EXTRA_STAT_BLOCK_KEYS), so its input is also a
    // record; the page types only the keys the schema names.
    const passedThrough = '(the sheet): one side is a record, the other is not';
    expect(mismatches['stat block']).toContain(passedThrough);
    expect(mismatches['stat block'].filter((mismatch) => mismatch !== passedThrough)).toEqual([]);
  });
});

describe('what the administrator\'s game system routes answer, as the server writes it and the Admin Panel reads it', () => {
  const client = read('frontend/src/types/adminGameSystems.ts');
  const changes = read('backend/src/game-systems/packageChanges.ts');
  const service = read('backend/src/services/installedGameSystems.ts');

  it.each(['PackageNamed', 'PackagePartRef', 'PackagePartWidened', 'PackageChangeReport'])('%s has the same fields on both sides', (name) => {
    expect(interfaceFields(client, name)).toEqual(interfaceFields(changes, name));
  });

  it.each(['GameSystemCounts', 'InstalledComparison', 'HeavyAccount'])('%s has the same fields on both sides', (name) => {
    expect(interfaceFields(client, name)).toEqual(interfaceFields(service, name));
  });

  it.each(['SheetValueMoves', 'OverLimitSheet', 'RetiredValueCounts'])('%s has the same fields on both sides', (name) => {
    expect(interfaceFields(client, name)).toEqual(interfaceFields(read('backend/src/services/retiredSheetValues.ts'), name));
  });

  it.each(['CreatureValueMoves', 'CreatureValueCounts'])('%s, what an update does to the creatures\' values, has the same fields on both sides', (name) => {
    expect(interfaceFields(client, name)).toEqual(interfaceFields(read('backend/src/services/storedCreatureValues.ts'), name));
  });

  it.each(['RemovalCounts', 'RemovalPreview'])('%s, what a removal counts, has the same fields on both sides', (name) => {
    const removal = read('backend/src/services/gameSystemRemoval.ts');
    expect(interfaceFields(client, name)).toEqual(interfaceFields(name === 'RemovalCounts' ? removal : service, name));
  });

  it.each(['StoredShapeChange', 'StoredShapeWidening'])('has the same kinds of %s, each with the same fields', (name) => {
    const members = (source: string) => {
      const m = new RegExp(`export type ${name} =([\\s\\S]*?\\});\\n`).exec(source);
      if (!m) throw new Error(`no ${name}; update this test with the declaration`);
      return m[1].replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
    };
    expect(members(client)).toEqual(members(changes));
  });

  it('has a listed system with the same fields on both sides, its times sent as text', () => {
    const sent = interfaceFields(service, 'GameSystemRow').map((line) => line.replace(/: Date;$/, ': string;'));
    expect(interfaceFields(client, 'AdminGameSystem')).toEqual(sent);
  });

  it('names the same reasons an update is refused for on both sides', () => {
    const line = (source: string) => /export type UpdateRefusal = .*;/.exec(source)?.[0] ?? 'missing';
    expect(line(client)).toBe(line(service));
  });

  it('has a starting sheet with the same fields on both sides', () => {
    expect(interfaceFields(client, 'PackageStartingSheet')).toEqual(interfaceFields(service, 'StartingSheet'));
  });

  /** The names of an interface's fields, in order. */
  const names = (fields: string[]) => fields.map((line) => {
    const m = /^(\w+)\??:/.exec(line);
    if (!m) throw new Error(`a field line this test cannot read: ${line}`);
    return m[1];
  });
  /** The keys of an object literal's body, shorthand or not. */
  const keysOf = (literal: string) => literal.split(',').map((part) => part.trim().split(':')[0].trim()).filter(Boolean);
  const routes = read('backend/src/routes/adminGameSystems.ts');

  it('has a preview\'s summary with the fields the route answers', () => {
    const summary = /const summaryOf = [^=]*=> \(\{([\s\S]*?)\}\);/.exec(routes);
    if (!summary) throw new Error('no summaryOf in routes/adminGameSystems.ts; update this test with it');
    const answered = /summary: \{ \.\.\.summaryOf\(file\.accepted\), (\w+) \}/.exec(routes);
    if (!answered) throw new Error('the preview no longer answers summaryOf with one field beside it; update this test');
    expect(names(interfaceFields(client, 'PackageSummary'))).toEqual([...keysOf(summary[1]), answered[1]]);
  });

  it('has an update\'s answer with the fields the route answers, for an update or a restore made and for the package already installed', () => {
    const answers = [...routes.matchAll(/res\.status\(200\)\.json\(\{ message: '[^']*', system: row, ([^}]*) \}\)/g)]
      .map((m) => ['message', 'system', ...keysOf(m[1])]);
    expect(answers).toHaveLength(3);
    for (const keys of answers) expect(names(interfaceFields(client, 'PackageUpdated'))).toEqual(keys);
  });

  it('has a part\'s type and its removal written the same way', () => {
    const line = (source: string, pattern: RegExp) => pattern.exec(source)?.[0] ?? 'missing';
    expect(line(client, /export type PackagePartType = .*;/)).toBe(line(changes, /export type PackagePartType = .*;/));
    expect(line(client, /type SheetPart = .*;/)).toBe(line(changes, /type SheetPart = .*;/));
    const removed = /export interface PackagePartRemoved extends PackagePartRef \{([\s\S]*?)\n\}/;
    expect(removed.exec(client)?.[1].replace(/\/\*[\s\S]*?\*\//g, '').trim()).toBe(removed.exec(changes)?.[1].replace(/\/\*[\s\S]*?\*\//g, '').trim());
  });
});

// A game system's identifier is written where the system is described: its
// registry entry in each project, its rules, its own files, and the code that
// reads what older versions stored. Every other source file asks the registry,
// so a system is added or changed in those places alone. The same holds for
// the conversion of sheets an older version stored: the system's entry carries
// it, and nothing else on the server imports it.
describe('a game system is named only by its registry', () => {
  /** The source files that may write a system's identifier, and why. */
  const ALLOWED: { pattern: RegExp; reason: string }[] = [
    { pattern: /^(backend|frontend)\/src\/game-systems\//, reason: 'the registry: the entry of each system, and the list of systems' },
    { pattern: /^(backend|frontend)\/src\/utils\/rules\/systemRules\.ts$/, reason: 'the rules of each system, shared by both projects' },
    { pattern: /^(backend|frontend)\/src\/legacy\//, reason: 'reads the values and shapes older versions stored' },
    { pattern: /\/([fF]ifthEdition|[fF]antasyD20|[hH]orrorD100)[^/]*$/, reason: 'a file named for the one system it belongs to' },
    { pattern: /^frontend\/src\/components\/character-sheets\/(fifth-edition|fantasy-d20|horror-d100)\//, reason: 'the sheet of one system' },
    { pattern: /^frontend\/src\/types\/gameSystem\.ts$/, reason: 'the frontend\'s list of systems' },
    { pattern: /^frontend\/src\/types\/game-systems\/index\.ts$/, reason: 'the sheet type of each system, by system' },
    { pattern: /^backend\/src\/services\/creatureSeed\.ts$/, reason: 'the bundled creatures, which are 5E content' },
  ];

  const ids = SUPPORTED_GAME_SYSTEMS.join('|');
  /**
   * An identifier as a whole word, wherever it is written: in quotes, as a
   * member of the GameSystem enum or as an object's key. A longer name that
   * starts or ends with one (a limit named after its system) is not one.
   */
  const namesASystem = new RegExp(`(?<![A-Za-z0-9_])(${ids})(?![A-Za-z0-9_])`);

  /** Every source file under `dir`: no tests, no fixtures, no declarations. */
  function sourceFiles(dir: string): string[] {
    return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        return entry.name === '__tests__' || entry.name === '__fixtures__' || rel === 'frontend/src/test' ? [] : sourceFiles(rel);
      }
      return /\.tsx?$/.test(entry.name) && !/\.(test|d)\.tsx?$/.test(entry.name) ? [rel] : [];
    });
  }

  const naming = ['backend/src', 'frontend/src'].flatMap(sourceFiles).filter((rel) => namesASystem.test(read(rel))).sort();
  const allowed = (rel: string) => ALLOWED.some(({ pattern }) => pattern.test(rel));

  it('finds the files it is meant to read', () => {
    expect(naming).toContain('backend/src/game-systems/registry.ts');
    expect(naming).toContain('frontend/src/types/gameSystem.ts');
  });

  it('in no file but the allowed ones', () => {
    expect(naming.filter((rel) => !allowed(rel))).toEqual([]);
  });

  it('and each allowance is used by a file that names one', () => {
    expect(ALLOWED.filter(({ pattern }) => !naming.some((rel) => pattern.test(rel))).map(({ reason }) => reason)).toEqual([]);
  });

  it('and stored sheets are converted through its entry alone', () => {
    const converting = sourceFiles('backend/src')
      .filter((rel) => /from '[./]+\/legacy\/sheetConversion'/.test(read(rel)));
    expect(converting).toEqual(['backend/src/game-systems/registry.ts']);
  });
});

describe('the columns of a map and who is sent them', () => {
  const listed: string[] = [...MAP_FIELDS_SENT_TO_EVERYONE, ...MAP_FIELDS_FOR_THE_GM, ...MAP_FIELDS_DECIDED_PER_RECIPIENT, ...MAP_FIELDS_NEVER_SENT];
  const sent: string[] = [...MAP_FIELDS_SENT_TO_EVERYONE, ...MAP_FIELDS_FOR_THE_GM, ...MAP_FIELDS_DECIDED_PER_RECIPIENT].sort();

  it('are each in one of the four lists in utils/spirit-layer.ts, and the lists name nothing else', () => {
    expect([...new Set(listed)].sort()).toEqual(Object.values(Prisma.MapScalarFieldEnum).sort());
  });

  it('are in one list each', () => {
    expect(listed.filter((field, i) => listed.indexOf(field) !== i)).toEqual([]);
  });

  it('are the fields of the frontend\'s CampaignMap, as far as a member is sent them', () => {
    const declared = interfaceFields(read('frontend/src/types/index.ts'), 'CampaignMap').map((line) => {
      const m = /^(\w+)\??:/.exec(line);
      if (!m) throw new Error(`CampaignMap has a line this test cannot read: ${line}`);
      return m[1];
    });
    expect(declared.sort()).toEqual(sent);
  });

  it('are the properties of the Map schema in the API document, as far as a member is sent them', () => {
    const m = /\n {4}Map:\n {6}type: object\n {6}properties:\n([\s\S]*?)\n {4}\w+:\n/.exec(read('backend/docs/API_DOCUMENTATION.yaml'));
    if (!m) throw new Error('the API document no longer has the Map schema where this test looks; update this test with the file');
    expect([...m[1].matchAll(/^ {8}(\w+):/gm)].map((p) => p[1]).sort()).toEqual(sent);
  });

  /** The fields the API document gives each map in the `maps` array of an operation's reply. */
  function documentedMapItemFields(operationId: string): string[] {
    const doc = read('backend/docs/API_DOCUMENTATION.yaml');
    const at = doc.indexOf(`operationId: ${operationId}\n`);
    const m = at === -1 ? null : /\n( *)maps:\n(?:\1 .*\n)*?(\1 +)properties:\n((?:\2 {2}.*\n)+)/.exec(doc.slice(at));
    if (!m) throw new Error(`the API document no longer lists the maps of ${operationId} where this test looks; update this test with the file`);
    return [...m[3].matchAll(new RegExp(`^${m[2]} {2}(\\w+):`, 'gm'))].map((p) => p[1]).sort();
  }

  it.each(['listMaps', 'getCampaignById'])('are the fields the API document gives each map %s sends, with the spirit layer', (operationId) => {
    expect(documentedMapItemFields(operationId)).toEqual([...MAP_FIELDS_SENT_TO_EVERYONE, ...MAP_FIELDS_FOR_THE_GM, 'spiritLayerUrl'].sort());
  });

  // The grid type and the unit are each one list (utils/rules/mapGrid.ts).
  // The API document writes it out for the map, both request bodies and both
  // lists of maps, and the refusal names every value.
  it.each([
    ['gridType', GRID_TYPES, 'GridType', GridTypeSchema],
    ['distanceUnit', DISTANCE_UNITS, 'DistanceUnit', DistanceUnitSchema],
  ] as const)('take the same values of %s in the code, the API document, the page and the refusal', (field, values, type, schema) => {
    const enums = [...read('backend/docs/API_DOCUMENTATION.yaml').matchAll(new RegExp(`\\b${field}:(?: \\{ type: string,|\\n +type: string\\n +)\\s*enum: \\[([^\\]]*)\\]`, 'g'))];
    expect(enums.map((m) => m[1].split(', '))).toEqual(Array.from({ length: 5 }, () => [...values]));

    const page = [...read('frontend/src/types/index.ts').matchAll(new RegExp(`^  ${field}\\??: (.+);$`, 'gm'))].map((m) => m[1]);
    expect(page).toEqual([type, type, type]);

    const refusal = schema.safeParse('').error?.issues[0].message ?? '';
    expect(refusal.replace(/^.* must be /, '').split(/, | or /)).toEqual([...values]);
  });

  // The limits of the decimal scale and of a picture's cell size are
  // validators/mapLimits.ts's. The API document writes them for the map and
  // both request bodies.
  it.each([
    ['distancePerCell', MAP_LIMITS.minDistancePerCell, MAP_LIMITS.maxDistancePerCell],
    ['imageCellSize', MAP_LIMITS.minImageCellSize, MAP_LIMITS.maxImageCellSize],
  ] as const)('hold %s to the same limits in the code and the API document', (field, minimum, maximum) => {
    const documented = [...read('backend/docs/API_DOCUMENTATION.yaml').matchAll(new RegExp(`\\n( +)${field}:\\n((?:\\1 +.*\\n)+)`, 'g'))].map(([, , schema]) => ({
      minimum: Number(/^ +minimum: (.+)$/m.exec(schema)?.[1]),
      maximum: Number(/^ +maximum: (.+)$/m.exec(schema)?.[1]),
    }));
    expect(documented).toEqual([{ minimum, maximum }, { minimum, maximum }, { minimum, maximum }]);
  });
});


// The saved roll routes send every column of DiceMacro as stored. The
// frontend's DiceMacro is what the dice panel and the Saved window read of
// one, and the API document's DiceMacro schema describes it; a column missing
// from either is one the page never uses or the document never mentions.
describe('a saved roll as the routes send it', () => {
  const columns: string[] = Object.values(Prisma.DiceMacroScalarFieldEnum).sort();
  const model = /\nmodel DiceMacro \{([\s\S]*?)\n\}/.exec(read('backend/prisma/schema.prisma'))?.[1] ?? '';
  const nullable = [...model.matchAll(/^\s+(\w+)\s+\w+\?/gm)].map((m) => m[1]).sort();

  it('is read by the frontend\'s DiceMacro, every column of it, the nullable ones as null', () => {
    const declared = interfaceFields(read('frontend/src/types/index.ts'), 'DiceMacro').map((line) => {
      const m = /^(\w+):\s*(.+);$/.exec(line);
      if (!m) throw new Error(`DiceMacro has a line this test cannot read: ${line}`);
      return { field: m[1], orNull: /\|\s*null$/.test(m[2]) };
    });
    expect(nullable).toEqual(['characterName', 'purpose']);
    expect(declared.map((d) => d.field).sort()).toEqual(columns);
    expect(declared.filter((d) => d.orNull).map((d) => d.field).sort()).toEqual(nullable);
  });

  it('is the DiceMacro schema in the API document, the same properties nullable', () => {
    const m = /\n {4}DiceMacro:\n {6}type: object\n[\s\S]*?\n {6}properties:\n([\s\S]*?)\n {4}\w+:\n/.exec(read('backend/docs/API_DOCUMENTATION.yaml'));
    if (!m) throw new Error('the API document no longer has the DiceMacro schema where this test looks; update this test with the file');
    const properties = m[1].split(/\n(?= {8}\w+:)/);
    expect(properties.map((p) => /^ {8}(\w+):/.exec(p)?.[1]).sort()).toEqual(columns);
    expect(properties.filter((p) => /\n {10}nullable: true/.test(p)).map((p) => /^ {8}(\w+):/.exec(p)?.[1]).sort()).toEqual(nullable);
  });
});


// A campaign member's account fields: the routes select them once, and the
// frontend's member type declares what it may read. The frontend once read an
// email the server never sent.
describe('the account fields a campaign membership and a chat message carry', () => {
  it.each([
    ['MEMBER_USER_SELECT', 'MemberUser', 'services/campaignLists.ts'],
    ['MESSAGE_USER_SELECT', 'MessageUser', 'routes/campaigns.ts'],
  ])('%s in the backend and %s in the frontend name the same fields', (constant, type, file) => {
    const select = new RegExp(`export const ${constant} = \\{([^}]*)\\}`).exec(read(`backend/src/${file}`))?.[1] ?? '';
    const selected = [...select.matchAll(/(\w+):\s*true/g)].map((m) => m[1]).sort();
    const pick = new RegExp(`export type ${type} = Pick<User, ([^>]*)>`).exec(read('frontend/src/types/index.ts'))?.[1] ?? '';
    const declared = [...pick.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
    expect(selected.length).toBeGreaterThan(0);
    expect(declared).toEqual(selected);
  });
});


/** A location block of an nginx file: its modifier (`=`, `^~`, `~`, `~*` or none), its path or pattern, and its body. */
interface NginxLocation { modifier: string; match: string; body: string }

function nginxLocations(conf: string): NginxLocation[] {
  const text = conf.replace(/#.*$/gm, '');
  const found: NginxLocation[] = [];
  const start = /\blocation\s+(=|\^~|~\*|~)?\s*(\S+)\s*\{/g;
  for (let m = start.exec(text); m; m = start.exec(text)) {
    let depth = 1;
    let i = start.lastIndex;
    for (; i < text.length && depth > 0; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}') depth--;
    }
    found.push({ modifier: m[1] ?? '', match: m[2], body: text.slice(start.lastIndex, i - 1) });
    start.lastIndex = i;
  }
  return found;
}

/**
 * The location nginx serves `uri` from: an exact match; else the longest
 * prefix if it is marked `^~`; else the first regular expression that
 * matches, in the order written; else the longest prefix.
 */
function nginxLocationFor(conf: string, uri: string): NginxLocation {
  const locations = nginxLocations(conf);
  const exact = locations.find((l) => l.modifier === '=' && l.match === uri);
  if (exact) return exact;
  const prefixes = locations
    .filter((l) => (l.modifier === '' || l.modifier === '^~') && uri.startsWith(l.match))
    .sort((a, b) => b.match.length - a.match.length);
  if (prefixes[0]?.modifier === '^~') return prefixes[0];
  const pattern = locations.find((l) => (l.modifier === '~' || l.modifier === '~*') && new RegExp(l.match, l.modifier === '~*' ? 'i' : '').test(uri));
  if (pattern) return pattern;
  if (!prefixes[0]) throw new Error(`no location in the file serves ${uri}`);
  return prefixes[0];
}

/** A location's proxy_read_timeout in milliseconds; it must set one, so nothing is assumed from elsewhere. */
function proxyReadTimeoutMs(location: NginxLocation): number {
  const m = /\bproxy_read_timeout\s+(\d+)(ms|s|m|h)?\s*;/.exec(location.body);
  if (!m) throw new Error(`location ${location.match} sets no proxy_read_timeout; set one, or teach this test where it comes from`);
  const unit = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[m[2] ?? 's'] ?? 1000;
  return Number(m[1]) * unit;
}

describe('the Universal VTT import\'s longest wait', () => {
  const IMPORT = '/api/campaigns/c1/maps/import-uvtt';

  it('ends at least five seconds before nginx stops waiting for the answer', () => {
    const location = nginxLocationFor(read('nginx/locations.conf'), IMPORT);
    expect(UVTT_IMPORT_MAX_WAIT_MS + UVTT_IMPORT_TIME_LIMIT_MS + 5000).toBeLessThanOrEqual(proxyReadTimeoutMs(location));
  });

  it('is read from the location nginx would choose', () => {
    const conf = [
      'location /api/ { proxy_read_timeout 60s; }',
      'location /api/campaigns/import { proxy_read_timeout 300s; }',
      'location = /health { proxy_read_timeout 10s; }',
      '# location /api/campaigns/ { proxy_read_timeout 1s; }',
    ].join('\n');
    expect(proxyReadTimeoutMs(nginxLocationFor(conf, IMPORT))).toBe(60_000);
    expect(proxyReadTimeoutMs(nginxLocationFor(conf, '/api/campaigns/import'))).toBe(300_000);
    expect(proxyReadTimeoutMs(nginxLocationFor(conf, '/health'))).toBe(10_000);
    const withPattern = `${conf}\nlocation ~ /maps/import-uvtt$ { proxy_read_timeout 2m; }`;
    expect(proxyReadTimeoutMs(nginxLocationFor(withPattern, IMPORT))).toBe(120_000);
    const withPrefixFirst = `${withPattern}\nlocation ^~ /api/campaigns/ { proxy_read_timeout 45s; }`;
    expect(proxyReadTimeoutMs(nginxLocationFor(withPrefixFirst, IMPORT))).toBe(45_000);
  });
});

describe('a change that waits for what someone else has', () => {
  // Beside the change, a request does a few short reads.
  const READS_MS = 2_000;

  it('says that it was not made before the page stops waiting', () => {
    const page = /axios\.create\(\{[^}]*\btimeout: (\d+),/.exec(read('frontend/src/services/api.ts'));
    if (!page) throw new Error('the page\'s client sets no timeout; teach this test where it is');
    expect(longestChange() + READS_MS).toBeLessThanOrEqual(Number(page[1]));
    // A backup code is spent, and then the sign-in stamped, each once it has the account.
    expect(longestChange(beforeALiveChange()) + longestChange(LIVE_CHANGE) + READS_MS).toBeLessThanOrEqual(Number(page[1]));
    // What follows a saved change keeps the answer for a part of the time those reads are given.
    expect(ANSWER_BY_MS).toBeLessThan(READS_MS);
  });

  it('says so of a change of a map before the page stops waiting, for a request and for an event', () => {
    const { waitMs, connectMs } = MAP_TURN_LIMITS;
    const [page, table] = [/axios\.create\(\{[^}]*\btimeout: (\d+),/.exec(read('frontend/src/services/api.ts')), /DRAWING_ANSWER_TIMEOUT_MS = (\d[\d_]*);/.exec(read('frontend/src/services/socket.ts'))];
    if (!page || !table) throw new Error('the page\'s limits are elsewhere; teach this test where they are');
    // One that asks as its time runs out is still made, by the longest work a write of a map is given.
    expect(waitMs + connectMs + GUARDED_TRANSACTION_MS + READS_MS).toBeLessThanOrEqual(Number(page[1]));
    // It is answered a second after it is saved at the latest, told to the table or not.
    expect(waitMs + connectMs + 1_000).toBeLessThanOrEqual(Number(table[1].replaceAll('_', '')));
  });

  it('asks for it for less than its turn at asking, and than its sender is taken to be signed in for', () => {
    expect(ASKING.askMs).toBeLessThan(ASKING.turnMs);
    expect(ASKING.askMs).toBeLessThan(SIGN_IN_ASKED.againAfterMs);
  });

  it.each<[string, number]>([
    ['an event of the live table', LIVE_CHANGE.maxWait],
    ['a change of a map', MAP_TURN_LIMITS.connectMs],
    ['a save of a file', FILE_SAVE_LIMITS.maxWait],
    ['any other request', WAITING_TRANSACTION.maxWait],
    ['the deletion of a campaign', CAMPAIGN_DELETION.maxWait],
    ['the deletion of an account', ACCOUNT_DELETION.maxWait],
    ['the removal of its files', FILE_REMOVAL.maxWait],
    ['a query', CONNECT_TIMEOUT_MS],
  ])('asks for it so briefly that everyone who may wait has had a connection to ask on before %s gives up on one', (_what, waitMs) => {
    const { ofOwner, inAll } = connectionShares(new Pool().options.max);
    // Those that ask again meanwhile have one connection between them.
    expect(Math.ceil(WAITING_AT_ONCE.all / (inAll - 1)) * ASKING.askMs).toBeLessThan(waitMs);
    // One person's own, on the share one person has.
    expect(Math.ceil(WAITING_AT_ONCE.each / (ofOwner - 1)) * ASKING.askMs).toBeLessThan(waitMs);
  });

  // The page leaves these to the proxy (longRequests.test.ts).
  it('says that a campaign was not deleted at least five seconds before nginx stops waiting', () => {
    // One that has its rows by then goes on, however long that takes.
    expect(CAMPAIGN_DELETION.timeout + CAMPAIGN_DELETION.maxWait + READS_MS + 5_000).toBeLessThanOrEqual(proxyReadTimeoutMs(nginxLocationFor(read('nginx/locations.conf'), '/api/campaigns/c1')));
  });

  it.each(['/api/auth/account', '/api/users/u1'])('%s says that the account was not deleted at least five seconds before nginx stops waiting', (route) => {
    expect(longestChange(ACCOUNT_DELETION) + READS_MS + 5_000).toBeLessThanOrEqual(proxyReadTimeoutMs(nginxLocationFor(read('nginx/locations.conf'), route)));
  });

  // What uses the files is looked at first, for as long as the account or the campaign has files.
  it.each([
    ['accountDeletion', 'deleteAccount', 'ACCOUNT_DELETION'],
    ['campaignDeletion', 'deleteCampaignAndFiles', 'CAMPAIGN_DELETION'],
  ])('%s has one limit for looking at what uses the files and for deleting them', (file, name, limits) => {
    const source = read(`backend/src/services/${file}.ts`);
    const body = source.slice(source.indexOf(`export async function ${name}(`)).split('\n}\n')[0];
    const begins = body.indexOf(`const until = Date.now() + ${limits}.timeout;`);
    expect(begins).toBeGreaterThan(0);
    expect(body.indexOf('await ')).toBeGreaterThan(begins);
    expect(body).toMatch(new RegExp(`\\{ \\.\\.\\.${limits}, until\\b`));
  });

  it('goes on removing an account\'s files for longer than the deletion of a campaign may have them', () => {
    expect(FILE_REMOVAL.timeout).toBeGreaterThan(CAMPAIGN_DELETION.workMs + longestChange());
  });
});

describe('a save over a document or a drawn picture that has to wait', () => {
  it.each(['/api/assets/documents/d1/content', '/api/assets/a1/picture'])('%s is answered at least five seconds before nginx stops waiting', (route) => {
    expect(longestSave() + 5_000).toBeLessThanOrEqual(proxyReadTimeoutMs(nginxLocationFor(read('nginx/locations.conf'), route)));
  });
});

describe('what waits for a map', () => {
  /** What a change takes at most once its turn has come: its sender asked for again, its transaction and that undone. */
  const MADE_MS = GUARDED_TRANSACTION_MS + 2 * MAP_TURN_LIMITS.saveMs;
  const page = Number(/\btimeout: (\d+),\n\s*\/\/ What a page shows/.exec(read('frontend/src/services/api.ts'))?.[1]);

  it.each([
    ['a change, for its turn', MAP_TURN_LIMITS.waitMs],
    ['a read, for its place', LONG_WORK_LIMITS.waitMs],
    ['a request, for everything together', REQUEST_WAITS.inAllMs],
  ])('is told that nothing was done while it is still waited for: %s', (_what, waitMs) => {
    expect(page).toBe(30_000);
    expect(waitMs + 5_000).toBeLessThanOrEqual(page);
    for (const route of ['/api/campaigns/c1/maps/m1', '/api/campaigns/c1/maps/m1/tokens/t1']) {
      expect(waitMs + MADE_MS + 5_000).toBeLessThanOrEqual(proxyReadTimeoutMs(nginxLocationFor(read('nginx/locations.conf'), route)));
    }
  });
});

describe('a game system package taken out of a campaign archive', () => {
  const ROUTE = '/api/campaigns/import/game-system';

  it('goes through the location nginx gives a campaign archive, with its body limit and time', () => {
    const conf = read('nginx/locations.conf');
    const location = nginxLocationFor(conf, ROUTE);
    expect(location).toEqual(nginxLocationFor(conf, '/api/campaigns/import'));
    expect(location.body).toMatch(/\bclient_max_body_size\s+512M;/);
  });
});

describe('which parts of a package everyone reads, read from its definition and from a stored one the reader refuses', () => {
  // game-systems/gmOnlyMarks.ts reads the same fact twice: from the definition as read, and from the stored JSON alone.
  const stored = JSON.parse(read('backend/src/validators/systemPackage/__fixtures__/storedPackage-1.8.0.json')) as unknown;
  const asImported = JSON.parse(read('backend/src/validators/systemPackage/__fixtures__/storedPackage-as-imported.json')) as unknown;
  const withGmOnly = exampleCopy();
  withGmOnlyParts(withGmOnly);
  it.each([
    ['the package as 1.8.0 stored it', stored],
    ['the package as an import stores it', asImported],
    ['the example package', JSON.parse(JSON.stringify(exampleCopy())) as unknown],
    ['the example with parts for the GM of every kind', JSON.parse(JSON.stringify(withGmOnly)) as unknown],
  ])('%s: the parts the stored JSON proves open are those the reader finds open', (_name, raw) => {
    const readBack = readStoredPackage(raw);
    if (!readBack.ok) throw new Error('refused');
    expect([...provenOpenPartIds(raw)].sort()).toEqual([...openPartIds(readBack.definition)].sort());
    expect([...provenOpenPartIds(raw)].length).toBeGreaterThan(0);
  });
});

describe('an update, a restore or a removal of a game system package', () => {
  const UPDATE = '/api/admin/game-systems/brine-and-bellows';

  it('ends, on its slowest path, at least two seconds before nginx stops waiting for the answer', () => {
    const proxy = proxyReadTimeoutMs(nginxLocationFor(read('nginx/locations.conf'), UPDATE));
    // An update or a preview of a file: the file read and checked, the wait for a connection, the walk to its deadline
    // (services/walkPace.ts, checked after each row) and a statement still waiting on a lock then. A restore and a
    // removal read no file, and every preview reads in a transaction of the same time.
    // One that ran out of time then asks that the sender still is an administrator and counts who holds the most on the
    // package, both in one transaction, before it answers.
    const slowest = PACKAGE_FILE_READ_MS + REPLACING_TRANSACTION.maxWait + REPLACING_TRANSACTION.timeout + REPLACING_LOCK.waitMs
      + HEAVIEST_ACCOUNTS_TRANSACTION.maxWait + HEAVIEST_ACCOUNTS_TRANSACTION.timeout;
    expect(slowest + 2_000).toBeLessThanOrEqual(proxy);
    // The removal is sent to the update's address, and its counts are read in a transaction of the same time.
    for (const also of [`${UPDATE}/restore`, `${UPDATE}/removal`]) expect(proxyReadTimeoutMs(nginxLocationFor(read('nginx/locations.conf'), also))).toBe(proxy);
  });

  it('names the proxy\'s time as the bundled nginx gives it', () => {
    expect(BUNDLED_PROXY_ANSWER_MS).toBe(proxyReadTimeoutMs(nginxLocationFor(read('nginx/locations.conf'), UPDATE)));
  });

  it('gives a stat block write that holds to its package room for three waits for a row or a map in a row, and answers it inside the proxy\'s time', () => {
    // The package's row, then a creature's or a template's row, or up to two maps; each wait at most PACKAGE_ROW.waitMs.
    expect(GUARDED_TRANSACTION_MS).toBeGreaterThanOrEqual(3 * PACKAGE_ROW.waitMs + 2_000);
    expect(GUARDED_TRANSACTION_MS + 2_000).toBeLessThanOrEqual(BUNDLED_PROXY_ANSWER_MS);
  });
});

/** The names of a body schema's fields that say they hold a password, by the schema's exported name. */
function passwordFieldsOfSchemas(): Map<string, string[]> {
  const fields = new Map<string, string[]>();
  for (const file of fs.readdirSync(path.join(root, 'backend/src/validators'))) {
    if (!file.endsWith('.ts')) continue;
    const exported = jest.requireActual<Record<string, unknown>>(path.join(root, 'backend/src/validators', file));
    for (const [name, value] of Object.entries(exported)) {
      const shape = typeof value === 'object' && value !== null && 'shape' in value ? value.shape : undefined;
      if (typeof shape !== 'object' || shape === null) continue;
      const passwords = Object.keys(shape).filter((key) => /password/i.test(key));
      if (passwords.length > 0) fields.set(name, passwords);
    }
  }
  return fields;
}

/**
 * Every route that reads a password from its body, as `METHOD /api/path`,
 * with the fields it reads: read from each router file's own text, a route
 * at a time, and placed where app.ts mounts its router.
 */
function passwordFieldsRoutesRead(): Record<string, string[]> {
  const app = read('backend/src/app.ts');
  const fileOf = new Map([...app.matchAll(/^import (\w+) from '\.\/routes\/(\w+)';$/gm)].map((m) => [m[1], m[2]]));
  const mounts = new Map<string, string>();
  for (const m of app.matchAll(/app\.use\('([^']+)', (\w+)\)/g)) {
    const file = fileOf.get(m[2]);
    if (file) mounts.set(file, m[1]);
  }
  const schemas = passwordFieldsOfSchemas();
  const found: Record<string, string[]> = {};
  for (const file of fs.readdirSync(path.join(root, 'backend/src/routes'))) {
    if (!file.endsWith('.ts')) continue;
    const source = read(`backend/src/routes/${file}`);
    const routes = [...source.matchAll(/router\.(get|post|put|patch|delete)\(\s*'([^']*)'/g)];
    routes.forEach((route, i) => {
      const handler = source.slice(route.index, routes[i + 1]?.index ?? source.length);
      const fields = new Set<string>();
      for (const m of handler.matchAll(/parseBody\(\s*(\w+)|(\w+)\.(?:safeParse|parse)\(/g)) {
        for (const field of schemas.get(m[1] ?? m[2]) ?? []) fields.add(field);
      }
      for (const m of handler.matchAll(/req\.body\.(\w+)/g)) if (/password/i.test(m[1])) fields.add(m[1]);
      for (const m of handler.matchAll(/const \{([^}]*)\} = req\.body/g)) {
        for (const name of m[1].split(',').map((part) => part.trim().split(/[:\s=]/)[0])) {
          if (/password/i.test(name)) fields.add(name);
        }
      }
      if (fields.size === 0) return;
      const mount = mounts.get(file.replace(/\.ts$/, '')) ?? `<${file} is not mounted in app.ts>`;
      found[`${route[1].toUpperCase()} ${mount}${route[2] === '/' ? '' : route[2]}`] = [...fields].sort();
    });
  }
  return found;
}

describe('the password fields the U+0000 refusal leaves alone', () => {
  it('are every password field a route reads from its body', () => {
    const listed = Object.fromEntries(Object.entries(PASSWORD_FIELDS).map(([route, fields]) => [route, [...fields].sort()]));
    expect(listed).toEqual(passwordFieldsRoutesRead());
  });
});


// Dependabot moves the pins it can see; a file it does not read would stay
// behind, with one action at two commits.
describe('an action pinned in more than one workflow file', () => {
  const folder = (rel: string): string[] =>
    fs.readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((entry) => {
      const at = `${rel}/${entry.name}`;
      if (entry.isDirectory()) return folder(at);
      return /\.ya?ml$/.test(entry.name) ? [at] : [];
    });
  const files = [...folder('.github/workflows'), ...folder('.github/actions')];

  it('is at one commit and one version everywhere', () => {
    const pins = new Map<string, Set<string>>();
    for (const rel of files) {
      for (const m of read(rel).matchAll(/uses:\s*([\w.-]+\/[\w./-]+)@(\S+)(?:\s+#\s*(\S+))?/g)) {
        const at = pins.get(m[1]) ?? new Set<string>();
        at.add(`${m[2]} ${m[3] ?? 'no version comment'}`);
        pins.set(m[1], at);
      }
    }
    expect(pins.size).toBeGreaterThan(0);
    const disagree = [...pins].filter(([, at]) => at.size > 1).map(([action, at]) => `${action}: ${[...at].join(' | ')}`);
    expect(disagree).toEqual([]);
  });

  it('is a full commit, with its version beside it', () => {
    const loose = files.flatMap((rel) =>
      [...read(rel).matchAll(/uses:\s*(\S+)(.*)$/gm)]
        .filter((m) => !m[1].startsWith('./'))
        .filter((m) => !/@[0-9a-f]{40}$/.test(m[1]) || !/^\s+#\s*v\d+\.\d+\.\d+$/.test(m[2]))
        .map((m) => `${rel}: ${m[1]}${m[2]}`),
    );
    expect(loose).toEqual([]);
  });

  it('is in a folder Dependabot is told to read', () => {
    const listed = [...read('.github/dependabot.yml').matchAll(/^\s*-\s*"?(\/\.github\/actions\/[\w-]+)"?\s*$/gm)].map((m) => m[1]);
    const needed = files.filter((rel) => rel.startsWith('.github/actions/')).map((rel) => `/${path.dirname(rel)}`);
    expect(listed.sort()).toEqual([...new Set(needed)].sort());
  });
});

// The two projects cannot import each other, and an administrator reads one
// or the other after a restore.
describe('what a finished restore says of the session', () => {
  const SENTENCE = 'Your session has ended.';

  it('is one sentence in the API reply and on the Admin Panel', () => {
    const said = ['backend/src/routes/admin.ts', 'frontend/src/pages/AdminPage.tsx'].filter((rel) => read(rel).includes(SENTENCE));
    expect(said).toEqual(['backend/src/routes/admin.ts', 'frontend/src/pages/AdminPage.tsx']);
  });
});

describe('where a map\'s picture is drawn', () => {
  interface Area { x: number; y: number; w: number; h: number }
  interface Lying { width: number; height: number; gridType: GridType; placement: unknown }
  interface PageModule {
    placementOf(map: Record<string, unknown>): unknown;
    drawnMapOf(map: Record<string, unknown>): Record<string, unknown>;
    movedASquare(before: Lying, after: Lying, picture: { width: number; height: number } | null): boolean;
    pictureArea(map: { width: number; height: number; gridSize: number; gridType: GridType }, placement: unknown, picture: { width: number; height: number }): Area;
  }

  /** The page's module, compiled and run with the server's copies of the limits and of the kinds of grid, which are identical. */
  function pageModule(): PageModule {
    const rel = 'frontend/src/components/campaign/map/picturePlacement.ts';
    const { outputText } = ts.transpileModule(read(rel), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
    const page: Partial<PageModule> = {};
    const given: Record<string, unknown> = { '@/constants/mapLimits': { MAP_LIMITS }, '@/utils/rules/mapGrid': mapGrid };
    const load = (name: string) => {
      if (!(name in given)) throw new Error(`${rel} now imports ${name}; give it to the module here`);
      return given[name];
    };
    vm.runInNewContext(outputText, { exports: page, require: load });
    const { placementOf, pictureArea, drawnMapOf, movedASquare: moved } = page;
    if (!placementOf || !pictureArea || !drawnMapOf || !moved) throw new Error(`${rel} no longer has placementOf, pictureArea, drawnMapOf and movedASquare; update this test with the file`);
    return { placementOf, pictureArea, drawnMapOf, movedASquare: moved };
  }
  const page = pageModule();

  // The Universal VTT import makes a map of squares, as many as its picture
  // needs, and the map forms work the same number out in the page.
  it('takes the same number of squares for the page and the server', () => {
    const rel = 'frontend/src/utils/mapSize.ts';
    const { outputText } = ts.transpileModule(read(rel), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
    const forms: { squaresToHold?: (pixels: number, cell: number, offset: number, repeat: number) => number } = {};
    const given: Record<string, unknown> = { '@/constants/mapLimits': { MAP_LIMITS }, '@/utils/distance': { toHundredths } };
    vm.runInNewContext(outputText, {
      exports: forms,
      require: (name: string) => {
        if (!(name in given)) throw new Error(`${rel} now imports ${name}; give it to the module here`);
        return given[name];
      },
    });
    if (!forms.squaresToHold) throw new Error(`${rel} no longer has squaresToHold; update this test with the file`);
    for (const pixels of [1, 5, 582, 844, 845, 846, 1408, 1464, 2700, 3874, 16384]) {
      for (const cell of [4, 10.2, 33.33, 70, 70.4, 112, 2000]) {
        for (const offset of [0, 0.01, 1, 3.99]) {
          expect({ pixels, cell, offset, squares: squaresToHold(pixels, cell, offset) }).toEqual({ pixels, cell, offset, squares: forms.squaresToHold(pixels, cell, offset, mapGrid.GRID_REPEAT.square.x) });
        }
      }
    }
  });

  const placements: PicturePlacement[] = [
    STRETCHED_PICTURE,
    ...[4, 33.33, 63.7, 70, 70.4, 112, 299.99, 2000].flatMap((imageCellSize) =>
      [0, 0.01, 1, imageCellSize / 3, imageCellSize - 0.01].map((offset) => ({
        imageCellSize,
        imageOffsetX: Math.round(offset * 100) / 100,
        imageOffsetY: Math.round((imageCellSize - offset) * 100) / 100 % imageCellSize,
      }))),
  ];
  /** Further into the picture than a cell, on one side. */
  const pastACell: PicturePlacement[] = [4, 70, 70.4, 2000].flatMap((imageCellSize) => [1.5, 1.73].flatMap((cells) => {
    const offset = Math.round(imageCellSize * cells * 100) / 100;
    return [{ imageCellSize, imageOffsetX: offset, imageOffsetY: 1 }, { imageCellSize, imageOffsetX: 1, imageOffsetY: offset }];
  }));

  const onEachGrid = GRID_TYPES.flatMap((gridType) => [...placements, ...pastACell].filter((placement) => picturePlacementProblem(placement, gridType) === null).map((placement) => ({ gridType, ...placement })));

  it('is compared on every kind of grid', () => {
    expect([...new Set(onEachGrid.filter(({ imageCellSize }) => imageCellSize !== null).map(({ gridType }) => gridType))]).toEqual([...GRID_TYPES]);
  });

  // Hexes repeat every √3 cells from line to line, and every cell along one.
  it.each(HEX_GRID_TYPES)('may start further than a cell into it on the longer side of a %s map alone', (gridType) => {
    const [long, short] = GRID_REPEAT[gridType].x > 1 ? ['imageOffsetX', 'imageOffsetY'] as const : ['imageOffsetY', 'imageOffsetX'] as const;
    const taken = pastACell.filter((placement) => picturePlacementProblem(placement, gridType) === null);
    expect(taken).toHaveLength(pastACell.length / 2);
    for (const placement of pastACell) {
      expect({ placement, taken: taken.includes(placement) }).toEqual({ placement, taken: placement[long] > placement[short] });
    }
  });

  // A page tells the server which map it saw, placement and all. One it could
  // not say would have every report of explored ground refused.
  it('is said in a report as far in as any map has it, and no further', () => {
    const cell = MAP_LIMITS.maxImageCellSize;
    const longest = Math.max(...GRID_TYPES.flatMap((gridType) => (['imageOffsetX', 'imageOffsetY'] as const).map((side) => {
      const taken = (hundredths: number) => picturePlacementProblem({ ...STRETCHED_PICTURE, imageCellSize: cell, [side]: hundredths / 100 }, gridType) === null;
      let hundredths = 0;
      for (let step = 2 ** 20; step >= 1; step /= 2) if (taken(hundredths + step)) hundredths += step;
      return hundredths / 100;
    })));
    expect(longest).toBe(3464.1);
    const says = (imageOffsetX: number) => DrawnMapSchema.safeParse({ width: 1, height: 1, ...STRETCHED_PICTURE, imageCellSize: cell, imageOffsetX }).success;
    expect([says(longest), says(longest + 0.01)]).toEqual([true, false]);
  });

  it.each(onEachGrid)('is the same place for the page and the server: %o', (placement) => {
    for (const [width, height, gridSize] of [[22, 12, 70], [36, 25, 112], [1, 500, 10], [500, 3, 500]]) {
      for (const picture of [{ width: 1464, height: 845 }, { width: 16384, height: 1 }, { width: 3874, height: 2700 }]) {
        const map = { width, height, gridSize, ...placement };
        const area = page.pictureArea(map, page.placementOf(map), picture);
        expect(area.x).toBe(pictureStart(map, 'x'));
        expect(area.y).toBe(pictureStart(map, 'y'));
        // The server's move from a map whose pixels are the picture's own.
        const own = { ...picture, gridSize: 1, gridType: placement.gridType, ...STRETCHED_PICTURE };
        const { x, y } = pictureMove(own, map, picture);
        const far = [x.plus + x.by * picture.width, y.plus + y.by * picture.height];
        expect(Math.abs(area.x + area.w - far[0])).toBeLessThan(1e-6);
        expect(Math.abs(area.y + area.h - far[1])).toBeLessThan(1e-6);
      }
    }
  });

  // A name only one of them knows would have every report taken, or dropped.
  it('is told of in a report of explored ground by the names the server compares', () => {
    const row = { width: 22, height: 12, gridSize: 70, gridType: 'hex-rows', ...STRETCHED_PICTURE, imageCellSize: 70.4 };
    expect(page.drawnMapOf(row)).toEqual({ width: 22, height: 12, imageCellSize: 70.4, imageOffsetX: 0, imageOffsetY: 0 });
    expect(Object.keys(page.drawnMapOf(row)).sort()).toEqual(Object.keys(DrawnMapSchema.shape).sort());
  });

  // The server starts the fog again on this answer, and Edit Map says so
  // before it saves.
  it('has moved by a square or more for the page wherever it has for the server', () => {
    const answers = { yes: 0, no: 0 };
    type Placed = PicturePlacement & { gridType?: GridType };
    const agree = (sides: [number, number], from: Placed, to: Placed, picture: { width: number; height: number } | null) => {
      const [width, height] = sides;
      const server = movedASquare({ width, height, gridSize: 70, gridType: 'square', ...from }, { width, height, gridSize: 35, gridType: 'square', ...to }, picture);
      const lying = ({ gridType = 'square', ...placement }: Placed) => ({ width, height, gridType, placement: page.placementOf({ ...placement, gridType }) });
      expect({ sides, from, to, picture, moved: page.movedASquare(lying(from), lying(to), picture) }).toEqual({ sides, from, to, picture, moved: server });
      answers[server ? 'yes' : 'no'] += 1;
    };
    for (const sides of [[22, 12], [36, 25], [1, 500]] as [number, number][]) {
      for (const picture of [{ width: 1464, height: 845 }, { width: 3874, height: 2700 }, { width: 5, height: 5 }, null]) {
        for (const from of placements) for (const to of placements) agree(sides, from, to, picture);
      }
    }
    // From each kind of grid to each.
    const few = onEachGrid.filter(({ imageCellSize }) => imageCellSize === null || imageCellSize === 70 || imageCellSize === 70.4);
    for (const picture of [{ width: 1464, height: 845 }, null]) {
      for (const from of few) for (const to of few) agree([22, 12], from, to, picture);
    }
    expect(Math.min(answers.yes, answers.no)).toBeGreaterThan(1000);
    // One square exactly, as it comes out: a hair less, and even.
    const of = (imageCellSize: number): PicturePlacement => ({ imageCellSize, imageOffsetX: 0, imageOffsetY: 0 });
    const before = answers.yes;
    agree([33, 2], of(18), of(17.46), { width: 582, height: 20 });
    agree([2, 1], of(1400), of(700), { width: 1400, height: 700 });
    expect(answers.yes - before).toBe(2);
  });

  it('is at the picture\'s own shape for each placement the server takes, and stretched for each it refuses', () => {
    const { minImageCellSize: least, maxImageCellSize: most } = MAP_LIMITS;
    for (const imageCellSize of [null, 0, -70, least - 0.01, least, 70.4, most, most + 0.01, Infinity, '70']) {
      for (const [imageOffsetX, imageOffsetY] of [[0, 0], [26, 0], [0, 3.99], [-0.01, 0], [0, 70.4], [70.39, 70.39], [0, 121.93], [121.93, 70.39], [121.94, 0], [0, 122], [NaN, 0], ['1', 0]]) {
        for (const gridType of GRID_TYPES) {
          const sent = { imageCellSize, imageOffsetX, imageOffsetY, gridType };
          const parsed = PicturePlacementSentSchema(gridType).safeParse(sent);
          const kept = parsed.success ? picturePlacementAfter(STRETCHED_PICTURE, parsed.data) : STRETCHED_PICTURE;
          const taken = kept.imageCellSize !== null && picturePlacementProblem(kept, gridType) === null;
          expect({ sent, linedUp: page.placementOf(sent) !== null }).toEqual({ sent, linedUp: taken });
        }
      }
    }
  });
});

describe('where the page puts a token and where the server does', () => {
  interface At { x: number; y: number }
  interface Placed { position: At; size: { width: number; height: number }; layer: string }
  interface CellsOfMap { type: GridType; cols: number; rows: number }
  interface HexMap { type: HexLayout; cellPx: number; cols: number; rows: number }
  interface HexModule {
    standWithin(map: HexMap, at: At, size: Placed['size']): At;
    standPosition(map: HexMap, centre: At, size: Placed['size']): At;
    hexesUnder(map: HexMap, token: Placed): { col: number; row: number }[];
    nearestFreeStand(map: HexMap, at: At, size: Placed['size'], others: Placed[]): At | null;
  }

  interface CoordsModule {
    keptOnMap(cells: CellsOfMap, position: At, size: Placed['size']): At;
    besidePosition(cells: CellsOfMap, original: Pick<Placed, 'position' | 'size'>, size: Placed['size'], others: Placed[]): At;
  }

  const compiledFiles = new Map<string, Record<string, unknown>>();
  /** A module of the page, compiled and run with its own files, and none of the server's: `rel` has no `.ts`. */
  function pageModule(rel: string): Record<string, unknown> {
    const held = compiledFiles.get(rel);
    if (held) return held;
    const { outputText } = ts.transpileModule(read(`frontend/src/${rel}.ts`), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
    const exports: Record<string, unknown> = {};
    compiledFiles.set(rel, exports);
    const fileOf = (name: string): string => (name.startsWith('@/') ? name.slice(2) : path.posix.join(path.posix.dirname(rel), name));
    vm.runInNewContext(outputText, { exports, require: (name: string) => pageModule(fileOf(name)) });
    return exports;
  }

  function pagePlaces(): HexModule & CoordsModule {
    const map = 'components/campaign/map';
    const { standWithin, standPosition, hexesUnder, nearestFreeStand }: Partial<HexModule> = pageModule(`${map}/hexGrid`);
    const { keptOnMap, besidePosition }: Partial<CoordsModule> = pageModule(`${map}/coords`);
    if (!standWithin || !standPosition || !hexesUnder || !nearestFreeStand) throw new Error('hexGrid.ts no longer has standWithin, standPosition, hexesUnder and nearestFreeStand; update this test with the file');
    if (!keptOnMap || !besidePosition) throw new Error('coords.ts no longer has keptOnMap and besidePosition; update this test with the file');
    return { standWithin, standPosition, hexesUnder, nearestFreeStand, keptOnMap, besidePosition };
  }
  const page = pagePlaces();

  it('is worked out by the page with files of its own', () => {
    expect([...compiledFiles.keys()].sort()).toEqual([
      'components/campaign/map/coords', 'components/campaign/map/gridUnits', 'components/campaign/map/hexGrid',
      'utils/rules/clearPlaces', 'utils/rules/hexPlaces', 'utils/rules/mapGrid', 'utils/rules/markedRuns', 'utils/tokenCentre',
      'utils/tokenRotation',
    ]);
  });

  /** The same numbers from 0 up to 1 in every run. */
  function numbers(seed: number): () => number {
    let held = seed;
    return () => { held = (held * 1103515245 + 12345) % 2 ** 31; return held / 2 ** 31; };
  }

  /** How many hexes are under more than one of some tokens, by the page. */
  function shared(hexes: HexMap, placed: Placed[]): number {
    const covered = placed.flatMap((token) => page.hexesUnder(hexes, token)).map(({ col, row }) => `${col},${row}`);
    return covered.length - new Set(covered).size;
  }

  // Several adds sent the same place, as two pages send it that look at the same view.
  it.each(HEX_GRID_TYPES.flatMap((type) => [1, 2, 3, 4].map((side) => [type, side] as const)))('goes to one of the page\'s hexes and shares none, on %s at size %i', (type, side) => {
    const size = { width: side, height: side };
    const hexes = { type, cellPx: 10, cols: 23, rows: 21 };
    for (const middle of [{ x: 112, y: 97 }, { x: 0, y: 0 }, { x: 230, y: 210 }]) {
      const asked = page.standPosition(hexes, page.standWithin(hexes, middle, size), size);
      const placed: Placed[] = [];
      for (let i = 0; i < 8; i++) {
        const position = placeWithNoDrop(asked, size, 'token', { width: hexes.cols, height: hexes.rows, gridType: type }, placed);
        const centre = tokenCentre.tokenCentre({ position, size }, hexes.cellPx, hexes.rows);
        expect(centre && page.standPosition(hexes, page.standWithin(hexes, centre, size), size)).toEqual(position);
        placed.push({ position, size, layer: 'token' });
      }
      expect(shared(hexes, placed)).toBe(0);
    }
  });

  // Small maps filled by the page until it finds no place, then thinned: many have one place left, or none.
  it.each(HEX_GRID_TYPES)('goes where the page would put it on a crowded map, or nowhere where the page finds no place, on %s', (type) => {
    const next = numbers(type === 'hex-rows' ? 3 : 4);
    const counted = { maps: 0, found: 0, none: 0, differ: 0 };
    for (let round = 0; round < 40; round++) {
      const [cols, rows] = [7 + Math.floor(next() * 4), 7 + Math.floor(next() * 4)];
      const hexes = { type, cellPx: 10, cols, rows };
      const side = 1 + (round % 4);
      const size = { width: side, height: side };
      const placed: Placed[] = [];
      for (let i = 0; i < 70; i++) {
        const wide = 1 + Math.floor(next() * 4);
        const theirs = { width: wide, height: wide };
        const free = page.nearestFreeStand(hexes, { x: next() * cols * 10, y: next() * rows * 10 }, theirs, placed);
        if (free) placed.push({ position: page.standPosition(hexes, free, theirs), size: theirs, layer: 'token' });
      }
      if (round % 2 === 0) placed.splice(Math.floor(next() * placed.length), 1);
      const [asked] = placed;
      const stand = page.standWithin(hexes, { x: (asked.position.x + asked.size.width / 2) * 10, y: (rows - asked.position.y - asked.size.height / 2) * 10 }, size);
      const from = page.standPosition(hexes, stand, size);
      const free = page.nearestFreeStand(hexes, stand, size, placed);
      const position = placeWithNoDrop(from, size, 'token', { width: cols, height: rows, gridType: type }, placed);
      const expected = free ? page.standPosition(hexes, free, size) : from;
      counted.maps += 1;
      counted[free ? 'found' : 'none'] += 1;
      if (position.x !== expected.x || position.y !== expected.y) counted.differ += 1;
      if (free) expect(shared(hexes, [...placed, { position, size, layer: 'token' }])).toBe(0);
    }
    expect(counted).toMatchObject({ maps: 40, differ: 0 });
    expect(Math.min(counted.found, counted.none)).toBeGreaterThan(6);
  });

  // Duplicate: the page sends the place it found beside the original, and the server asks again.
  it.each(GRID_TYPES)('is one place for a copy, whatever the sizes of the tokens there, on a map of the type %s', (type) => {
    const next = numbers(9);
    const upTo = (most: number): number => 1 + Math.floor(next() * most);
    const counted = { maps: 0, beside: 0, further: 0, differ: 0 };
    for (let round = 0; round < 80; round++) {
      const cells = { type, cols: 10 + upTo(6), rows: 10 + upTo(6) };
      const put = (size: Placed['size']): Placed => ({ position: page.keptOnMap(cells, { x: next() * cells.cols, y: next() * cells.rows }, size), size, layer: 'token' });
      const original = put(round % 3 === 0 ? { width: upTo(10), height: upTo(10) } : { width: upTo(3), height: upTo(3) });
      const others = Array.from({ length: round % 20 }, () => put({ width: upTo(3), height: upTo(3) }));
      const alone = page.besidePosition(cells, original, original.size, []);
      const sent = page.besidePosition(cells, original, original.size, others);
      const stored = placeKeptClear(sent, original.size, 'token', { width: cells.cols, height: cells.rows, gridType: type }, [original, ...others]);
      counted.maps += 1;
      counted[sent.x === alone.x && sent.y === alone.y ? 'beside' : 'further'] += 1;
      if (stored.x !== sent.x || stored.y !== sent.y) counted.differ += 1;
    }
    expect(counted).toMatchObject({ maps: 80, differ: 0 });
    expect(Math.min(counted.beside, counted.further)).toBeGreaterThan(15);
  });

  // With no grid a search asks other places from the original than from beside it, where the map's edge moved that.
  it.each(GRID_TYPES)('is one place for a copy on a small map of the type %s with little room left, or none', (type) => {
    const next = numbers(21);
    const upTo = (most: number): number => 1 + Math.floor(next() * most);
    const isWhole = (steps: number): boolean => Math.abs(steps - Math.round(steps)) < 0.0005;
    const counted = { maps: 0, beside: 0, further: 0, fromBeside: 0, differ: 0 };
    for (let round = 0; round < 300; round++) {
      const cells = { type, cols: 3 + upTo(3), rows: 3 + upTo(3) };
      const put = (): Placed => {
        const size = { width: upTo(3), height: upTo(3) };
        return { position: page.keptOnMap(cells, { x: next() * cells.cols, y: next() * cells.rows }, size), size, layer: 'token' };
      };
      const original = put();
      const others = Array.from({ length: 1 + (round % 6) }, put);
      const alone = page.besidePosition(cells, original, original.size, []);
      const sent = page.besidePosition(cells, original, original.size, others);
      const stored = placeKeptClear(sent, original.size, 'token', { width: cells.cols, height: cells.rows, gridType: type }, [original, ...others]);
      const isBeside = sent.x === alone.x && sent.y === alone.y;
      counted.maps += 1;
      counted[isBeside ? 'beside' : 'further'] += 1;
      if (!isBeside && !isWhole(sent.x - original.position.x)) counted.fromBeside += 1;
      if (stored.x !== sent.x || stored.y !== sent.y) counted.differ += 1;
    }
    expect(counted).toMatchObject({ maps: 300, differ: 0 });
    expect(Math.min(counted.beside, counted.further)).toBeGreaterThan(20);
    if (type === 'none') expect(counted.fromBeside).toBeGreaterThan(3);
  });

  // Its copy is as near to it as a new token may be, so the two cover different hexes from one corner.
  it.each(GRID_TYPES)('is one place for a copy of a token wider than there may be now, or with a side of no whole squares, on a map of the type %s', (type) => {
    const next = numbers(1);
    const upTo = (most: number): number => 1 + Math.floor(next() * most);
    const counted = { maps: 0, beside: 0, further: 0, differ: 0 };
    for (let round = 0; round < 400; round++) {
      const cells = { type, cols: 20 + upTo(5), rows: 20 + upTo(5) };
      const put = (size: Placed['size']): Placed => ({ position: page.keptOnMap(cells, { x: next() * cells.cols, y: next() * cells.rows }, size), size, layer: 'token' });
      const original = put(round % 4 === 0 ? { width: upTo(8) / 2, height: upTo(8) / 2 } : { width: 10 + upTo(6), height: upTo(14) });
      const size = { width: Math.min(Math.ceil(original.size.width), 10), height: Math.min(Math.ceil(original.size.height), 10) };
      const others = Array.from({ length: upTo(4) }, () => put({ width: upTo(6), height: upTo(6) }));
      if (round % 8 === 1) others.push(put({ width: upTo(3), height: 10 + upTo(4) }));
      const alone = page.besidePosition(cells, original, size, []);
      const sent = page.besidePosition(cells, original, size, others);
      const stored = placeKeptClear(sent, size, 'token', { width: cells.cols, height: cells.rows, gridType: type }, [original, ...others]);
      counted.maps += 1;
      counted[sent.x === alone.x && sent.y === alone.y ? 'beside' : 'further'] += 1;
      if (stored.x !== sent.x || stored.y !== sent.y) counted.differ += 1;
    }
    expect(counted).toMatchObject({ maps: 400, differ: 0 });
    expect(Math.min(counted.beside, counted.further)).toBeGreaterThan(50);
  });

  // It is kept to the map's corner the way it is larger, and copies of it go along the other side.
  it.each(GRID_TYPES)('is one place for a copy of a token larger than a map of the type %s along one side, clear of the rest while there is one', (type) => {
    const next = numbers(33);
    const upTo = (most: number): number => 1 + Math.floor(next() * most);
    const counted = { maps: 0, moved: 0, differ: 0, sharing: 0 };
    for (let round = 0; round < 120; round++) {
      const [length, side] = [8 + upTo(8), 2 + upTo(3)];
      const cells = round % 2 === 0 ? { type, cols: length, rows: side - 1 } : { type, cols: side - 1, rows: length };
      const map = { width: cells.cols, height: cells.rows, gridType: type };
      const size = { width: side, height: side };
      const placed: Placed[] = [{ position: page.keptOnMap(cells, { x: next() * cells.cols, y: next() * cells.rows }, size), size, layer: 'token' }];
      for (let copies = 0; copies < 2; copies++) {
        const sent = page.besidePosition(cells, placed[0], size, placed.slice(1));
        const stored = placeKeptClear(sent, size, 'token', map, placed);
        if (stored.x !== sent.x || stored.y !== sent.y) counted.differ += 1;
        const hexes = HEX_GRID_TYPES.find((hex) => hex === type);
        const apart = (other: Placed): number => Math.max(Math.abs(stored.x - other.position.x), Math.abs(stored.y - other.position.y));
        // As much again beside each token there, and at both ends, is room enough for one more. With no grid two may share a tenth of a square.
        const isRoomy = length >= side * (2 + 2 * placed.length);
        const isShared = hexes ? shared({ type: hexes, cellPx: 10, cols: cells.cols, rows: cells.rows }, [...placed, { position: stored, size, layer: 'token' }]) > 0 : placed.some((other) => apart(other) < side - (type === 'none' ? 0.1005 : 0));
        if (isRoomy) counted.moved += 1;
        if (isRoomy && isShared) counted.sharing += 1;
        placed.push({ position: stored, size, layer: 'token' });
      }
      counted.maps += 1;
    }
    expect(counted).toMatchObject({ maps: 120, differ: 0, sharing: 0 });
    expect(counted.moved).toBeGreaterThan(20);
  });
});

describe('the memory the backend has when BACKEND_MEMORY_LIMIT is not set', () => {
  // docker-compose.yml sets it, and a comment or a guide cannot read it from there.
  const unset = /\$\{BACKEND_MEMORY_LIMIT:-(\d+)M\}/.exec(read('docker-compose.yml'))?.[1] ?? 'not found';

  it.each<[file: string, said: (mb: string) => string]>([
    ['docker-compose.yml', (mb) => `BACKEND_MEMORY_LIMIT in .env, ${mb}M when unset`],
    ['.env.example', (mb) => `\n# BACKEND_MEMORY_LIMIT=${mb}M\n`],
    ['docker-compose.override.example.yml', (mb) => `than the default ${mb}M limit`],
    ['docs/DEPLOYMENT.md', (mb) => `The backend container may use up to ${mb} MB of memory`],
    ['docs/DEPLOYMENT.md', (mb) => `the default of ${mb}M applies`],
    ['docs/ARCHITECTURE.md', (mb) => `for the backend, ${mb} MB when unset`],
    ['docs/ARCHITECTURE.md', (mb) => `in a container of ${mb} MB, the default`],
  ])('is said in %s as docker-compose.yml has it', (file, said) => {
    expect(read(file)).toContain(said(unset));
  });
});

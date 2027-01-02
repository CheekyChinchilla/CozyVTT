/**
 * How long an update, a restore and a removal of a package, and the
 * previews of each, take with the largest sheets the limits allow on it:
 * 100 characters in a campaign and 50 character templates, each the largest
 * sheet a request can store (helpers/largestPackageSheet.ts), a tenth of an
 * account's worth (1,000 characters and 500 templates); the times a sheet
 * are written out so the whole can be worked out. The rows are written
 * straight into the database, and taken away afterwards.
 *
 * Each change runs as the routes run it, in one transaction given
 * REPLACING_TRANSACTION's time: it either finishes or answers that it ran
 * out of time with nothing changed, which the test holds. The same work is
 * then timed with no bound, in a transaction that is rolled back, so the
 * time it needs is known. The times are written to the file
 * MEASURE_LARGEST_SHEETS_OUT names, or to the test's output.
 *
 * It writes about 100 MB into the database and takes minutes, so it runs
 * only when MEASURE_LARGEST_SHEETS=1 is set:
 *   MEASURE_LARGEST_SHEETS=1 DATABASE_URL=… npx jest packageLargestSheetsTiming
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import { randomBytes } from 'crypto';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { largestPackage, largestSheet } from '../../__tests__/helpers/largestPackageSheet';
import { askedBy } from '../../__tests__/helpers/signedIn';
import { bytesOf } from '../../validators/systemPackage/__fixtures__/refused/cases';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { definitionChecksum } from '../../validators/systemPackage/canonical';
import { reloadInstalledSystem } from '../../services/loadedGameSystems';
import { holdPackage } from '../../game-systems/registry';
import { packageEntry } from '../../game-systems/packageEntry';
import { retireStoredSheets } from '../../services/retiredSheetValues';
import { convertForRemoval, countRemoval } from '../../services/gameSystemRemoval';
import {
  REPLACING_TRANSACTION, compareWithInstalled, previewRemoval, readPackageFile, removeGameSystem, restoreGameSystem, updateGameSystem,
} from '../../services/installedGameSystems';
import { toJson } from '../../utils/prisma-json';
import { paceUntil } from '../../services/walkPace';

/** A pace with no deadline, for the unbounded runs. */
const UNPACED = paceUntil(Number.POSITIVE_INFINITY);

const measuring = process.env.MEASURE_LARGEST_SHEETS === '1';
const describeMeasured = measuring ? describe : describe.skip;

jest.setTimeout(3_600_000);

type JsonObject = { [key: string]: JsonValue };

const CHARACTERS = 100;
const TEMPLATES = 50;
const WRITE_BATCH = 10;
/** Room for the unbounded runs. */
const UNBOUNDED = { maxWait: 10_000, timeout: 3_600_000 } as const;

const system = `largest-${randomBytes(6).toString('hex')}`;
const users: string[] = [];
const campaigns: string[] = [];
const lines: string[] = [];

function say(line: string): void {
  lines.push(line);
  const out = process.env.MEASURE_LARGEST_SHEETS_OUT;
  if (out) fs.appendFileSync(out, `${line}\n`);
  else process.stdout.write(`${line}\n`);
}

/** The package's next version: one long text section taken away, so every sheet has a value moved to its record and is written. */
function nextVersion(): Buffer {
  const copy = JSON.parse(JSON.stringify(largestPackage(system))) as JsonObject;
  copy.version = '2.0.0';
  const sheet = copy.sheet as JsonObject;
  sheet.sections = (sheet.sections as JsonValue[]).filter((section) => (section as JsonObject).id !== 'x1');
  return bytesOf(copy);
}

/** Thrown to roll an unbounded run back. */
class RolledBack extends Error {}

/** How long `work` takes in a transaction with no practical bound, rolled back after. */
async function unbounded(work: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<unknown>): Promise<number> {
  const started = Date.now();
  let took = 0;
  await prisma.$transaction(async (tx) => {
    await work(tx);
    took = Date.now() - started;
    throw new RolledBack();
  }, UNBOUNDED).catch((error: unknown) => { if (!(error instanceof RolledBack)) throw error; });
  return took;
}

/** Who changes the package. */
let adminId = '';

/** What a change that ran out of time must have left as it was. */
async function fingerprint() {
  return {
    row: await prisma.installedGameSystem.findUniqueOrThrow({ where: { id: system }, select: { version: true, checksum: true } }),
    characters: await prisma.character.count({ where: { gameSystem: system } }),
    templates: await prisma.characterTemplate.count({ where: { gameSystem: system } }),
    first: (await prisma.character.findFirstOrThrow({ where: { gameSystem: system }, orderBy: { id: 'asc' }, select: { updatedAt: true } })).updatedAt,
  };
}

describeMeasured('one account of the largest sheets on a package', () => {
  beforeAll(async () => {
    const owner = await createTestUser({ displayName: 'Largest sheets owner' });
    adminId = (await createTestUser({ displayName: 'Keeper', role: 'ADMIN' })).id;
    users.push(owner.id, adminId);
    const definition = largestPackage(system);
    await prisma.installedGameSystem.create({
      data: {
        id: system, builtIn: false, enabled: true, name: definition.name, version: definition.version, definition: toJson(definition), checksum: definitionChecksum(definition),
      },
    });
    await reloadInstalledSystem(system);
    const campaign = await createTestCampaign(owner.id, { gameSystem: system, name: 'Largest sheets table' });
    campaigns.push(campaign.id);
    await prisma.campaignMembership.create({ data: { userId: owner.id, campaignId: campaign.id, role: 'GM', characterIds: [] } });
    const data = toJson(largestSheet().data);
    for (let start = 0; start < CHARACTERS; start += WRITE_BATCH) {
      await prisma.character.createMany({
        data: Array.from({ length: WRITE_BATCH }, (_, offset) => ({ userId: owner.id, campaignId: campaign.id, name: `Largest ${start + offset}`, gameSystem: system, data })),
      });
    }
    for (let start = 0; start < TEMPLATES; start += WRITE_BATCH) {
      await prisma.characterTemplate.createMany({
        data: Array.from({ length: WRITE_BATCH }, (_, offset) => ({ name: `Largest template ${start + offset}`, gameSystem: system, data, createdById: owner.id })),
      });
    }
  });

  afterAll(async () => {
    try {
      await prisma.personalNote.deleteMany({ where: { campaignId: { in: campaigns } } });
      await prisma.character.deleteMany({ where: { userId: { in: users } } });
      await prisma.characterTemplate.deleteMany({ where: { createdById: { in: users } } });
      await prisma.campaign.updateMany({ where: { id: { in: campaigns } }, data: { gameSystem: null } });
      await prisma.installedGameSystem.deleteMany({ where: { id: system } });
      holdPackage(system, null);
      await cleanupCampaigns(campaigns);
      await cleanupUsers(users);
    } finally {
      await prisma.$disconnect();
    }
  });

  it('answers each change inside its time, made or with nothing changed, and says how long each needs', async () => {
    const file = readPackageFile(nextVersion());
    if (!file.ok) throw new Error(`refused: ${JSON.stringify(file.issues.slice(0, 3))}`);
    const before = largestPackage(system);
    const after = file.accepted.definition;
    const built = packageEntry(before);
    if (!built.ok) throw new Error('the largest package has no entry');
    const record = { gameSystem: system, name: before.name, version: before.version, convertedAt: new Date().toISOString() };
    say(`Largest sheets: ${CHARACTERS} characters and ${TEMPLATES} templates of ${Buffer.byteLength(JSON.stringify(largestSheet().data))} bytes each; bound ${REPLACING_TRANSACTION.timeout} ms`);

    // Unbounded, rolled back: what each needs, and a sheet.
    const sheets = CHARACTERS + TEMPLATES;
    const per = (ms: number): string => `${ms} ms, ${(ms / sheets).toFixed(1)} ms a sheet, ${Math.floor(REPLACING_TRANSACTION.timeout / (ms / sheets)).toLocaleString('en-US')} sheets in the bound`;
    const change = { before, beforeVersion: before.version, after, retiredAt: new Date().toISOString() };
    const source = { definition: built.entry.definition, sheet: built.entry.sheet };
    say(`  update preview, unbounded: ${per(await unbounded((tx) => retireStoredSheets(tx, system, change, false, UNPACED)))}`);
    say(`  update, unbounded: ${per(await unbounded((tx) => retireStoredSheets(tx, system, change, true, UNPACED)))}`);
    say(`  removal preview, unbounded: ${per(await unbounded((tx) => countRemoval(tx, system, source, record, UNPACED)))}`);
    say(`  removal, unbounded: ${per(await unbounded((tx) => convertForRemoval(tx, system, source, record, UNPACED)))}`);

    // As the routes run them.
    for (const [name, run, done] of [
      ['update preview', async () => {
        const compared = await compareWithInstalled(file.accepted);
        return { kind: compared === 'timedOut' ? 'timedOut' : 'compared' };
      }, 'compared'],
      ['removal preview', async () => {
        const counted = await previewRemoval(system);
        return { kind: counted === 'timedOut' ? 'timedOut' : 'counted' };
      }, 'counted'],
      ['update', () => updateGameSystem(system, file.accepted, askedBy(adminId)), 'updated'],
      ['restore', () => restoreGameSystem(system, askedBy(adminId)), 'updated'],
      ['removal', () => removeGameSystem(system, true, askedBy(adminId)), 'converted'],
    ] as const) {
      const was = await fingerprint();
      const started = Date.now();
      const outcome = await run();
      const took = Date.now() - started;
      say(`  ${name}, as the route runs it: ${outcome.kind} in ${took} ms`);
      expect([done, 'timedOut', 'noPrevious']).toContain(outcome.kind);
      if (outcome.kind === 'timedOut') expect(await fingerprint()).toEqual(was);
      expect(took).toBeLessThan(REPLACING_TRANSACTION.maxWait + REPLACING_TRANSACTION.timeout + 10_000);
    }
  });
});

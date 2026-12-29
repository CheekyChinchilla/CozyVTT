// ============================================
// Game systems, for the page
//
// Mounted at /api/game-systems. Any signed-in user; nobody signed out.
//
//   GET /                  the systems a new campaign or character may
//                          choose: the ones CozyVTT ships, then the enabled
//                          installed packages.
//   GET /:id/definition    an installed package's definition, which a sheet
//                          of it is drawn from.
//
// Both are answered from the registry (game-systems/registry.ts), which
// holds each installed package the server could read; neither reads the
// database for an enabled package. A package's definition is what its
// administrator imported, as the reader accepted it: labels, parts and
// formulas, every one of them text.
//
// A disabled package is in no list. Its definition is sent only to those
// whose sheets need it (services/gameSystemAccess.ts) and is answered to
// anyone else as a package that is not installed, so the id of a package an
// administrator has put away tells nothing: the template routes answer it
// the same way (a list filtered by it, a starting sheet of it). A package the
// server could not load has no definition to send; its characters are closed.
//
// The administrator's own routes are routes/adminGameSystems.ts.
// ============================================

import { Router, type Request, type Response } from 'express';
import { authenticated } from '../middleware/compose';
import { heldPackage, heldPackages, type PackageSystemEntry } from '../game-systems/registry';
import { readsAsDisabled } from '../services/gameSystemAccess';
import { BUILT_IN_SYSTEM_IDS } from '../utils/rules/systemRules';
import logger from '../utils/logger';
import { failedTo } from '../utils/failedTo';

const router = Router();

const NOT_FOUND = { error: 'Not Found', message: 'Game system not found' } as const;

/** A system as the list names it. Everything but the id is null for a system CozyVTT ships: the page holds those itself. */
export interface ListedGameSystem {
  id: string;
  builtIn: boolean;
  name: string | null;
  version: string | null;
  /** The checksum of the package's canonical text, which its definition is cached by. */
  checksum: string | null;
  licence: { name: string; notice: string | null } | null;
  description: string | null;
  /** The name of one of the tints a package may choose. */
  tint: string | null;
}

function listed(entry: PackageSystemEntry): ListedGameSystem {
  const { definition } = entry;
  return {
    id: entry.id,
    builtIn: false,
    name: definition.name,
    version: definition.version,
    checksum: entry.checksum,
    licence: { name: definition.licence.name, notice: definition.licence.notice ?? null },
    description: definition.description ?? null,
    tint: definition.tint ?? null,
  };
}

/**
 * GET /api/game-systems
 * The systems a new campaign, character or template may choose.
 */
router.get('/', authenticated, (_req: Request, res: Response) => {
  const builtIn: ListedGameSystem[] = BUILT_IN_SYSTEM_IDS.map((id) => ({
    id, builtIn: true, name: null, version: null, checksum: null, licence: null, description: null, tint: null,
  }));
  const packages = heldPackages().filter((held) => held.enabled).map((held) => listed(held.entry));
  res.set('Cache-Control', 'private, no-cache');
  res.json({ systems: [...builtIn, ...packages] });
});

/**
 * Whether an If-None-Match header names this tag: `*`, or the tag among
 * those it lists, weak or strong. The server takes no header past 16 KB.
 */
function namesTag(header: unknown, tag: string): boolean {
  if (typeof header !== 'string') return false;
  return header.split(',').some((part) => {
    const named = part.trim().replace(/^W\//, '');
    return named === '*' || named === tag;
  });
}

/**
 * GET /api/game-systems/:id/definition
 * An installed package's definition, with its checksum as the ETag. A
 * reader that sends the checksum it holds in If-None-Match is answered 304
 * while the package is the same one, and with the new definition once it
 * has been updated: `no-cache` has a browser ask each time.
 */
router.get('/:id/definition', authenticated, async (req: Request, res: Response) => {
  try {
    // Looked up in a Map: an id named as a member every object has finds only a package of that id.
    const held = heldPackage(req.params.id);
    // Any id but an enabled package's is asked the same of the database,
    // installed or not, so the work done tells a disabled package from none
    // no more than the answer does (readsAsDisabled).
    if (held?.enabled !== true) {
      const mayRead = await readsAsDisabled({ userId: req.session.userId!, platformRole: req.session.platformRole }, String(req.params.id));
      if (held === undefined || !mayRead) return res.status(404).json(NOT_FOUND);
    }
    const { entry } = held;
    const tag = `"${entry.checksum}"`;
    res.set('ETag', tag);
    res.set('Cache-Control', 'private, no-cache');
    // Answered before the definition, which can be 1 MB, is written out.
    if (namesTag(req.headers['if-none-match'], tag)) return res.status(304).end();
    return res.status(200).json({ id: entry.id, checksum: entry.checksum, definition: entry.definition });
  } catch (error) {
    logger.error('Error sending a game system definition', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('load the game system') });
  }
});

export default router;

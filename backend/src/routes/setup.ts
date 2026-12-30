import type { } from '../types/express';
import { Router } from 'express';
import { setupState } from '../services/systemSettings';
import { RegistrationError } from '../services/auth';
import { clientUser, passwordMark, signIn, WRONG_PASSWORD } from './auth';
import { setUpInstance, SetupAlreadyRunError } from '../services/setup';
import { setupTokenMatches, setupTokenHint } from '../services/setupToken';
import { systemConfigFromSetupBody } from '../utils/setupConfig';
import { parseBody, RegisterBodySchema } from '../validators/auth';
import logger from '../utils/logger';
import { hashingPerAddress } from '../middleware/hashingPerAddress';
import { route } from '../middleware/route';
import { Refused } from '../utils/refused';

const router = Router();

/**
 * Setup Wizard Routes
 * Initial Setup & Onboarding
 * CRITICAL: These routes must be accessible even when setup is not complete
 */

/**
 * GET /api/setup/status
 * Check if setup wizard needs to be run
 * Public endpoint - no authentication required
 */
router.get('/status', route('check setup status', async (_req, res) => {
  const state = await setupState();

  res.status(200).json({
    setupCompleted: state.setupCompleted,
    hasUsers: state.hasUsers,
    needsSetup: !state.setupCompleted,
  });
}));

/** Whether setup has run. A setup state that cannot be read counts as not run. */
const setupHasRun = (): Promise<boolean> => setupState().then((state) => state.setupCompleted, () => false);

/**
 * POST /api/setup/init
 * Create the first administrator, apply the wizard's settings and mark setup
 * complete, in one transaction, then sign the administrator in.
 *
 * Public, so it asks for the setup token first: the one the backend printed
 * in its log at start, or SETUP_TOKEN. Until setup has run this route is the
 * way to become the instance's administrator, and a fresh instance is often
 * reachable from the internet before its owner opens the wizard.
 */
router.post('/init', hashingPerAddress, route('finish the setup', 'The administrator may have been made all the same, so try to sign in before you start again.', async (req, res) => {
  const raw: unknown = req.body;
  if (!setupTokenMatches((raw as { setupToken?: unknown } | null | undefined)?.setupToken)) {
    // The start-up line is the only other place the token is printed, and it
    // is missing when the setup state could not be read then or when
    // LOG_LEVEL hid it. Written at the one level every setting shows, to the
    // log only: the answer below never carries the token. Once setup has run
    // the token has no use and a refusal says nothing.
    if (!(await setupHasRun())) {
      logger.error(`The setup wizard was refused: the setup token was missing or wrong. ${setupTokenHint()}`);
    }
    return res.status(403).json({
      error: 'Forbidden',
      message: 'Setup token is missing or wrong. Copy it from the backend log (docker compose logs backend), or from SETUP_TOKEN in .env if you set one.',
    });
  }

  const body = parseBody(RegisterBodySchema, raw);
  const config = systemConfigFromSetupBody(raw);
  if (!body.ok) {
    return res.status(400).json({ error: 'Validation Error', message: body.message });
  }

  const state = await setupState();
  // Asked again as the account is made: another wizard may be submitted at the same moment.
  if (state.setupCompleted) throw new SetupAlreadyRunError();

  const user = await setUpInstance(body.data, config).catch((error: unknown) => {
    throw error instanceof RegistrationError ? new Refused({ status: 400, error: 'Validation Error', message: error.message }) : error;
  });

  if (!(await signIn(req, user, { passwordMark: passwordMark(user.passwordHash), pastTwoFactor: false }))) return res.status(401).json(WRONG_PASSWORD);

  return res.status(201).json({
    message: 'Setup completed successfully',
    user: await clientUser(user),
  });
}));

export default router;

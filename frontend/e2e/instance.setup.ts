import { test as setup, expect } from '@playwright/test';
import { ADMIN, SETUP_TOKEN } from './instance';
import { SEEN_MS } from '../src/hooks/useOnceSeen';

setup('a fresh instance makes its first administrator through the setup wizard', async ({ page, request }) => {
  const status = (await (await request.get('/api/setup/status')).json()) as { setupCompleted: boolean };
  setup.skip(status.setupCompleted, 'The instance is set up already; the specs sign in as E2E_ADMIN_EMAIL.');
  expect(SETUP_TOKEN, 'E2E_SETUP_TOKEN must name the instance\'s setup token').not.toBe('');

  // A step takes no press in its first moment on the page, so that the second
  // press of two never acts on a step nobody has seen. The page's clock is
  // moved on past that once the step is there, as for a person who reads it.
  await page.clock.install();
  const readStep = async (name: string) => {
    await expect(page.getByRole('heading', { name })).toBeVisible();
    await page.clock.fastForward(SEEN_MS);
  };

  await page.goto('/');
  await expect(page).toHaveURL(/\/setup$/);
  await page.getByRole('button', { name: 'Next' }).click();

  await readStep('Create Admin Account');
  await page.getByLabel('Setup token').fill(SETUP_TOKEN);
  await page.getByLabel('Display Name').fill(ADMIN.displayName);
  await page.getByLabel('Email Address').fill(ADMIN.email);
  await page.getByLabel('Password', { exact: true }).fill(ADMIN.password);
  await page.getByLabel('Confirm Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Next' }).click();

  await readStep('System Configuration');
  await page.getByRole('button', { name: 'Next' }).click();

  await readStep('Review & Confirm');
  await page.getByRole('button', { name: 'Complete Setup' }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole('heading', { name: 'Your Campaigns' })).toBeVisible();
});

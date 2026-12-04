import { test, expect } from '@playwright/test';
import { captureFailures, captureStep } from './support/capture.js';
import { tourDriver, verifyTourControls } from './support/tour.js';
captureFailures();

test('T14 TourKit is opt-in, keyboard/mobile accessible and reports missing targets without mutations', async ({
  page,
}) => verifyTourControls(page));
test('T14 TourKit follows one exact proposal through distinct owners, submission and confirmation', async ({
  page,
  context,
  baseURL,
}) => {
  const external: string[] = [];
  await context.route('**/*', (route) => {
    if (new URL(route.request().url()).origin !== baseURL) {
      external.push('external request');
      return route.abort();
    }
    return route.continue();
  });
  const tour = tourDriver(page);
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Start Guided Tour', exact: true })
    .click();
  await tour.study(/^welcome$/, 'tour-welcome');
  await page.getByRole('button', { name: /Explore as Proposer/ }).click();
  await tour.study(/:prepare$/, 'tour-proposal-form');
  await page.getByLabel('Amount in DEMO_USDC').fill('3.123456');
  await page
    .getByRole('button', { name: 'Prepare Proposal', exact: true })
    .click();
  await tour.study(/:handoff:owner1:/, 'tour-first-owner-handoff');
  await page
    .locator('#journey')
    .getByRole('button', { name: 'Continue as Owner One' })
    .click();
  await tour.study(/:approve$/, 'tour-first-owner-review');
  await page
    .getByRole('button', { name: 'Simulate Own Owner Approval' })
    .click();
  await tour.study(/:handoff:owner2:/, 'tour-second-owner-handoff');
  await page
    .locator('#journey')
    .getByRole('button', { name: 'Continue as Owner Two' })
    .click();
  await tour.study(/:approve$/, 'tour-second-owner-review');
  await page
    .getByRole('button', { name: 'Simulate Own Owner Approval' })
    .click();
  await tour.study(/:handoff:proposer:/, 'tour-proposer-handoff');
  await page
    .locator('#journey')
    .getByRole('button', { name: 'Continue as Proposer' })
    .click();
  await tour.study(/:submit$/, 'tour-submit-review');
  await page.getByRole('button', { name: 'Submit Synthetic Transfer' }).click();
  await tour.study(/:confirmed$/, 'tour-confirmed-transfer', true);
  await page
    .locator('#journey')
    .getByRole('button', { name: 'Start Another Proposal' })
    .click();
  await page.getByLabel('Amount in DEMO_USDC').fill('2');
  await page
    .getByRole('button', { name: 'Prepare Proposal', exact: true })
    .click();
  await page
    .locator('.entity-row')
    .filter({ hasText: 'Confirmed' })
    .first()
    .click();
  await page
    .getByRole('button', { name: 'Start Guided Tour', exact: true })
    .click();
  await tour.study(/:select-active:/, 'tour-restarted-active-proposal');
  await page
    .locator('.entity-row')
    .filter({ hasText: 'Awaiting Approvals' })
    .first()
    .click();
  await expect(page.locator('.demo-tour-card')).toHaveAttribute(
    'data-demo-tour-stage',
    /:handoff:owner1:/,
  );
  await page
    .getByRole('button', { name: 'End Guided Tour', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Proposal · Awaiting Approvals' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Sign Out Proposer' }).click();
  expect((await page.request.get('/api/snapshot')).status()).toBe(401);
  await captureStep(page, 'tour-logged-out');
  expect(external).toEqual([]);
});

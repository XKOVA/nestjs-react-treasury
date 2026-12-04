import { captureFailures } from './support/capture.js';
import { test, expect } from '@playwright/test';
import AxeBuilder from './support/axe.js';
import { expectButtonStates } from './support/presentation.js';

captureFailures();

test('T07/T14 the guide hands one immutable proposal to independent owners and explains the missing approval', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Explore as Proposer/ }).click();
  await page.getByLabel('Amount in DEMO_USDC').fill('1.123456');
  await page
    .getByRole('button', { name: 'Prepare Proposal', exact: true })
    .click();
  await page
    .locator('#journey')
    .getByRole('button', { name: 'Continue as Owner One' })
    .click();
  await expect(
    page.getByRole('button', { name: 'Sign Out Owner One' }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Simulate Own Owner Approval' })
    .click();
  await expect(page.locator('#journey-title')).toHaveText(
    'One Approval Is Not Enough',
  );
  await expect(
    page.getByRole('button', { name: 'Simulate Own Owner Approval' }),
  ).toBeDisabled();
  await expect(
    page
      .locator('#journey')
      .getByRole('button', { name: 'Continue as Owner Two' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Submit Synthetic Transfer' }),
  ).not.toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('T09/T14 advanced stale-state controls require confirmation and Escape makes no mutation', async ({
  page,
}) => {
  let changes = 0;
  page.on('request', (req) => {
    if (req.url().endsWith('/advance-nonce')) changes++;
  });
  await page.goto('/');
  await page.getByText('More Demo Roles', { exact: true }).click();
  await page.getByRole('button', { name: /Explore as Vault Admin/ }).click();
  await page.getByLabel('Amount in DEMO_USDC').fill('7.123456');
  await page
    .getByRole('button', { name: 'Prepare Proposal', exact: true })
    .click();
  await page.getByText('Advanced Demo Controls', { exact: true }).click();
  await page
    .getByRole('button', { name: 'Invalidate Outstanding Fixture Reviews' })
    .click();
  const dialog = page.getByRole('dialog', {
    name: 'Invalidate Outstanding Reviews?',
  });
  await expect(dialog).toBeVisible();
  await expectButtonStates(
    dialog.getByRole('button', { name: 'Invalidate Demo Reviews' }),
  );
  await page.keyboard.press('Escape');
  expect(changes).toBe(0);
  await expect(
    page.getByRole('button', {
      name: 'Invalidate Outstanding Fixture Reviews',
    }),
  ).toBeFocused();
  await page
    .getByRole('button', { name: 'Invalidate Outstanding Fixture Reviews' })
    .click();
  await dialog.getByRole('button', { name: 'Invalidate Demo Reviews' }).click();
  await expect(dialog).not.toBeVisible();
  expect(changes).toBe(1);
  await expect(
    page.getByRole('heading', { name: 'Proposal · Needs new review' }),
  ).toBeVisible();
});

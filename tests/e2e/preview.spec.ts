import { captureStep, captureFailures } from './support/capture.js';
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from './support/axe.js';
import { expectButtonStates } from './support/presentation.js';
async function login(page: Page, name: string) {
  await page
    .getByRole('button', { name: new RegExp(`Explore as ${name}`) })
    .click();
  await expect(
    page.getByRole('button', { name: `Sign Out ${name}` }),
  ).toBeVisible();
}
async function logout(page: Page, name: string) {
  await page.getByRole('button', { name: `Sign Out ${name}` }).click();
  await expect(
    page.getByRole('button', { name: /Explore as Proposer/ }),
  ).toBeVisible();
}
captureFailures();

test('T06–T10/T13/T14 one simulated owner stays pending; two permit pending submission then fixture confirmation', async ({
  page,
  context,
  baseURL,
}) => {
  const external: string[] = [];
  await context.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.origin !== baseURL) {
      external.push(u.origin);
      return r.abort();
    }
    return r.continue();
  });
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: /Explore as Proposer/ }),
  ).toBeVisible();
  await captureStep(page, '01-welcome');
  await login(page, 'Proposer');
  await captureStep(page, '02-proposer-workspace');
  await page.getByRole('button', { name: 'Prepare Proposal' }).click();
  await expect(
    page.getByRole('heading', { name: 'Proposal · Awaiting Approvals' }),
  ).toBeVisible();
  await captureStep(page, '03-frozen-proposal');
  await logout(page, 'Proposer');
  await login(page, 'Owner One');
  await page
    .getByRole('button', { name: 'Simulate Own Owner Approval' })
    .click();
  await expect(
    page.getByText(/1\/2 simulated owner approvals\./),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Proposal · Awaiting Approvals' }),
  ).toBeVisible();
  await captureStep(page, '04-first-owner-approval');
  await logout(page, 'Owner One');
  await login(page, 'Owner Two');
  await page
    .getByRole('button', { name: 'Simulate Own Owner Approval' })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Proposal · Ready to Submit' }),
  ).toBeVisible();
  await captureStep(page, '05-quorum-ready');
  await logout(page, 'Owner Two');
  await login(page, 'Proposer');
  await page.getByRole('button', { name: 'Submit Synthetic Transfer' }).click();
  await expect(
    page.getByRole('heading', { name: 'Proposal · Confirmed' }),
  ).toBeVisible();
  await captureStep(page, '06-transfer-confirmed');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await expectButtonStates(page.locator('.entity-row').first());
  await page.screenshot({
    path: 'test-results/treasury-desktop.png',
    fullPage: true,
  });
  await logout(page, 'Proposer');
  await captureStep(page, '07-logged-out');
  expect((await page.request.get('/api/snapshot')).status()).toBe(401);
  expect(external).toEqual([]);
});
test('T03/T14 narrow viewer can read but cannot propose or approve', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByText('More Demo Roles', { exact: true }).click();
  await page.getByRole('button', { name: /Explore as Viewer/ }).focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('button', { name: 'Sign Out Viewer' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Prepare Proposal' }),
  ).not.toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Simulate Own Owner Approval' }),
  ).not.toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({
    path: 'test-results/treasury-mobile.png',
    fullPage: true,
  });
});

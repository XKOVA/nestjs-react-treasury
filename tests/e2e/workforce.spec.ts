import { randomUUID } from 'node:crypto';
import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import type { LedgerWorkView } from '@starter/contracts';
import AxeBuilder from './support/axe.js';
import { expectButtonStates } from './support/presentation.js';

const starter: string = 'treasury';
const vaultId = 'vlt_A1b2C3d4E5f6G7h8J9k0L1',
  tokenId = 'ctk_B1c2D3e4F5g6H7j8K9m0N1';
const destination = '0x2222222222222222222222222222222222222222';
const address = '0x1111111111111111111111111111111111111111';
const fixtureLabel =
  'Controlled Workforce UI Test · Synthetic BFF Responses · No Live Login or Signing';

/** Every workforce request is intercepted. Real upstreams, hosted providers and browser wallet vendors are denied. */
async function controlledUi(context: BrowserContext, baseURL: string) {
  await context.addInitScript((label) => {
    addEventListener('DOMContentLoaded', () => {
      const p = document.createElement('p');
      p.textContent = label;
      p.setAttribute('data-test-fixture', 'workforce');
      p.setAttribute('role', 'region');
      p.setAttribute('aria-label', 'Controlled Test Scope');
      document.body.prepend(p);
    });
  }, fixtureLabel);
  let activeStaff = 'stf_C1d2E3f4G5h6J7k8L9n0P1';
  const owners = new Map<string, string>();
  let failPrepare = false,
    signedIn = true,
    operationState = 'pending_sign';
  const requests: { path: string; method: string; body: unknown }[] = [],
    works = new Map<string, Record<string, unknown>>();
  let currentOperation = false;
  let failReservation = false;
  /** Staff wallet readiness as the workspace snapshot reports it, and transient local-capacity replies. */
  let staffWallet: 'active' | 'pending' | 'resolved' = 'active',
    busyWorkspaceReads = 0,
    workspaceReads = 0;
  /** Fix 2 controls: a lost preparation response, a balance outage and an upstream-ended session. */
  let dropPrepare = false,
    balancesUnavailable = false,
    sessionEnded = false;
  const session = {
    signedIn: true,
    staffId: 'stf_C1d2E3f4G5h6J7k8L9n0P1',
    roles: ['fixture-owner'],
    expiresAt: new Date(Date.now() + 600000).toISOString(),
    csrf: 'synthetic-csrf-test-value-only',
  };
  function snapshot() {
    const op = {
      id: 'synthetic-operation',
      kind: 'mint',
      status: operationState,
      to: destination,
      amount: '100123456',
      threshold: 2,
      signatures: operationState === 'pending_sign' ? 1 : 2,
      thresholdMet: operationState !== 'pending_sign',
      digest: `0x${'1'.repeat(64)}`,
      transactionHash: null,
    };
    return {
      wallets: [
        {
          id: randomUUID(),
          address: staffWallet === 'active' ? address : null,
          state: staffWallet === 'active' ? 'active' : 'pending_provisioning',
          providerResolution:
            staffWallet === 'pending' ? 'pending' : 'resolved',
        },
      ],
      workspace:
        starter === 'treasury'
          ? {
              kind: 'treasury',
              hasMore: false,
              wallets: [
                {
                  id: vaultId,
                  name: 'Controlled Vault',
                  address,
                  state: 'active',
                  chainRef: '43113',
                  threshold: 2,
                  balances: balancesUnavailable
                    ? []
                    : [
                        {
                          assetId: 'fixture-usdc',
                          symbol: 'USDC',
                          decimals: 6,
                          raw: '1000000000',
                          formatted: '1000',
                          available: true,
                        },
                      ],
                  ...(balancesUnavailable ? { balancesUnavailable: true } : {}),
                  assets: [{ id: 'fixture-usdc', symbol: 'USDC', decimals: 6 }],
                  proposals: currentOperation
                    ? [
                        {
                          id: op.id,
                          kind: 'transfer',
                          to: destination,
                          amount: op.amount,
                          state:
                            operationState === 'pending_sign'
                              ? 'partially_signed'
                              : operationState === 'relayed'
                                ? 'submitted'
                                : operationState,
                          threshold: 2,
                          signatures: op.signatures,
                          thresholdMet: op.thresholdMet,
                          nonce: '0',
                          digest: op.digest,
                          confirmedAt: null,
                          transactionHash: null,
                        },
                      ]
                    : [],
                },
              ],
            }
          : {
              kind: 'issuer',
              hasMore: false,
              tokens: [
                {
                  id: tokenId,
                  name: 'Controlled Token',
                  symbol: 'TEST',
                  decimals: 6,
                  status: 'active',
                  address,
                  chainRef: '43113',
                  operations: currentOperation ? [op] : [],
                },
              ],
            },
    };
  }
  await context.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/workforce/')) return route.continue();
    const path = url.pathname,
      method = request.method(),
      body = request.postDataJSON() as Record<string, unknown> | null;
    requests.push({ path, method, body });
    const json = (data: unknown, status = 200) =>
      route.fulfill({ status, json: data });
    if (path.endsWith('/runtime'))
      return json({
        mode: 'sandbox',
        starter,
        identity: 'workforce',
        tenantId: '00000000-0000-4000-8000-000000000001',
        workspaceId: '00000000-0000-4000-8000-000000000002',
        provider: 'auth0',
        apiOrigin: 'https://sandbox-api.xkova.com',
        signingOrigin: 'https://sign.xkova.com',
        liveQualification: 'unverified',
      });
    if (path.endsWith('/session'))
      // The cached session projection still looks active; the next resource read is what XKOVA rejects.
      return json(signedIn ? { ...session, staffId: activeStaff } : null);
    if (path.endsWith('/workspace') && sessionEnded)
      return json(
        {
          code: 'SESSION_ENDED',
          message: 'Your session ended. Sign in again.',
        },
        401,
      );
    if (path.endsWith('/workspace')) {
      workspaceReads++;
      if (busyWorkspaceReads > 0) {
        busyWorkspaceReads--;
        return route.fulfill({
          status: 503,
          headers: { 'Retry-After': '2' },
          json: { code: 'LOCAL_STATE_BUSY', message: 'busy' },
        });
      }
      return json(snapshot());
    }
    if (path.endsWith('/logout')) {
      signedIn = false;
      return route.fulfill({ status: 204 });
    }
    if (path.endsWith('/requests/setup'))
      return json({
        creationOperations: [
          starter === 'treasury'
            ? 'treasury.wallet.create'
            : 'tokenization.control_safe.create',
        ],
        chains: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            ref: '43113',
            name: 'Controlled Fuji',
          },
        ],
        safes: [],
        signerRemovalAvailable: true,
      });
    if (path.endsWith('/requests')) {
      const work = {
        reference: body!.reference,
        state: 'prepared',
        kind: 'ledger',
        request: body!.command,
        ledger: { phase: 'unreserved', requiresFreshLogin: false },
      };
      works.set(String(body!.reference), work);
      owners.set(String(body!.reference), activeStaff);
      return json(work, 201);
    }
    const ledgerRoute =
      /\/work\/([a-f0-9-]+)\/(reserve|receipt|approval-review|lifecycle)$/.exec(
        path,
      );
    if (ledgerRoute) {
      const saved = works.get(ledgerRoute[1]!),
        v = saved?.ledger as LedgerWorkView | undefined;
      if (!saved || !v || owners.get(ledgerRoute[1]!) !== activeStaff)
        return json({ code: 'HTTP_403' }, 403);
      const action = ledgerRoute[2];
      if (action === 'reserve') {
        if (failReservation) {
          saved.state = 'unknown';
          v.phase = 'reservation_unknown';
          return json({ code: 'HTTP_502' }, 502);
        }
        saved.state = 'prepared';
        v.phase = 'reserved';
        v.requestId = randomUUID();
        v.reservedResourceId = vaultId;
        v.receipt = {
          requestId: v.requestId,
          operation: String(
            (saved.request as Record<string, unknown>).operation,
          ),
          state: 'reserved',
          outcome: 'unresolved',
          title: 'Request Outcome Unresolved',
          explanation:
            'The saved identity is reserved. Local acceptance, assignment and chain confirmation remain separate.',
          assignmentRequired: true,
          resultReference: null,
          approvalReference: null,
          approvalState: null,
          settlement: 'unverified',
          automaticRetryAllowed: false,
        };
      }
      if (action === 'approval-review') {
        expect(body).toMatchObject({
          version: v.approval!.version,
          fingerprint: v.approval!.fingerprint,
        });
        v.reviewedApprovalVersion = v.approval!.version;
        saved.state = 'prepared';
      }
      if (action === 'lifecycle') {
        v.phase = 'resource_ready';
        v.requiresFreshLogin = false;
        v.lifecycle = {
          kind:
            starter === 'treasury' ? 'treasury_wallet' : 'control_safe_wallet',
          id: vaultId,
          state: 'active',
          address,
        };
      }
      return json(saved);
    }
    if (path.endsWith('/commands')) {
      if (failPrepare)
        return json(
          { code: 'HTTP_502', message: 'RAW_SECRET_SENTINEL_MUST_NOT_RENDER' },
          502,
        );
      const work = {
        reference: body!.reference,
        state: 'prepared',
        kind: 'product',
        request: body!.command,
      };
      works.set(String(body!.reference), work);
      owners.set(String(body!.reference), activeStaff);
      // The preparation is saved, then the connection drops before the response.
      if (dropPrepare) return route.abort('connectionreset');
      return json(work, 201);
    }
    const work = /\/work\/([a-f0-9-]+)(\/perform)?$/.exec(path);
    if (work) {
      const saved = works.get(work[1]!);
      if (owners.get(work[1]!) !== activeStaff)
        return json({ code: 'HTTP_403' }, 403);
      if (!saved) return json({ code: 'HTTP_404' }, 404);
      if (method === 'GET') return json(saved);
      if (saved.kind === 'ledger') {
        const v = saved.ledger as LedgerWorkView;
        if (saved.state === 'authorized') {
          saved.state = 'completed';
          v.phase = 'accepted';
          v.requiresFreshLogin = true;
          v.receipt = {
            ...v.receipt!,
            state: 'committed',
            outcome: 'accepted',
            title: 'Local Request Accepted',
            explanation:
              'Local acceptance does not prove deployment, signatures or settlement.',
            resultReference: {
              resource_kind:
                starter === 'treasury' ? 'treasury_wallet' : 'token_authority',
              id:
                starter === 'treasury' ? vaultId : 'tka_B1c2D3e4F5g6H7j8K9m0N1',
            },
          };
          return json(saved);
        }
        saved.state = 'authorization_required';
        saved.action = {
          operation: 'controlled-resource-request',
          digest: 'synthetic-creation-review',
          expiresAt: new Date(Date.now() + 120000).toISOString(),
        };
        return json(
          {
            code: 'HUMAN_AUTHORIZATION_REQUIRED',
            workReference: saved.reference,
          },
          409,
        );
      }
      if (saved.state === 'prepared') {
        saved.state = 'authorization_required';
        saved.action = {
          operation: 'controlled-fixture-operation',
          digest: 'synthetic-review-digest',
          expiresAt: new Date(Date.now() + 120000).toISOString(),
        };
        return json(
          {
            code: 'HUMAN_AUTHORIZATION_REQUIRED',
            workReference: saved.reference,
          },
          409,
        );
      }
      if (saved.state === 'authorized') {
        saved.state = 'completed';
        saved.result = {
          resourceId: 'synthetic-operation',
          state: 'pending_sign',
        };
        currentOperation = true;
        return json(saved.result);
      }
    }
    return json({ code: 'UNEXPECTED_CONTROLLED_TEST_REQUEST' }, 400);
  });
  return {
    requests,
    works,
    staffWalletLocally(value: typeof staffWallet) {
      staffWallet = value;
    },
    busyWorkspaceLocally(count: number) {
      busyWorkspaceReads = count;
    },
    workspaceReads: () => workspaceReads,
    dropPreparationLocally(value: boolean) {
      dropPrepare = value;
    },
    balancesUnavailableLocally(value: boolean) {
      balancesUnavailable = value;
    },
    endSessionLocally() {
      sessionEnded = true;
    },
    failReservation(value: boolean) {
      failReservation = value;
    },
    ledgerAssignedLocally() {
      for (const work of works.values()) {
        const v = work.ledger as LedgerWorkView | undefined;
        if (v) v.requiresFreshLogin = false;
      }
    },
    ledgerHeldLocally() {
      for (const work of works.values()) {
        const v = work.ledger as LedgerWorkView | undefined;
        if (!v?.receipt) continue;
        work.state = 'completed';
        v.phase = 'held';
        v.approval = {
          approval_request_id: 'areq_A1b2C3d4E5f6G7h8J9k0L1',
          fingerprint: 'controlled-review-fingerprint',
          requirement_version: 1,
          version: 1,
          state: 'pending',
        };
        v.receipt = {
          ...v.receipt,
          state: 'held',
          outcome: 'no_effect',
          title: 'Governance Approval Pending',
          approvalReference: v.approval.approval_request_id,
          approvalState: 'pending',
        };
      }
    },
    ledgerReadyLocally() {
      for (const work of works.values()) {
        const v = work.ledger as LedgerWorkView | undefined;
        if (v?.approval) {
          v.approval.state = 'ready';
          v.approval.version++;
          v.receipt!.approvalState = 'ready';
        }
      }
    },
    changeStaffLocally() {
      activeStaff = 'stf_D1e2F3g4H5j6K7m8N9p0Q1';
    },
    failPreparation(value: boolean) {
      failPrepare = value;
    },
    authorizeLocally() {
      for (const work of works.values()) work.state = 'authorized';
    },
    confirmLocally() {
      operationState = 'confirmed';
    },
    relayLocally() {
      operationState = 'relayed';
    },
    signOutLocally() {
      signedIn = false;
    },
  };
}
/** Screenshot guard is scoped only to this all-intercepted synthetic UI test, never real sandbox authentication. */
async function checkpoint(page: Page, name: string) {
  await expect(page.getByText(fixtureLabel, { exact: true })).toBeVisible();
  expect(new URL(page.url()).hostname).toBe('localhost');
  await page.screenshot({
    path: test.info().outputPath(`${name}.png`),
    fullPage: true,
    animations: 'disabled',
  });
}
async function visit(page: Page) {
  await page.goto('/sandbox.html');
  await expect(
    page.getByRole('heading', {
      name:
        starter === 'treasury'
          ? 'Team Treasury Sandbox'
          : 'Token Issuer Sandbox',
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Refresh Existing State' }),
  ).toBeEnabled();
}
async function fields(page: Page) {
  await page
    .getByLabel('Destination Address', { exact: true })
    .fill(destination);
  await page.getByLabel('Amount', { exact: true }).fill('100.123456');
}

test('T03/T08/T14 controlled workforce UI preserves inputs, explains authorization and reports authoritative confirmation', async ({
  page,
  context,
  baseURL,
}) => {
  const fixture = await controlledUi(context, baseURL!);
  await visit(page);
  await fields(page);
  await expectButtonStates(
    page.getByRole('button', { name: 'Sign Out', exact: true }),
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  fixture.failPreparation(true);
  await page.getByRole('button', { name: 'Prepare Exact Request' }).click();
  const failure = page
    .locator('.toast')
    .filter({ hasText: 'Request Could Not Complete' });
  await expect(failure).toBeVisible();
  await expect(page.getByLabel('Amount', { exact: true })).toHaveValue(
    '100.123456',
  );
  await expect(
    page.getByText('RAW_SECRET_SENTINEL_MUST_NOT_RENDER'),
  ).toHaveCount(0);
  await failure
    .getByRole('button', { name: 'View Details', exact: true })
    .click();
  const details = page.getByRole('dialog', {
    name: 'Request Could Not Complete',
  });
  await expect(details).toBeVisible();
  await details.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(
    failure.getByRole('button', { name: 'View Details', exact: true }),
  ).toBeFocused();
  await page
    .getByRole('button', {
      name: 'Dismiss Notification',
      exact: true,
    })
    .click();
  fixture.failPreparation(false);
  await page.getByRole('button', { name: 'Prepare Exact Request' }).click();
  const saved = page.locator('#saved-request');
  await expect(saved).toContainText('prepared');
  const command = fixture.requests
    .filter((r) => r.path.endsWith('/commands'))
    .at(-1)!.body as { command: { amount: string } };
  expect(command.command.amount).toBe('100123456');
  expect((await saved.boundingBox())!.y).toBeGreaterThan(
    (await page.locator('#workspace').boundingBox())!.y,
  );
  const before = fixture.requests.filter((r) => r.method === 'POST').length;
  await page.getByRole('button', { name: 'Start Guided Tour' }).click();
  await expect(
    page.getByRole('button', { name: 'Try This Step', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Try This Step', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Continue Saved Request', exact: true }),
  ).toBeFocused();
  expect(fixture.requests.filter((r) => r.method === 'POST')).toHaveLength(
    before,
  );
  await page.getByRole('button', { name: 'End Tour', exact: true }).click();
  await page
    .getByRole('button', { name: 'Continue Saved Request', exact: true })
    .click();
  await expect(saved).toContainText('authorization_required');
  await expect(
    page.getByRole('button', { name: 'Continue to Provider' }),
  ).toBeVisible();
  await checkpoint(page, 'controlled-authorization-required');
  // This explicit fixture transition tests the UI only. The mounted HTTP/PG suite tests real signed proof validation.
  fixture.authorizeLocally();
  await page.getByRole('button', { name: 'Refresh Existing State' }).click();
  await page
    .getByRole('button', { name: 'Continue Saved Request', exact: true })
    .click();
  await expect(
    page.getByRole('dialog', { name: 'Saved Operation Details' }),
  ).toBeVisible();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Close', exact: true })
    .click();
  await expect(saved).toContainText('completed');
  await expect(
    page.locator('[data-resource-id="synthetic-operation"]'),
  ).toHaveCount(1);
  await expect(
    page.locator('[data-resource-id="synthetic-operation"]'),
  ).toHaveAttribute(
    'data-resource-kind',
    starter === 'treasury' ? 'treasury-transfer' : 'token-operation',
  );
  fixture.relayLocally();
  await page.getByRole('button', { name: 'Refresh Existing State' }).click();
  await expect(
    page.getByText('Operation Confirmed', { exact: true }),
  ).toHaveCount(0);
  fixture.confirmLocally();
  await page.getByRole('button', { name: 'Refresh Existing State' }).click();
  await expect(
    page.locator('.toast').filter({ hasText: 'Operation Confirmed' }),
  ).toBeVisible();
  await expect(page.locator('.toast').first()).toContainText(
    'Operation Confirmed',
  );
  await checkpoint(page, 'controlled-confirmed-outcome');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('T03/T14 controlled workforce mobile errors stay visible in modal layers and saved unknown work never retries', async ({
  page,
  context,
  baseURL,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const fixture = await controlledUi(context, baseURL!);
  await visit(page);
  await fields(page);
  fixture.failPreparation(true);
  await page.getByRole('button', { name: 'Prepare Exact Request' }).click();
  const failure = page
    .locator('.toast')
    .filter({ hasText: 'Request Could Not Complete' });
  await expect(failure).toBeVisible();
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  const box = await failure.boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(845);
  await failure
    .getByRole('button', { name: 'View Details', exact: true })
    .click();
  const dialog = page.getByRole('dialog', {
    name: 'Request Could Not Complete',
  });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(
    failure.getByRole('button', { name: 'View Details', exact: true }),
  ).toBeFocused();
  await expect(page.getByLabel('Amount', { exact: true })).toHaveValue(
    '100.123456',
  );
  fixture.failPreparation(false);
  await page.getByRole('button', { name: 'Dismiss Notification' }).click();
  await page.getByRole('button', { name: 'Prepare Exact Request' }).click();
  for (const work of fixture.works.values()) work.state = 'unknown';
  await page.getByRole('button', { name: 'Refresh Existing State' }).click();
  await expect(page.locator('#saved-request')).toContainText('unknown');
  await expect(
    page.getByRole('button', { name: 'Continue Saved Request' }),
  ).toHaveCount(0);
  const writes = fixture.requests.filter((r) => r.method === 'POST').length;
  await page.reload();
  await expect(page.locator('#saved-request')).toContainText('unknown');
  expect(fixture.requests.filter((r) => r.method === 'POST')).toHaveLength(
    writes,
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('T03/T14 controlled workforce identity changes close private details and clear previous inputs', async ({
  page,
  context,
  baseURL,
}) => {
  const fixture = await controlledUi(context, baseURL!);
  await page.clock.install();
  await visit(page);
  await fields(page);
  await page
    .getByRole('button', { name: 'View Workspace Details', exact: true })
    .click();
  await expect(
    page.getByRole('dialog', { name: 'Saved Operation Details' }),
  ).toBeVisible();
  fixture.changeStaffLocally();
  await page.clock.runFor(5100);
  await expect(
    page.getByRole('dialog', { name: 'Saved Operation Details' }),
  ).toHaveCount(0);
  await expect(page.getByLabel('Amount', { exact: true })).toHaveValue('');
  await expect(
    page.getByLabel('Destination Address', { exact: true }),
  ).toHaveValue('');
});

test('T03/T14 staff wallet readiness keeps re-checking with backoff through a busy local state and enables Finish Wallet Setup without a reload', async ({
  page,
  context,
  baseURL,
}) => {
  const fixture = await controlledUi(context, baseURL!);
  fixture.staffWalletLocally('pending');
  await page.clock.install();
  await visit(page);
  const finish = page.getByRole('button', {
    name: 'Finish Wallet Setup',
    exact: true,
  });
  await expect(finish).toBeDisabled();
  const reads = fixture.workspaceReads();
  // The next scheduled read meets a transient 503 LOCAL_STATE_BUSY; observation must not stop.
  fixture.busyWorkspaceLocally(1);
  fixture.staffWalletLocally('resolved');
  await page.clock.runFor(5100);
  await expect.poll(() => fixture.workspaceReads()).toBeGreaterThan(reads);
  await expect(page.getByText('Status Refresh Stopped')).toHaveCount(0);
  await expect(finish).toBeDisabled();
  await page.clock.runFor(10_100);
  await expect(finish).toBeEnabled();
  expect(fixture.requests.filter((r) => r.method === 'POST')).toEqual([]);
});

test('T03/T14 a dropped preparation connection re-reads the saved request and continues from its real state', async ({
  page,
  context,
  baseURL,
}) => {
  const fixture = await controlledUi(context, baseURL!);
  await visit(page);
  await fields(page);
  fixture.dropPreparationLocally(true);
  await page.getByRole('button', { name: 'Prepare Exact Request' }).click();
  await expect(page.locator('#saved-request')).toContainText('prepared');
  await expect(
    page.locator('.toast').filter({
      hasText: 'Connection Ended Before the Result',
    }),
  ).toContainText('now prepared');
  await expect(
    page.getByRole('button', { name: 'Continue Saved Request', exact: true }),
  ).toBeVisible();
  // Recovery only re-read state: the preparation was sent exactly once.
  expect(
    fixture.requests.filter(
      (r) => r.method === 'POST' && r.path.endsWith('/commands'),
    ),
  ).toHaveLength(1);
});

test('T03/T14 a vault balance outage keeps proposals and preparation usable', async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(starter !== 'treasury', 'Vault balances exist only in Treasury');
  const fixture = await controlledUi(context, baseURL!);
  fixture.balancesUnavailableLocally(true);
  await visit(page);
  await expect(
    page.getByText('Balances are temporarily unavailable', { exact: false }),
  ).toBeVisible();
  await fields(page);
  await expect(
    page.getByRole('button', { name: 'Prepare Exact Request' }),
  ).toBeEnabled();
  fixture.balancesUnavailableLocally(false);
  await page.getByRole('button', { name: 'Refresh Existing State' }).click();
  await expect(
    page.getByText('Balances are temporarily unavailable', { exact: false }),
  ).toHaveCount(0);
});

test('T03/T14 an upstream-ended staff session returns to sign-in instead of stopping status refresh', async ({
  page,
  context,
  baseURL,
}) => {
  const fixture = await controlledUi(context, baseURL!);
  await page.clock.install();
  await visit(page);
  fixture.endSessionLocally();
  await page.clock.runFor(5100);
  await expect(
    page.getByRole('heading', {
      name: 'Sign In to Your Staff Application',
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText('Your session ended. Sign in again.').first(),
  ).toBeVisible();
  await expect(page.getByText('Status Refresh Stopped')).toHaveCount(0);
  expect(fixture.requests.filter((r) => r.method === 'POST')).toEqual([]);
});

async function createResourceForm(page: Page) {
  await page
    .getByRole('button', { name: 'Load Setup and Permissions' })
    .click();
  await page
    .getByLabel('Safe Name', { exact: true })
    .fill('Controlled Demo Safe');
  await page
    .getByLabel('Canonical Owner Staff IDs')
    .fill(
      'stf_C1d2E3f4G5h6J7k8L9n0P1, stf_D1e2F3g4H5j6K7m8N9p0Q1, stf_E1f2G3h4J5k6L7m8N9q0R1',
    );
  await page.getByLabel('Required Owner Signatures', { exact: true }).fill('1');
}
test('RS08-RS15 controlled resource journal UX separates reservation, fresh proof, assignment and readiness', async ({
  page,
  context,
  baseURL,
}) => {
  const fixture = await controlledUi(context, baseURL!);
  await visit(page);
  await createResourceForm(page);
  const save = page.getByRole('button', {
    name: 'Save Exact Request',
    exact: true,
  });
  await expectButtonStates(save);
  await save.click();
  const journal = page.locator('#saved-ledger-request');
  await expect(journal).toBeFocused();
  expect((await journal.boundingBox())!.y).toBeGreaterThan(
    (await page.locator('#ledger-setup').boundingBox())!.y,
  );
  let writes = fixture.requests.filter((r) => r.method === 'POST').length;
  await page.getByRole('button', { name: 'Start Guided Tour' }).click();
  await page
    .getByRole('button', { name: 'Try This Step', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Reserve This Request', exact: true }),
  ).toBeFocused();
  expect(fixture.requests.filter((r) => r.method === 'POST')).toHaveLength(
    writes,
  );
  await page.getByRole('button', { name: 'End Tour', exact: true }).click();
  await page
    .getByRole('button', { name: 'Reserve This Request', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Request Fresh Authorization', exact: true })
    .click();
  await expect(journal).toBeFocused();
  await expect(
    page.getByRole('button', { name: 'Continue to Provider', exact: true }),
  ).toBeVisible();
  await checkpoint(page, 'controlled-resource-exact-authorization');
  // A deliberate local transition tests rendering only. Real signed confidential callbacks are tested in HTTP/PG.
  fixture.authorizeLocally();
  await page.getByRole('button', { name: 'Refresh Existing State' }).click();
  await page
    .getByRole('button', {
      name: 'Continue the Authorized Request',
      exact: true,
    })
    .click();
  await expect(journal).toContainText('Local acceptance does not prove');
  await expect(
    page.locator('.toast').filter({ hasText: 'Local Request Accepted' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Sign Out and Resume After Assignment' }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'View Receipt Details', exact: true })
    .click();
  const modal = page.getByRole('dialog', { name: 'Saved Operation Details' });
  await expect(modal).toContainText('accepted');
  await modal.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'View Receipt Details', exact: true }),
  ).toBeFocused();
  await checkpoint(page, 'controlled-resource-assignment-required');
  fixture.ledgerAssignedLocally();
  await page.getByRole('button', { name: 'Refresh Existing State' }).click();
  await page
    .getByRole('button', {
      name: 'Read Assigned Resource Lifecycle',
      exact: true,
    })
    .click();
  await expect(journal).toContainText('state: active');
  await expect(
    page
      .locator('.toast')
      .filter({ hasText: 'Assigned Resource State Verified' }),
  ).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await checkpoint(page, 'controlled-resource-active');
  writes = fixture.requests.filter((r) => r.method === 'POST').length;
  await page.reload();
  await expect(journal).toContainText('state: active');
  expect(fixture.requests.filter((r) => r.method === 'POST')).toHaveLength(
    writes,
  );
});

test('RS09/RS12 controlled resource mobile errors retain inputs and exact unknown/approval states never replay', async ({
  page,
  context,
  baseURL,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const fixture = await controlledUi(context, baseURL!);
  await visit(page);
  await createResourceForm(page);
  await page.getByLabel('Canonical Owner Staff IDs').fill('invalid');
  await page
    .getByRole('button', { name: 'Save Exact Request', exact: true })
    .click();
  await expect(
    page.locator('.toast').filter({ hasText: 'Check the Resource Request' }),
  ).toBeVisible();
  await expect(page.getByLabel('Safe Name', { exact: true })).toHaveValue(
    'Controlled Demo Safe',
  );
  await page
    .getByLabel('Canonical Owner Staff IDs')
    .fill(
      'stf_C1d2E3f4G5h6J7k8L9n0P1, stf_D1e2F3g4H5j6K7m8N9p0Q1, stf_E1f2G3h4J5k6L7m8N9q0R1',
    );
  await page.getByLabel('Required Owner Signatures', { exact: true }).fill('1');
  await page
    .getByRole('button', { name: 'Save Exact Request', exact: true })
    .click();
  fixture.failReservation(true);
  await page
    .getByRole('button', { name: 'Reserve This Request', exact: true })
    .click();
  const failure = page
    .locator('.toast')
    .filter({ hasText: 'Request Could Not Complete' });
  await expect(failure).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Recover the Same Reservation' }),
  ).toBeVisible();
  let writes = fixture.requests.filter((r) => r.method === 'POST').length;
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Recover the Same Reservation' }),
  ).toBeVisible();
  expect(fixture.requests.filter((r) => r.method === 'POST')).toHaveLength(
    writes,
  );
  fixture.failReservation(false);
  await page
    .getByRole('button', { name: 'Recover the Same Reservation' })
    .click();
  fixture.ledgerHeldLocally();
  await page.getByRole('button', { name: 'Refresh Existing State' }).click();
  await expect(page.locator('#saved-ledger-request')).toContainText(
    'Wait for the authorized Console quorum',
  );
  writes = fixture.requests.filter((r) => r.method === 'POST').length;
  fixture.ledgerReadyLocally();
  await page.getByRole('button', { name: 'Refresh Exact Receipt' }).click();
  await expect(
    page.getByRole('button', { name: 'Use This Ready Approval Version' }),
  ).toBeVisible();
  expect(fixture.requests.filter((r) => r.method === 'POST')).toHaveLength(
    writes,
  );
  await page
    .getByRole('button', { name: 'Use This Ready Approval Version' })
    .click();
  await expect(
    page.getByRole('button', {
      name: 'Request Fresh Authorization',
      exact: true,
    }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await checkpoint(page, 'controlled-resource-mobile-ready-approval');
});

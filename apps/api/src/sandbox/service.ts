import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import type { Request } from 'express';
import { z } from 'zod';
import { XKOVAApiError } from '@xkova/sdk';
import {
  createXKOVAWorkforceCsrfToken,
  verifyXKOVAWorkforceCsrfToken,
  readXKOVAWorkforceCookie,
  readXKOVAWorkforceCallbackFlow,
  serializeXKOVAWorkforceSessionCookie,
  serializeXKOVAWorkforceFlowCookie,
  serializeClearedXKOVAWorkforceCookie,
  xkovaWorkforceFlowCookieName,
  type XKOVAWorkforceActionGrant,
  type XKOVAWorkforceActionChallenge,
} from '@xkova/sdk/workforce-bff';
import { signingReview, type SigningReview } from '@starter/contracts';
import {
  createWorkforceAuth,
  type WorkforceAuthority,
} from '../auth/workforce.js';
import { createOidcAdapter } from '../auth/oidc.js';
import { createWorkforceStores } from '../persistence/workforce-stores.js';
import { HelperStore } from '../persistence/helper-store.js';
import { RecordCipher } from '../persistence/cipher.js';
import type { WorkforceRuntimeSettings } from './config.js';
import {
  productCommand,
  workforceProduct,
  type BoundWorkforce,
  type ProductCommand,
  type SignatureTarget,
} from './product.js';

import { isLedgerCreation } from './ledger.js';
import type { LedgerCommand } from '@starter/contracts';
import { WorkforceRequestJournal } from './request-journal.js';
import {
  canonicalJson,
  immortal,
  HumanActionRequired,
  StaffWalletProvisioningPending,
  ExistingWorkUnresolved,
  type Spec,
  type Work,
  type FinancialFence,
  type TokenAdminBinding,
} from './work-state.js';
export {
  HumanActionRequired,
  StaffWalletProvisioningPending,
  ExistingWorkUnresolved,
} from './work-state.js';

type Review = {
  owner: string;
  target: SignatureTarget;
  data: SigningReview;
  expiresAt: number;
  admissionWorkRef: string;
};
const decimalUint = z
  .union([z.string(), z.number().int().nonnegative()])
  .transform(String)
  .pipe(z.string().regex(/^(0|[1-9][0-9]*)$/));
const safeMessage = z
  .object({
    to: z.string(),
    value: decimalUint,
    data: z.string(),
    operation: z
      .union([z.literal(0), z.literal(1), z.literal('0'), z.literal('1')])
      .transform((value): 0 | 1 => (value === 1 || value === '1' ? 1 : 0)),
    safeTxGas: decimalUint,
    baseGas: decimalUint,
    gasPrice: decimalUint,
    gasToken: z.string(),
    refundReceiver: z.string(),
    nonce: decimalUint,
  })
  .strict();
const launchSchema = z
  .object({
    hosted_action_id: z.uuid(),
    launch_url: z.url(),
    expires_at: z.iso.datetime(),
  })
  .strict();
const savedLaunch = z.object({
  kind: z.literal('hosted'),
  hostedActionId: z.uuid(),
});
type Flow = {
  expiresAt: number;
  workRef: string;
  sessionRef: string;
  owner: string;
  state: string;
  verifier: string;
  challenge: XKOVAWorkforceActionChallenge;
  authorizationToken: string;
  status: 'pending' | 'started' | 'completed';
  codeHash?: string;
};
function isFenceContinuation(spec: Spec, fence: FinancialFence) {
  return (
    spec.kind === 'product' &&
    spec.command.kind === 'execute-transfer' &&
    fence.continuation?.kind === 'treasury_transfer' &&
    fence.continuation.id === spec.command.transferId
  );
}
const digest = (v: string) => createHash('sha256').update(v).digest('hex');
const opaque = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const uuid = z.uuid();
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const staffWalletId = z.string().regex(/^mpc_[A-Za-z0-9]{22}$/);
const pendingProvisioning = z
  .object({ retry_after_seconds: z.literal(1) })
  .strict();
const fresh = () => randomBytes(32).toString('base64url');

/** Opaque retry cookie only; the actual callback/code stays encrypted and server-side. */
export class LoginRecoveryPending extends ConflictException {
  constructor(readonly cookie: string) {
    super('Sign-in completion is pending. Retry the same saved callback.');
  }
}
/**
 * Genuine sandbox workforce composition. The encrypted journal owns immutable requests, grants,
 * one-use provider exchanges and exact signing reviews. It never caches an admission payload or
 * turns login, a fresh grant, quorum or a submitted transaction into settlement.
 */
export class SandboxWorkforceService {
  private journal!: WorkforceRequestJournal;
  private auth!: Awaited<ReturnType<typeof createWorkforceAuth>>;
  private readonly work: HelperStore<Work>;
  private readonly reviews: HelperStore<Review>;
  private readonly enrollments: HelperStore<never>;
  private readonly flows: HelperStore<Flow>;
  private readonly loginFlows: HelperStore<{ expiresAt: number }>;
  private readonly loginCallbacks: HelperStore<{
    expiresAt: number;
    callbackUrl: string;
  }>;
  private readonly loginReturns: HelperStore<{
    expiresAt: number;
    workRef: string;
  }>;
  private readonly financialFences: HelperStore<FinancialFence>;
  private readonly product;
  private readonly tokenAdmins: HelperStore<TokenAdminBinding>;
  private readonly cookieName: string;
  constructor(
    readonly settings: WorkforceRuntimeSettings,
    private readonly pool: Pool,
    private readonly fetchImpl?: typeof fetch,
  ) {
    const cipher = new RecordCipher(
      'current',
      new Map([['current', settings.encryptionKey]]),
    );
    const namespace = `${settings.starter}:workforce:${settings.provider.applicationId}`;
    this.work = new HelperStore(pool, `${namespace}:work`, cipher);
    this.loginReturns = new HelperStore(
      pool,
      `${namespace}:login-returns`,
      cipher,
    );
    this.reviews = new HelperStore(pool, `${namespace}:reviews`, cipher);
    this.enrollments = new HelperStore(pool, `${namespace}:enrollment`, cipher);
    this.flows = new HelperStore(pool, `${namespace}:action-flows`, cipher);
    this.loginFlows = new HelperStore(pool, `${namespace}:login-flows`, cipher);
    this.loginCallbacks = new HelperStore(
      pool,
      `${namespace}:login-callbacks`,
      cipher,
    );
    // Shared across application/provider registrations in this same dedicated starter workspace.
    this.financialFences = new HelperStore(
      pool,
      `${settings.starter}:workforce:${settings.provider.tenantId}:${settings.provider.workspaceId}:financial-fences`,
      cipher,
    );
    this.tokenAdmins = new HelperStore(
      pool,
      `${settings.starter}:workforce:${settings.provider.tenantId}:${settings.provider.workspaceId}:token-admin:v1`,
      cipher,
    );
    this.product = workforceProduct(settings, async (tokenId) =>
      this.tokenAdmins.get(tokenId),
    );
    this.cookieName = `__Host-${settings.starter}-${settings.provider.applicationId.replaceAll('-', '')}-workforce`;
  }
  /** Reads configuration/discovery only. No application registration, wallet or product is created. */
  async initialize() {
    const p = this.settings.provider;
    const cipher = new RecordCipher(
      'current',
      new Map([['current', this.settings.encryptionKey]]),
    );
    this.auth = await createWorkforceAuth({
      pins: {
        baseUrl: this.settings.apiUrl,
        apiKey: p.apiKey,
        workforceKey: p.workforceKey,
        applicationId: p.applicationId,
        tenantId: p.tenantId,
        workspaceId: p.workspaceId,
        providerNamespace: p.providerNamespace,
      },
      oidc: {
        issuer: p.issuer,
        clientId: p.clientId,
        clientSecret: p.clientSecret,
        jwksUri: p.jwksUri,
        callback: this.callback('login'),
        maxAuthAgeSeconds: 300,
      },
      stores: createWorkforceStores(this.pool, cipher, p.applicationId),
      apiFetch: this.fetchImpl,
      oidcFetch: this.fetchImpl
        ? (url, options) =>
            this.fetchImpl!(url, {
              ...options,
              body:
                options.body instanceof Uint8Array
                  ? new Uint8Array(options.body).buffer
                  : options.body,
            })
        : undefined,
    });
    this.journal = new WorkforceRequestJournal(
      this.settings,
      this.work,
      this.financialFences,
      this.tokenAdmins,
      {
        bound: (reference, grant, work) => this.bound(reference, grant, work),
        owner: this.owner.bind(this),
        prepare: this.prepare.bind(this),
        ownedWork: this.ownedWork.bind(this),
        readWork: this.readWork.bind(this),
        auth: this.auth,
      },
    );
  }
  private callback(kind: 'login' | 'action') {
    if (this.settings.provider.callbackMode === 'shared')
      return `${this.settings.origin}/api/auth/${this.settings.provider.provider}/callback`;
    return `${this.settings.origin}/api/workforce/${kind}/callback`;
  }
  private assertCallback(url: string, kind: 'login' | 'action') {
    const callback = new URL(url);
    if (
      url.length > 16384 ||
      callback.origin + callback.pathname !== this.callback(kind)
    )
      throw new BadRequestException('Workforce callback binding rejected');
  }
  private prefix(kind: 'login' | 'action') {
    return `__Host-${this.settings.starter}-${this.settings.provider.applicationId.replaceAll('-', '')}-workforce-${kind}`;
  }
  reference(cookie: string | null | undefined) {
    return readXKOVAWorkforceCookie(cookie ?? null, this.cookieName);
  }
  private async bound<T>(
    reference: string,
    grant: XKOVAWorkforceActionGrant | undefined,
    work: (v: WorkforceAuthority) => Promise<T>,
  ) {
    return this.auth.withResources(reference, grant, work);
  }
  private owner(bound: WorkforceAuthority) {
    const s = bound.session.material.session;
    return digest(
      canonicalJson([
        s.application_id,
        s.tenant_id,
        s.workspace_id,
        s.staff_id,
        s.person_id,
        s.provider_namespace,
        s.provider_subject,
      ]),
    );
  }
  /** Resolves the real remote human first, then checks a session-bound CSRF token for HTTP writes. */
  async requireRequest(request: Request, write = false) {
    const reference = this.reference(request.headers.cookie);
    if (!reference || !(await this.auth.session(reference)))
      throw new UnauthorizedException('Sign in to the staff application');
    if (
      write &&
      !verifyXKOVAWorkforceCsrfToken({
        token: request.get('X-Workforce-CSRF') ?? '',
        sessionReference: reference,
        secret: this.settings.csrfSecret,
      })
    )
      throw new ForbiddenException('Refresh this application before retrying');
    return reference;
  }
  async session(cookie: string | undefined) {
    const reference = this.reference(cookie);
    const session = reference ? await this.auth.session(reference) : null;
    return session
      ? {
          ...session,
          csrf: createXKOVAWorkforceCsrfToken({
            sessionReference: reference!,
            secret: this.settings.csrfSecret,
          }),
        }
      : null;
  }
  async beginLogin(cookie: string | undefined, returnWork?: string) {
    if (await this.session(cookie))
      throw new ConflictException('Sign out before changing staff identity');
    const start = await this.auth.begin();
    if (this.settings.provider.callbackMode === 'shared')
      await this.loginFlows.put(digest(start.state), {
        expiresAt: Date.parse(start.expiresAt),
      });
    if (returnWork)
      await this.loginReturns.put(digest(start.state), {
        expiresAt: Date.now() + 300000,
        workRef: uuid.parse(returnWork),
      });
    return {
      url: start.url,
      cookie: serializeXKOVAWorkforceFlowCookie({
        cookieName: xkovaWorkforceFlowCookieName(
          this.prefix('login'),
          start.state,
        ),
        reference: start.state,
      }),
    };
  }
  /**
   * Classifies only the fixed shared callback using genuine purpose cookies and
   * exactly one encrypted initiating record. A URI/query never grants member or
   * staff authority; normal workforce completion keeps all proof/session checks.
   * @throws BadRequestException before provider exchange for missing or conflicting bindings.
   */
  async sharedCallbackPurpose(
    provider: string,
    url: string,
    cookie: string | undefined,
  ) {
    if (
      this.settings.provider.callbackMode !== 'shared' ||
      provider !== this.settings.provider.provider
    )
      throw new BadRequestException(
        'Shared workforce callback is not configured',
      );
    this.assertCallback(url, 'login');
    const login = readXKOVAWorkforceCallbackFlow({
      callbackUrl: url,
      cookieHeader: cookie ?? null,
      cookiePrefix: this.prefix('login'),
    });
    const action = readXKOVAWorkforceCallbackFlow({
      callbackUrl: url,
      cookieHeader: cookie ?? null,
      cookiePrefix: this.prefix('action'),
    });
    if ((!login && !action) || (login && action))
      throw new BadRequestException('Workforce callback purpose rejected');
    const state = (login ?? action)!.state;
    const [loginRecord, actionRecord] = await Promise.all([
      this.loginFlows.get(digest(state)),
      this.flows.get(digest(state)),
    ]);
    if (
      !!loginRecord === !!actionRecord ||
      (loginRecord && !login) ||
      (actionRecord && !action)
    )
      throw new BadRequestException('Workforce callback purpose rejected');
    return actionRecord ? ('action' as const) : ('login' as const);
  }
  async completeLogin(url: string, cookie: string | undefined) {
    this.assertCallback(url, 'login');
    const flow = readXKOVAWorkforceCallbackFlow({
      callbackUrl: url,
      cookieHeader: cookie ?? null,
      cookiePrefix: this.prefix('login'),
    });
    if (!flow)
      throw new UnauthorizedException(
        'The initiating login flow is unavailable',
      );
    const key = digest(flow.state);
    await this.loginCallbacks.runExclusive(key, async () => {
      const stored = await this.loginCallbacks.get(key);
      if (stored && stored.callbackUrl !== url)
        throw new ForbiddenException('The saved sign-in response changed');
      if (!stored)
        await this.loginCallbacks.put(key, {
          callbackUrl: url,
          expiresAt: Date.now() + 300_000,
        });
    });
    try {
      const result = await this.auth.complete(url, flow.state);
      const wanted = await this.loginReturns.get(key);
      let returnWork: string | undefined;
      if (wanted) {
        const saved = await this.work.get(wanted.workRef);
        const owner = await this.bound(result.reference, undefined, (v) =>
          Promise.resolve(this.owner(v)),
        );
        if (saved?.owner === owner) returnWork = wanted.workRef;
      }
      return {
        returnWork,
        cookies: [
          serializeXKOVAWorkforceSessionCookie({
            cookieName: this.cookieName,
            reference: result.reference,
            maxAgeSeconds: Math.max(
              1,
              Math.min(
                3600,
                Math.floor(
                  (Date.parse(result.session.expiresAt) - Date.now()) / 1000,
                ),
              ),
            ),
          }),
          serializeClearedXKOVAWorkforceCookie(flow.cookieName),
          serializeClearedXKOVAWorkforceCookie(`${this.prefix('login')}-retry`),
        ],
      };
    } catch {
      throw new LoginRecoveryPending(
        serializeXKOVAWorkforceFlowCookie({
          cookieName: `${this.prefix('login')}-retry`,
          reference: flow.state,
        }),
      );
    }
  }
  async retryLogin(cookie: string | undefined) {
    const state = readXKOVAWorkforceCookie(
      cookie ?? null,
      `${this.prefix('login')}-retry`,
    );
    const record = state ? await this.loginCallbacks.get(digest(state)) : null;
    if (!record)
      throw new UnauthorizedException('The saved sign-in callback expired');
    return this.completeLogin(record.callbackUrl, cookie);
  }
  async logout(reference: string) {
    await this.auth.logout(reference);
    return serializeClearedXKOVAWorkforceCookie(this.cookieName);
  }
  /** XKOVA ended this staff session upstream: refuse it locally and return the cleared cookie. */
  async endSession(cookie: string | undefined) {
    const reference = this.reference(cookie);
    if (!reference) return undefined;
    await this.auth.endLocally(reference);
    return serializeClearedXKOVAWorkforceCookie(this.cookieName);
  }
  async snapshot(reference: string) {
    return this.bound(reference, undefined, async (bound) => ({
      workspace: await this.product.snapshot(bound),
      wallets:
        (await bound.resources.wallets.list()).data?.map((w) => {
          if (w.staff_id !== bound.session.material.session.staff_id)
            throw new ForbiddenException('Wallet ownership rejected');
          return {
            id: w.id,
            address: w.address,
            state: w.state,
            providerResolution: w.provider_resolution,
          };
        }) ?? [],
    }));
  }
  private async ownedWork(reference: string, workRef: string) {
    uuid.parse(workRef);
    const record = await this.work.get(workRef);
    if (
      !record ||
      record.owner !==
        (await this.bound(reference, undefined, async (v) => this.owner(v)))
    )
      throw new ForbiddenException(
        'This saved request is unavailable to the signed-in staff member',
      );
    return record;
  }
  async readWork(reference: string, workRef: string) {
    let record = await this.ownedWork(reference, workRef);
    const currentSessionId = record.ledger
      ? await this.bound(reference, undefined, (v) =>
          Promise.resolve(v.session.material.session.session_id),
        )
      : undefined;
    const ledger = record.ledger;
    // Present the existing command or reservation for a new review. The
    // original work reference and idempotency key remain the dispatch boundary.
    const reviewExpired =
      record.actionReview !== undefined &&
      Date.parse(record.actionReview.expires_at) <= Date.now();
    const needsFreshReview =
      record.state === 'authorization_required' &&
      ((record.spec.kind === 'product' && reviewExpired) ||
        ((ledger?.phase === 'reserved' || ledger?.phase === 'held') &&
          (ledger.mutationSessionId !== currentSessionId || reviewExpired)));
    if (
      !needsFreshReview &&
      record.state === 'authorization_required' &&
      record.locator &&
      !record.actionReview
    ) {
      // Read the exact review upstream with no lock held, then lock only to compare-and-write it, so a
      // concurrent perform or callback checkpoint is never overwritten by this older observation.
      const observed = record;
      const actionReview = await this.auth.inspectAction(
        reference,
        observed.locator!,
      );
      record = await this.work.runExclusive(workRef, async () => {
        const latest = await this.work.get(workRef);
        if (!latest || canonicalJson(latest) !== canonicalJson(observed))
          return latest ?? observed;
        const next = { ...observed, actionReview };
        await this.work.replace(workRef, next);
        return next;
      });
    }
    return {
      reference: workRef,
      state: needsFreshReview ? 'prepared' : record.state,
      kind: record.spec.kind,
      ...(record.recoverDraft ? { recoverDraft: true } : {}),
      request:
        record.spec.kind === 'product' || record.spec.kind === 'ledger'
          ? record.spec.command
          : record.spec.kind === 'register-wallet'
            ? {
                hostedActionId: record.spec.hostedActionId,
              }
            : record.spec.kind === 'admission' ||
                record.spec.kind === 'signature'
              ? { reviewRef: record.spec.reviewRef }
              : undefined,
      action:
        !needsFreshReview && record.actionReview
          ? {
              operation: record.actionReview.operation,
              digest: record.actionReview.review_digest,
              expiresAt: record.actionReview.expires_at,
            }
          : undefined,
      result: record.result,
      ...(record.ledger
        ? {
            ledger: {
              phase: record.ledger.phase,
              requestId: record.ledger.requestId,
              reservedResourceId:
                record.ledger.view?.identity.reservedResourceId ?? undefined,
              operationId:
                record.ledger.view?.identity.operationId ?? undefined,
              receipt: record.ledger.view?.summary,
              approval: record.ledger.view?.approvalPin
                ? {
                    ...record.ledger.view.approvalPin,
                    state: record.ledger.view.summary.approvalState,
                  }
                : undefined,
              reviewedApprovalVersion: record.ledger.reviewedApprovalVersion,
              requiresFreshLogin:
                isLedgerCreation(
                  (record.spec as { kind: 'ledger'; command: LedgerCommand })
                    .command,
                ) &&
                currentSessionId === record.ledger.mutationSessionId &&
                record.ledger.phase !== 'resource_ready',
              lifecycle: record.ledger.lifecycle,
              lastReadAt: record.ledger.lastReadAt,
            },
          }
        : {}),
    };
  }
  private async prepare(reference: string, workRef: string, spec: Spec) {
    uuid.parse(workRef);
    const owner = await this.bound(reference, undefined, async (v) =>
      this.owner(v),
    );
    await this.work.runExclusive(workRef, async () => {
      const existing = await this.work.get(workRef);
      if (existing) {
        if (
          existing.owner !== owner ||
          canonicalJson(existing.spec) !== canonicalJson(spec)
        )
          throw new ConflictException(
            'A saved request reference cannot change its input',
          );
        return;
      }
      await this.work.put(workRef, {
        owner,
        spec,
        key: workRef,
        state: 'prepared',
        expiresAt: immortal,
      });
    });
    return this.readWork(reference, workRef);
  }
  async prepareProduct(reference: string, workRef: string, value: unknown) {
    const command = productCommand.parse(value);
    const resolved = await this.bound(reference, undefined, async (v) => ({
      key: await this.product.fence(v, command),
      owner: this.owner(v),
    }));
    const existing = await this.financialFences.get(resolved.key);
    if (
      existing &&
      existing.workRef !== workRef &&
      !isFenceContinuation({ kind: 'product', command }, existing)
    )
      throw new ExistingWorkUnresolved(
        existing.owner === resolved.owner ? existing.workRef : undefined,
      );
    return this.prepare(reference, workRef, { kind: 'product', command });
  }
  private async clearOwnFence(key: string, workRef: string) {
    const value = await this.financialFences.get(key);
    if (value?.workRef === workRef) await this.financialFences.delete(key);
  }
  /** Reads current exact delegations/grants; see the focused request journal for creation/governance. */
  ledgerSetup(reference: string) {
    return this.journal.ledgerSetup(reference);
  }
  /** Saves validated material before any reservation or mutation. */
  prepareLedger(reference: string, workRef: string, value: unknown) {
    return this.journal.prepareLedger(reference, workRef, value);
  }
  /** Explicit same-key reservation recovery; no underlying business replay. */
  reserveLedger(reference: string, workRef: string) {
    return this.journal.reserveLedger(reference, workRef);
  }
  /** Read-only upstream receipt reconciliation. */
  refreshLedgerReceipt(reference: string, workRef: string) {
    return this.journal.refreshLedgerReceipt(reference, workRef);
  }
  /** Records deliberate review of the current immutable requirement/ready version. */
  reviewLedgerApproval(reference: string, workRef: string, value: unknown) {
    return this.journal.reviewLedgerApproval(reference, workRef, value);
  }
  private performLedger(reference: string, workRef: string) {
    return this.journal.performLedger(reference, workRef);
  }
  /** Requires explicit result assignment and a new login for created resources. */
  ledgerLifecycle(reference: string, workRef: string) {
    return this.journal.ledgerLifecycle(reference, workRef);
  }

  /** A first reservation needs an empty own-wallet list; Finish pins the exact resolved pending row. */
  private async enrollmentWallet(bound: BoundWorkforce) {
    const wallets = (await bound.resources.wallets.list()).data;
    if (!Array.isArray(wallets) || wallets.length > 1)
      throw new ConflictException(
        'The existing wallet requires reconciliation',
      );
    const wallet = wallets[0];
    if (!wallet) return undefined;
    if (
      wallet.staff_id !== bound.session.material.session.staff_id ||
      !staffWalletId.safeParse(wallet.id).success
    )
      throw new ForbiddenException('Wallet ownership rejected');
    if (wallet.state === 'active')
      throw new ConflictException(
        'This staff member already has a canonical wallet',
      );
    if (
      wallet.state !== 'pending_provisioning' ||
      wallet.provider_resolution !== 'resolved' ||
      !address.nullable().safeParse(wallet.address).success
    )
      throw new ConflictException(
        'Read the existing wallet until it is ready to finish setup',
      );
    return {
      id: wallet.id,
      // Provider resolution precedes proof of possession; the public address can still be null.
      address: wallet.address?.toLowerCase() ?? null,
    };
  }

  async prepareEnrollment(reference: string, workRef: string) {
    const wallet = await this.bound(reference, undefined, (bound) =>
      this.enrollmentWallet(bound),
    );
    return this.prepare(reference, workRef, {
      kind: 'provision-wallet',
      ...(wallet ? { wallet } : {}),
    });
  }
  async prepareRegistration(
    reference: string,
    workRef: string,
    hostedWorkRef: string,
  ) {
    const hostedActionId = await this.signedHostedWork(
      reference,
      hostedWorkRef,
      'provision-wallet',
    );
    return this.prepare(reference, workRef, {
      kind: 'register-wallet',
      hostedActionId,
    });
  }

  async hostedStatus(reference: string, workRef: string) {
    const work = await this.ownedWork(reference, workRef);
    if (work.spec.kind !== 'provision-wallet' && work.spec.kind !== 'admission')
      throw new ForbiddenException('Expected a hosted wallet request');
    const result = savedLaunch.parse(work.result);
    return this.bound(reference, undefined, (bound) =>
      bound.resources.wallets.hostedStatus(result.hostedActionId),
    );
  }

  private async signedHostedWork(
    reference: string,
    workRef: string,
    kind: 'provision-wallet' | 'admission',
  ) {
    const work = await this.ownedWork(reference, workRef);
    if (work.spec.kind !== kind || work.state !== 'completed')
      throw new ForbiddenException(
        'Expected an owned, issued hosted wallet request',
      );
    const result = savedLaunch.parse(work.result);
    if ((await this.hostedStatus(reference, workRef)).status !== 'signed')
      throw new ConflictException(
        'Read the existing hosted request before continuing',
      );
    return result.hostedActionId;
  }

  async prepareReview(reference: string, target: SignatureTarget) {
    const data = await this.bound(reference, undefined, async (v) => ({
      owner: this.owner(v),
      review: await this.product.review(v, target),
    }));
    const reviewRef = randomUUID(),
      workRef = randomUUID(),
      expiresAt = Date.now() + 600_000;
    const { tokenId: _tokenId, ...safeReview } = data.review;
    const review = signingReview.parse({
      ...safeReview,
      reference: reviewRef,
      expiresAt: new Date(expiresAt).toISOString(),
    });
    await this.reviews.put(reviewRef, {
      owner: data.owner,
      target,
      data: review,
      expiresAt,
      admissionWorkRef: workRef,
    });
    await this.prepare(reference, workRef, { kind: 'admission', reviewRef });
    return review;
  }
  private async review(reference: string, reviewRef: string) {
    const saved = await this.reviews.get(uuid.parse(reviewRef));
    const current = await this.bound(reference, undefined, async (v) => ({
      owner: this.owner(v),
      review: saved ? await this.product.review(v, saved.target) : null,
    }));
    if (
      !saved ||
      saved.owner !== current.owner ||
      !current.review ||
      current.review.digest !== saved.data.digest ||
      current.review.nonce !== saved.data.nonce ||
      current.review.walletAddress.toLowerCase() !==
        saved.data.walletAddress.toLowerCase() ||
      canonicalJson(current.review.typedData) !==
        canonicalJson(saved.data.typedData)
    )
      throw new ConflictException(
        'This signing review expired or changed. Reload the existing proposal.',
      );
    return saved;
  }
  async readReview(reference: string, reviewRef: string) {
    return (await this.review(reference, reviewRef)).data;
  }
  async admission(reference: string, reviewRef: string) {
    return this.reviews.runExclusive(reviewRef, async () => {
      let saved = await this.review(reference, reviewRef);
      const current = await this.ownedWork(reference, saved.admissionWorkRef);
      if (current.state === 'completed') {
        const { status } = await this.hostedStatus(
          reference,
          saved.admissionWorkRef,
        );
        if (status !== 'cancelled' && status !== 'expired')
          return {
            kind: 'hosted-status',
            workReference: saved.admissionWorkRef,
            status,
          };
        const workRef = randomUUID();
        await this.prepare(reference, workRef, {
          kind: 'admission',
          reviewRef,
        });
        saved = { ...saved, admissionWorkRef: workRef };
        await this.reviews.replace(reviewRef, saved);
      }
      return this.perform(reference, saved.admissionWorkRef);
    });
  }

  async prepareSignature(
    reference: string,
    workRef: string,
    hostedWorkRef: string,
  ) {
    const hostedActionId = await this.signedHostedWork(
      reference,
      hostedWorkRef,
      'admission',
    );
    const work = await this.ownedWork(reference, hostedWorkRef);
    if (work.spec.kind !== 'admission')
      throw new ForbiddenException('Expected a signing request');
    await this.review(reference, work.spec.reviewRef);
    return this.prepare(reference, workRef, {
      kind: 'signature',
      reviewRef: work.spec.reviewRef,
      hostedActionId,
    });
  }
  /**
   * Explicitly recovers one saved transfer draft whose outcome is unknown (lost response, timeout or
   * restart while requesting). It replays the identical frozen body with the SAME retained
   * `Idempotency-Key`; XKOVA returns the existing draft for that key and body instead of drafting a
   * second transfer and reserving another Safe nonce. Never scheduled automatically and never offered
   * for execution, signing, wallet or token work. A 409 `idempotency_conflict` stops the saved request.
   * @throws ConflictException When the work is not an unresolved `draft-transfer`.
   */
  async recoverDraft(reference: string, workRef: string): Promise<unknown> {
    const work = await this.ownedWork(reference, workRef);
    if (
      work.spec.kind !== 'product' ||
      work.spec.command.kind !== 'draft-transfer'
    )
      throw new ConflictException(
        'Only a saved transfer draft can be recovered with its key',
      );
    return this.perform(reference, workRef, true);
  }
  /** Executes an explicit existing work record once; automatic financial retries are never scheduled. */
  async perform(
    reference: string,
    workRef: string,
    recover = false,
  ): Promise<unknown> {
    const work = await this.ownedWork(reference, workRef);
    if (work.spec.kind === 'ledger')
      return this.performLedger(reference, workRef);
    if (work.spec.kind === 'provision-wallet')
      return this.enrollments.runExclusive(
        `wallet-enrollment:${work.owner}`,
        () => this.performLocked(reference, workRef),
      );
    const fence =
      work.spec.kind === 'product'
        ? await this.bound(reference, undefined, (v) =>
            this.product.fence(
              v,
              (work.spec as { kind: 'product'; command: ProductCommand })
                .command,
            ),
          )
        : undefined;
    return fence
      ? this.financialFences.runExclusive(fence, () =>
          this.performLocked(reference, workRef, fence, recover),
        )
      : this.performLocked(reference, workRef);
  }
  private async performLocked(
    reference: string,
    workRef: string,
    fenceKey?: string,
    recover = false,
  ): Promise<unknown> {
    return this.work.runExclusive(workRef, async () => {
      let saved = await this.ownedWork(reference, workRef);
      if (saved.state === 'conflict')
        throw new ConflictException(
          'XKOVA refused this saved request key for different input. It is stopped and is not sent again.',
        );
      if (recover) {
        if (saved.state !== 'unknown' && saved.state !== 'requesting')
          throw new ConflictException(
            'Only an unresolved saved draft can be recovered',
          );
        // Same retained key and body. Persist the recovery marker before any upstream call.
        saved = { ...saved, state: 'prepared', recoverDraft: true };
        await this.work.replace(workRef, saved);
      } else if (saved.state === 'unknown' || saved.state === 'requesting')
        throw new ConflictException(
          saved.spec.kind === 'product' &&
            saved.spec.command.kind === 'draft-transfer'
            ? 'The prior outcome is unknown. Use Recover Saved Draft to replay it with the same key.'
            : 'The prior outcome is unknown. Read the existing resource before any recovery attempt.',
        );
      if (saved.state === 'completed') {
        if (
          (saved.spec.kind === 'admission' ||
            saved.spec.kind === 'provision-wallet') &&
          !savedLaunch.safeParse(saved.result).success
        )
          throw new ConflictException(
            'Read the saved wallet state before starting another request.',
          );
        return saved.result;
      }
      const sessionId = await this.bound(
        reference,
        undefined,
        async (v) => v.session.material.session.session_id,
      );
      const grant =
        saved.grant &&
        saved.grantSession === sessionId &&
        Date.parse(saved.grant.expires_at) > Date.now()
          ? saved.grant
          : undefined;
      let started = false;
      let firstProvisionStaffId: string | undefined;
      const beforeMutation = async () => {
        if (started) return;
        if (fenceKey) {
          const existing = await this.financialFences.get(fenceKey);
          if (
            existing &&
            existing.workRef !== workRef &&
            !isFenceContinuation(saved.spec, existing)
          )
            throw new ExistingWorkUnresolved(
              existing.owner === saved.owner ? existing.workRef : undefined,
            );
          if (!existing)
            await this.financialFences.put(fenceKey, {
              workRef,
              owner: saved.owner,
              expiresAt: immortal,
            });
        }
        saved = { ...saved, state: 'requesting', grant: undefined };
        await this.work.replace(workRef, saved);
        started = true;
      };
      try {
        const result = await this.bound(reference, grant, async (bound) => {
          const s = bound.session.material.session;
          const spec = saved.spec;
          if (spec.kind === 'ledger')
            throw new ConflictException('Use the reserved ledger workflow');
          if (spec.kind === 'product')
            return this.product.execute(
              bound,
              spec.command,
              saved.key,
              beforeMutation,
              { recoverDraft: saved.recoverDraft === true },
            );
          if (spec.kind === 'provision-wallet') {
            const wallet = await this.enrollmentWallet(bound);
            if (canonicalJson(wallet) !== canonicalJson(spec.wallet))
              throw new ConflictException(
                'The saved wallet enrollment baseline changed',
              );
            if (!wallet && grant) firstProvisionStaffId = s.staff_id;
          }
          await beforeMutation();
          if (spec.kind === 'provision-wallet') {
            const result = await bound.resources.wallets.provision({
              idempotencyKey: saved.key,
            });
            if (!grant)
              throw new ForbiddenException(
                'Fresh human wallet authorization was not established',
              );
            return {
              kind: 'hosted',
              workReference: workRef,
              ...launchSchema.parse(result),
            };
          }
          if (spec.kind === 'register-wallet') {
            const result = await bound.resources.wallets.register(
              { hosted_action_id: spec.hostedActionId },
              { idempotencyKey: saved.key },
            );
            if (result.staff_id !== s.staff_id || result.state !== 'active')
              throw new ForbiddenException(
                'Registered wallet binding rejected',
              );
            return {
              kind: 'wallet',
              id: result.id,
              state: result.state,
              address: result.address,
            };
          }
          const review = await this.review(reference, spec.reviewRef);
          if (spec.kind === 'signature')
            return bound.resources.wallets.completeHostedSignature(
              { hosted_action_id: spec.hostedActionId },
              { idempotencyKey: saved.key },
            );
          const request = {
            purpose:
              this.settings.starter === 'treasury'
                ? ('treasury' as const)
                : ('rwa_tokenization' as const),
            resource_type: review.data.resourceType,
            resource_id: review.data.resourceId,
            action: 'sign' as const,
            expected_safe_tx_hash: review.data.digest,
            expected_safe_nonce: review.data.nonce,
            ...(review.target.tokenId && { token_id: review.target.tokenId }),
            review: {
              domain: {
                chainId: z
                  .number()
                  .int()
                  .positive()
                  .parse(review.data.typedData.domain.chainId),
                verifyingContract:
                  review.data.typedData.domain.verifyingContract,
              },
              message: safeMessage.parse(review.data.typedData.message),
            },
          };
          const result = await bound.resources.wallets.signingBootstrap(
            request,
            { idempotencyKey: saved.key },
          );
          if (!grant)
            throw new ForbiddenException(
              'Fresh human wallet authorization was not established',
            );
          return {
            kind: 'hosted',
            workReference: workRef,
            ...launchSchema.parse(result),
          };
        });
        const launch = launchSchema.safeParse(
          typeof result === 'object' && result && 'launch_url' in result
            ? {
                hosted_action_id: result.hosted_action_id,
                launch_url: result.launch_url,
                expires_at: result.expires_at,
              }
            : undefined,
        );
        // Never persist the one-use URL or any signing material.
        const retained = launch.success
          ? { kind: 'hosted', hostedActionId: launch.data.hosted_action_id }
          : result;
        await this.work.replace(workRef, {
          ...saved,
          state: 'completed',
          result: retained,
          grant: undefined,
        });
        // A governance hold has no final product resource yet. Keep its fence until supported reconciliation.
        const held = z
          .object({ status: z.literal('pending_approval') })
          .passthrough()
          .safeParse(result).success;
        if (fenceKey && !held) await this.clearOwnFence(fenceKey, workRef);
        return result;
      } catch (error) {
        if (!started) {
          // A recovery that stopped before its upstream call stays unresolved, never "prepared".
          if (recover)
            await this.work.replace(workRef, { ...saved, state: 'unknown' });
          throw error;
        }
        if (
          error instanceof XKOVAApiError &&
          error.status === 409 &&
          error.code === 'idempotency_conflict'
        ) {
          // The key maps to different input upstream. Replaying can never succeed, so stop the work.
          // Releasing this application's fence is safe: the next draft still requires no open proposal.
          await this.work.replace(workRef, {
            ...saved,
            state: 'conflict',
            grant: undefined,
          });
          if (fenceKey) await this.clearOwnFence(fenceKey, workRef);
          throw error;
        }
        if (
          error instanceof XKOVAApiError &&
          error.code === 'human_authorization_required'
        ) {
          const locator = z
            .object({ authorization_token: opaque })
            .passthrough()
            .parse(error.details).authorization_token;
          await this.work.replace(workRef, {
            ...saved,
            state: 'authorization_required',
            locator,
            actionReview: undefined,
            grant: undefined,
          });
          if (fenceKey) await this.clearOwnFence(fenceKey, workRef);
          const review = await this.auth.inspectAction(reference, locator);
          await this.work.replace(workRef, {
            ...saved,
            state: 'authorization_required',
            locator,
            actionReview: review,
            grant: undefined,
          });
          throw new HumanActionRequired(workRef);
        }
        if (
          saved.spec.kind === 'provision-wallet' &&
          error instanceof XKOVAApiError &&
          error.status === 503 &&
          error.code === 'staff_mpc_provisioning_pending' &&
          pendingProvisioning.safeParse(error.details).success
        ) {
          // Fence the consumed phase before the fallible read. A failed write leaves
          // the earlier durable requesting checkpoint non-replayable as well.
          saved = {
            ...saved,
            state: 'unknown',
            grant: undefined,
            grantSession: undefined,
            locator: undefined,
            actionReview: undefined,
          };
          await this.work.replace(workRef, saved);
          if (!firstProvisionStaffId) throw error;
          const wallet = await this.bound(
            reference,
            undefined,
            async (bound) => {
              if (
                bound.session.material.session.staff_id !==
                firstProvisionStaffId
              )
                return undefined;
              const rows = (await bound.resources.wallets.list()).data;
              if (!Array.isArray(rows) || rows.length !== 1) return undefined;
              const candidate = rows[0]!;
              return candidate.staff_id === firstProvisionStaffId &&
                staffWalletId.safeParse(candidate.id).success &&
                candidate.state === 'pending_provisioning' &&
                ['pending', 'resolved'].includes(candidate.provider_resolution)
                ? candidate
                : undefined;
            },
          ).catch(() => undefined);
          if (!wallet) throw error;
          await this.work.replace(workRef, {
            ...saved,
            state: 'completed',
            result: {
              kind: 'provision-wallet',
              status: 'pending_provider',
              walletId: wallet.id,
            },
          });
          throw new StaffWalletProvisioningPending(workRef);
        }
        await this.work.replace(workRef, {
          ...saved,
          state:
            error instanceof XKOVAApiError && error.status < 500
              ? 'prepared'
              : 'unknown',
          grant: undefined,
        });
        if (fenceKey && error instanceof XKOVAApiError && error.status < 500)
          await this.clearOwnFence(fenceKey, workRef);
        throw error;
      }
    });
  }
  async beginAction(reference: string, workRef: string) {
    const saved = await this.ownedWork(reference, workRef);
    if (
      saved.state !== 'authorization_required' ||
      !saved.locator ||
      !saved.actionReview
    )
      throw new ConflictException(
        'Read the current exact authorization request first',
      );
    const p = this.settings.provider,
      policy = p.actionPolicy;
    if (!policy)
      throw new ConflictException(
        'This environment is not ready for qualified fresh authorization',
      );
    const challenge = await this.auth.beginAction(reference, saved.locator);
    if (
      challenge.max_auth_age_seconds !== policy.maxAuthAgeSeconds ||
      canonicalJson([...challenge.required_acr_values].sort()) !==
        canonicalJson([...policy.requiredAcrValues].sort()) ||
      canonicalJson([...challenge.required_amr_values].sort()) !==
        canonicalJson([...policy.requiredAmrValues].sort())
    )
      throw new ForbiddenException('The registered assurance policy changed');
    if (
      challenge.issuer !== p.issuer ||
      challenge.audience !== p.clientId ||
      challenge.review_digest !== saved.actionReview.review_digest ||
      canonicalJson(challenge.review) !==
        canonicalJson(saved.actionReview.review)
    )
      throw new ForbiddenException('The human review changed');
    const adapter = await this.actionAdapter(challenge),
      state = fresh(),
      verifier = fresh();
    const url = await adapter.authorizationUrl({
      state,
      nonce: challenge.nonce,
      codeVerifier: verifier,
      fresh: true,
    });
    if (
      url.origin + url.pathname !==
      new URL(challenge.authorization_endpoint).href
    )
      throw new ForbiddenException('The action provider endpoint changed');
    const owner = await this.bound(reference, undefined, async (v) =>
      this.owner(v),
    );
    await this.flows.put(digest(state), {
      state,
      verifier,
      workRef,
      sessionRef: reference,
      owner,
      challenge,
      authorizationToken: saved.locator,
      status: 'pending',
      expiresAt: Math.min(
        Date.parse(challenge.expires_at),
        Date.now() + 300_000,
      ),
    });
    return {
      url: url.href,
      cookie: serializeXKOVAWorkforceFlowCookie({
        cookieName: xkovaWorkforceFlowCookieName(this.prefix('action'), state),
        reference: state,
      }),
    };
  }
  private actionAdapter(challenge: XKOVAWorkforceActionChallenge) {
    const p = this.settings.provider;
    return createOidcAdapter(
      {
        issuer: p.issuer,
        clientId: p.clientId,
        clientSecret: p.clientSecret,
        jwksUri: p.jwksUri,
        callback: this.callback('action'),
        actionConnection: p.actionConnection,
        maxAuthAgeSeconds: challenge.max_auth_age_seconds,
        requiredAcrValues: challenge.required_acr_values,
        requiredAmrValues: challenge.required_amr_values,
      },
      this.fetchImpl
        ? (url, options) =>
            this.fetchImpl!(url, {
              ...options,
              body:
                options.body instanceof Uint8Array
                  ? new Uint8Array(options.body).buffer
                  : options.body,
            })
        : undefined,
    );
  }
  /** Safe recovery locator only after the genuine flow cookie and its still-valid staff session resolve. */
  async actionFailureReference(
    url: string,
    cookie: string | undefined,
  ): Promise<string | undefined> {
    try {
      const browser = readXKOVAWorkforceCallbackFlow({
        callbackUrl: url,
        cookieHeader: cookie ?? null,
        cookiePrefix: this.prefix('action'),
      });
      if (!browser) return;
      const flow = await this.flows.get(digest(browser.state));
      const currentCookie = this.reference(cookie);
      if (!flow || (currentCookie && currentCookie !== flow.sessionRef)) return;
      const owner = await this.bound(flow.sessionRef, undefined, async (v) =>
        this.owner(v),
      );
      return owner === flow.owner ? flow.workRef : undefined;
    } catch {
      return undefined;
    }
  }
  /** Completes only the genuine one-use proof. Unknown provider/grant outcomes are never automatically retried. */
  async completeAction(url: string, cookie: string | undefined) {
    this.assertCallback(url, 'action');
    const browser = readXKOVAWorkforceCallbackFlow({
      callbackUrl: url,
      cookieHeader: cookie ?? null,
      cookiePrefix: this.prefix('action'),
    });
    if (!browser)
      throw new UnauthorizedException(
        'The initiating human authorization flow is unavailable',
      );
    const key = digest(browser.state);
    return this.flows.runExclusive(key, async () => {
      let flow = await this.flows.get(key);
      if (!flow) throw new UnauthorizedException('Human authorization expired');
      const currentCookie = this.reference(cookie);
      if (currentCookie && currentCookie !== flow.sessionRef)
        throw new ForbiddenException('The browser staff session changed');
      const current = await this.bound(
        flow.sessionRef,
        undefined,
        async (v) => ({
          owner: this.owner(v),
          subject: v.session.material.session.provider_subject,
          sessionId: v.session.material.session.session_id,
        }),
      );
      if (current.owner !== flow.owner)
        throw new ForbiddenException('Human authorization identity changed');
      const callback = new URL(url),
        code = z
          .string()
          .min(1)
          .max(8192)
          .parse(callback.searchParams.get('code'));
      if (flow.codeHash && flow.codeHash !== digest(code))
        throw new ForbiddenException('Authorization response changed');
      if (flow.status === 'started')
        throw new ConflictException(
          'The authorization outcome is unknown. Do not redeem this response again.',
        );
      if (flow.status !== 'completed') {
        flow = { ...flow, status: 'started', codeHash: digest(code) };
        await this.flows.replace(key, flow);
        const adapter = await this.actionAdapter(flow.challenge);
        const proof = await adapter.exchange(
          {
            code,
            codeVerifier: flow.verifier,
            redirectUri: this.callback('action'),
            nonce: flow.challenge.nonce,
            proofKind: 'oidc',
          },
          { callbackUrl: url, expectedState: flow.state },
        );
        const verified = await adapter.verifyProof(
          proof.proofToken,
          flow.challenge.nonce,
        );
        if (verified.subject !== current.subject)
          throw new ForbiddenException(
            'Fresh authorization is from a different human',
          );
        let grant: XKOVAWorkforceActionGrant;
        try {
          grant = await this.auth.completeAction(
            flow.sessionRef,
            flow.authorizationToken,
            flow.challenge.nonce,
            proof.proofToken,
          );
        } catch (error) {
          // A lost grant response never permits a new financial call or redemption of this proof.
          await this.work.runExclusive(flow.workRef, async () => {
            const work = await this.ownedWork(flow!.sessionRef, flow!.workRef);
            await this.work.replace(flow!.workRef, {
              ...work,
              state:
                error instanceof XKOVAApiError && error.status < 500
                  ? 'authorization_required'
                  : 'unknown',
              grant: undefined,
              ...(work.ledger
                ? {
                    ledger: {
                      ...work.ledger,
                      phase: 'authorization_unknown' as const,
                    },
                  }
                : {}),
            });
          });
          throw error;
        }
        await this.work.runExclusive(flow.workRef, async () => {
          const work = await this.ownedWork(flow!.sessionRef, flow!.workRef);
          if (work.locator !== flow!.authorizationToken)
            throw new ForbiddenException(
              'The frozen authorization request changed',
            );
          await this.work.replace(flow!.workRef, {
            ...work,
            state: 'authorized',
            grant,
            grantSession: current.sessionId,
          });
        });
        await this.flows.replace(key, { ...flow, status: 'completed' });
      }
      return {
        workRef: flow.workRef,
        clearedCookie: serializeClearedXKOVAWorkforceCookie(browser.cookieName),
      };
    });
  }
}

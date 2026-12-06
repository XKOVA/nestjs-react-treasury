import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  XKOVAWorkforceBffClient,
  projectXKOVAWorkforceSession,
  type StoredXKOVAWorkforceSession,
  type XKOVAWorkforceAuthorizationTransaction,
  type XKOVAWorkforceStore,
  type XKOVAWorkforceActionGrant,
} from '@xkova/sdk/workforce-bff';
import { createOidcAdapter, type OidcSettings } from './oidc.js';
import { parseExactHttpsOrigin } from '../sandbox/origins.js';

const pinsSchema = z
  .object({
    /** Exact HTTPS origin already checked against the server allowlist by loadWorkforceSettings. */
    baseUrl: z.string().refine((value) => {
      try {
        return parseExactHttpsOrigin(value, 'baseUrl') === value;
      } catch {
        return false;
      }
    }),
    apiKey: z.string().regex(/^xkv_test_.+/),
    workforceKey: z.string().regex(/^xkova_wf_[A-Za-z0-9_-]{43}$/),
    applicationId: z.uuid(),
    tenantId: z.uuid(),
    workspaceId: z.uuid(),
    providerNamespace: z.string().min(1).max(255),
  })
  .strict();

/** Server-owned registration values; never populated by a browser role/tenant selector. */
export type WorkforcePins = z.infer<typeof pinsSchema>;
/** Own callback reference, distinct from the SDK's private transaction-store keys. */
export interface WorkforceApplicationData {
  bindingReference: string;
}
/** Verified subject checkpoint. Encrypt this alongside provider proofs, never expose it to React. */
export interface WorkforceSubjectBinding {
  subject: string;
  expiresAt: number;
}
/** Separate encrypted namespaces are required; every write commits before resolving. */
export interface WorkforceStores {
  transactions: XKOVAWorkforceStore<
    XKOVAWorkforceAuthorizationTransaction<WorkforceApplicationData>
  >;
  sessions: XKOVAWorkforceStore<
    StoredXKOVAWorkforceSession<WorkforceApplicationData>
  >;
  subjects: XKOVAWorkforceStore<WorkforceSubjectBinding>;
}

/** Confidential resolved authority, named through the public BFF export rather than SDK private paths. */
export interface WorkforceAuthority {
  session: StoredXKOVAWorkforceSession<WorkforceApplicationData>;
  resources: NonNullable<
    Awaited<ReturnType<XKOVAWorkforceBffClient['resolveResources']>>
  >['resources'];
}

const sharedReads = new AsyncLocalStorage<true>();
const IN_FLIGHT_LIMIT = 10_000;
/**
 * Upstream XKOVA deadline for the workforce SDK client. Accepted platform mutations have taken over
 * 11 seconds; this stays above that and below the browser's 60 second mutation budget, so the BFF
 * answers (or records an unresolved outcome) before the browser gives up. Since SDK alpha.19 the
 * read-only session inspection runs outside the store lock with single-flight by default
 * (`exclusiveValidation` false); the lock is held only to refresh or write the record, so a slow
 * refresh can still hold same-session waiters up to the local lock bound (20 seconds).
 */
export const UPSTREAM_TIMEOUT_MS = 55_000;
/**
 * Marks a read-only HTTP request. Inside it, concurrent grant-free resolutions of the same staff
 * session join one in-flight SDK resolution (one XKOVA session validation) instead of each queueing
 * on the SDK's session-store lock. Nothing is reused after that resolution settles: there is no
 * time-based cache of the session, roles or resource grants. Mutations, fresh-action grants, request
 * reservations and the login/action callbacks never run inside this marker and always resolve their own.
 */
export function withSharedSessionReads<T>(work: () => T): T {
  return sharedReads.run(true, work);
}

/** Safe, bounded error for a controller to translate without exposing upstream proofs or credentials. */
export class WorkforceBindingError extends Error {
  constructor() {
    super(
      'The workforce session does not match this application registration. Sign in again.',
    );
  }
}

/**
 * Composes the published workforce helper with actual OIDC verification and explicit registration pins.
 * This module is not mounted by the synthetic preview. It grants no staff roles, provisions no wallets,
 * and offers no financial mutations. HTTP callers must bind state to a genuine HttpOnly flow cookie.
 * @throws When configured for production, provider metadata changes, or a returned identity differs.
 */
export async function createWorkforceAuth(input: {
  pins: WorkforcePins;
  oidc: OidcSettings;
  stores: WorkforceStores;
  apiFetch?: ConstructorParameters<
    typeof XKOVAWorkforceBffClient
  >[0]['fetchImpl'];
  oidcFetch?: Parameters<typeof createOidcAdapter>[1];
}) {
  const pins = pinsSchema.parse(input.pins);
  if (
    !Number.isInteger(input.oidc.maxAuthAgeSeconds) ||
    !input.oidc.maxAuthAgeSeconds ||
    input.oidc.maxAuthAgeSeconds < 1 ||
    input.oidc.maxAuthAgeSeconds > 300
  )
    throw new Error('Pin a workforce login age between 1 and 300 seconds');
  const origin = new URL(input.oidc.callback).origin;
  const sdk = new XKOVAWorkforceBffClient({
    baseUrl: pins.baseUrl,
    apiKey: pins.apiKey,
    workforceKey: pins.workforceKey,
    timeoutMs: UPSTREAM_TIMEOUT_MS,
    ...(input.apiFetch && { fetchImpl: input.apiFetch }),
  });
  const application = await sdk.getApplicationStatus();
  if (
    application.application_id !== pins.applicationId ||
    application.workspace_id !== pins.workspaceId ||
    application.workspace_mode !== 'sandbox'
  )
    throw new WorkforceBindingError();
  const provider = await createOidcAdapter(input.oidc, input.oidcFetch);

  async function assertBinding(
    stored: StoredXKOVAWorkforceSession<WorkforceApplicationData>,
  ) {
    const session = stored.material.session;
    const binding = await input.stores.subjects.get(
      stored.applicationData.bindingReference,
    );
    if (
      !binding ||
      binding.expiresAt <= Date.now() ||
      Date.parse(session.expires_at) <= Date.now() ||
      session.application_id !== pins.applicationId ||
      session.tenant_id !== pins.tenantId ||
      session.workspace_id !== pins.workspaceId ||
      session.provider_namespace !== pins.providerNamespace ||
      session.provider_subject !== binding.subject
    )
      throw new WorkforceBindingError();
  }

  type Resolved = WorkforceAuthority | null;
  /** One in-flight shared resolution per session reference, tagged with the reference's generation. */
  const inFlight = new Map<
    string,
    { generation: number; result: Promise<Resolved> }
  >();
  const generations = new Map<string, number>();
  let generation = 0;
  function resolveDirect(
    reference: string,
    actionGrant?: XKOVAWorkforceActionGrant,
    requestId?: string,
  ): Promise<Resolved> {
    // SDK alpha.19 default (exclusiveValidation false): inspect outside the session-store lock with
    // single-flight; refresh near expiry inside it. After one refresh that does not move expires_at later
    // the SDK stores refreshCeilingExpiresAt on the encrypted record and stops refreshing; the session
    // then ends through the normal terminal path. The store persists the whole record, field included.
    return sdk.resolveResources({
      reference,
      sessionStore: input.stores.sessions,
      browserOrigin: origin,
      ...(actionGrant && { actionGrant }),
      ...(requestId && { requestId }),
    });
  }
  /**
   * Inside a read-only request, joins an in-flight grant-free resolution for the same reference.
   * A joiner re-reads the encrypted store record afterwards: a logout or terminal rejection that
   * completed meanwhile refuses it at once, and a rotated session token makes it resolve its own.
   */
  async function resolveShared(reference: string): Promise<Resolved> {
    const current = generations.get(reference) ?? 0;
    const pending = inFlight.get(reference);
    if (pending && pending.generation === current) {
      const joined = await pending.result;
      if (!joined) return null;
      const latest = await input.stores.sessions.get(reference);
      if (!latest || latest.logoutPending) return null;
      return latest.material.session_token ===
        joined.session.material.session_token
        ? joined
        : resolveDirect(reference);
    }
    const entry = { generation: current, result: resolveDirect(reference) };
    if (inFlight.size >= IN_FLIGHT_LIMIT)
      inFlight.delete(inFlight.keys().next().value!);
    inFlight.set(reference, entry);
    try {
      return await entry.result;
    } finally {
      if (inFlight.get(reference) === entry) inFlight.delete(reference);
    }
  }
  /** Orphans any in-flight shared resolution so later readers cannot join one that predates this point. */
  function invalidate(reference: string) {
    inFlight.delete(reference);
    generations.delete(reference);
    if (generations.size >= IN_FLIGHT_LIMIT)
      generations.delete(generations.keys().next().value!);
    generations.set(reference, ++generation);
  }
  async function resources(
    reference: string,
    actionGrant?: XKOVAWorkforceActionGrant,
    requestId?: string,
  ): Promise<WorkforceAuthority> {
    const result =
      actionGrant || requestId || !sharedReads.getStore()
        ? await resolveDirect(reference, actionGrant, requestId)
        : await resolveShared(reference);
    if (!result) throw new WorkforceBindingError();
    await assertBinding(result.session);
    return result;
  }

  return {
    /** Confidential server composition only; never serialize this context to a browser response. */
    async withResources<T>(
      reference: string,
      actionGrant: XKOVAWorkforceActionGrant | undefined,
      work: (bound: WorkforceAuthority) => Promise<T>,
    ): Promise<T> {
      return work(await resources(reference, actionGrant));
    },
    /**
     * Resolves one retained reservation through the published SDK context, never custom headers.
     * The caller must first verify ownership of its durable immutable request and keep the fresh
     * grant server-side. A reservation confers neither creation/resource authority nor settlement.
     */
    async withRequestResources<T>(
      reference: string,
      requestId: string,
      actionGrant: XKOVAWorkforceActionGrant | undefined,
      work: (bound: WorkforceAuthority) => Promise<T>,
    ): Promise<T> {
      z.uuid().parse(requestId);
      return work(await resources(reference, actionGrant, requestId));
    },
    /** Reads the exact API review for a server-retained locator, using the current real human. */
    async inspectAction(reference: string, authorizationToken: string) {
      const current = await resources(reference);
      return sdk.inspectAction({
        authorizationToken,
        sessionToken: current.session.material.session_token,
        browserOrigin: origin,
      });
    },
    /** Starts a separate registered-provider ceremony; this never executes the reviewed request. */
    async beginAction(reference: string, authorizationToken: string) {
      const current = await resources(reference);
      return sdk.beginActionProof({
        authorizationToken,
        sessionToken: current.session.material.session_token,
        browserOrigin: origin,
      });
    },
    /** Verified fresh provider proof enters only the confidential API; grant remains server-side. */
    async completeAction(
      reference: string,
      authorizationToken: string,
      nonce: string,
      proofToken: string,
    ) {
      const current = await resources(reference);
      return sdk.completeActionProof({
        authorizationToken,
        nonce,
        proofToken,
        sessionToken: current.session.material.session_token,
        browserOrigin: origin,
      });
    },
    /** Returns an OIDC URL and state for a controller's server-issued flow cookie; no staff is enrolled. */
    async begin() {
      const launch = await sdk.beginAuthorization({
        browserOrigin: origin,
        redirectUri: input.oidc.callback,
        transactionStore: input.stores.transactions,
      });
      // Do not silently omit a server-required assurance policy from the provider request.
      if (
        launch.issuer !== input.oidc.issuer ||
        launch.audience !== input.oidc.clientId ||
        launch.maxAuthAgeSeconds !== input.oidc.maxAuthAgeSeconds ||
        launch.requiredAcrValues.length
      )
        throw new WorkforceBindingError();
      const url = await provider.authorizationUrl(launch);
      const endpoint = new URL(launch.authorizationEndpoint);
      if (
        endpoint.search ||
        endpoint.hash ||
        url.origin + url.pathname !== endpoint.href
      )
        throw new WorkforceBindingError();
      return {
        url: url.href,
        state: launch.state,
        expiresAt: launch.expiresAt,
      };
    },
    /**
     * Uses the unmodified callback and genuine browser flow state. The SDK checkpoints the one-use
     * exchange; an unknown provider result is never redeemed again. Subject verification commits
     * before handing the proof to the SDK, so recovery cannot substitute a different principal.
     * @returns An opaque cookie reference and advisory projection, never XKOVA/provider credentials.
     */
    async complete(callbackUrl: string, expectedState: string) {
      const bindingReference = createHash('sha256')
        .update(expectedState)
        .digest('base64url');
      const completed = await sdk.completeAuthorizationCallback({
        callbackUrl,
        expectedState,
        transactionStore: input.stores.transactions,
        sessionStore: input.stores.sessions,
        applicationData: { bindingReference },
        exchangeProviderCode: async (exchange) => {
          if (
            exchange.issuer !== input.oidc.issuer ||
            exchange.audience !== input.oidc.clientId
          )
            throw new WorkforceBindingError();
          const proof = await provider.exchange(
            { ...exchange, nonce: exchange.expectedNonce, proofKind: 'oidc' },
            { callbackUrl, expectedState },
          );
          const verified = await provider.verifyProof(
            proof.proofToken,
            exchange.expectedNonce,
          );
          await input.stores.subjects.put(bindingReference, {
            subject: verified.subject,
            expiresAt: Date.now() + 86_400_000,
          });
          return proof;
        },
      });
      await assertBinding(completed.session);
      return {
        reference: completed.reference,
        session: projectXKOVAWorkforceSession(completed.session),
      };
    },
    /**
     * Revalidates the remote session/role revocation before projecting safe advisory UI fields.
     * Uses the same SDK resolution as resource access (resolveResources wraps resolveSession), so a
     * read-only request can share one in-flight validation with its concurrent reads.
     */
    async session(reference: string) {
      const resolved = sharedReads.getStore()
        ? await resolveShared(reference)
        : await resolveDirect(reference);
      if (!resolved) return null;
      await assertBinding(resolved.session);
      return projectXKOVAWorkforceSession(resolved.session);
    },
    /** Reads only explicitly granted vaults; the browser never chooses a staff or workspace identity. */
    async treasuryWallet(reference: string, walletId: string) {
      const resolved = await resources(reference);
      if (
        !resolved.session.material.session.resource_grants.treasury_wallet_ids.includes(
          walletId,
        )
      )
        throw new WorkforceBindingError();
      const wallet = await resolved.resources.treasury.getWallet(walletId);
      if (wallet.id !== walletId || wallet.tenant_id !== pins.tenantId)
        throw new WorkforceBindingError();
      return z
        .object({
          id: z.string(),
          name: z.string().max(255),
          state: z.enum(['deploying', 'active', 'decommissioned']),
          address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
          chainId: z.string().min(1).max(32),
          threshold: z.number().int().min(1).max(1000),
        })
        .parse({
          id: wallet.id,
          name: wallet.name,
          state: wallet.state,
          address: wallet.address,
          chainId: wallet.chain_id,
          threshold: wallet.threshold,
        });
    },
    /**
     * XKOVA rejected this staff session on a resource call (workforce_auth_*). Marks the local record
     * logout-pending, exactly as the SDK does when its own validation is rejected, so every later
     * resolution refuses it at once and the staff member signs in again. No upstream call is made.
     */
    async endLocally(reference: string) {
      invalidate(reference);
      try {
        await input.stores.sessions.runExclusive(reference, async () => {
          const stored = await input.stores.sessions.get(reference);
          if (stored && !stored.logoutPending)
            await input.stores.sessions.replace(reference, {
              ...stored,
              logoutPending: true,
            });
        });
      } finally {
        invalidate(reference);
      }
    },
    /** Logout blocks local resolution before the remote RPC; repeat only logout after a lost response. */
    async logout(reference: string) {
      invalidate(reference);
      try {
        await sdk.logoutSession({
          reference,
          sessionStore: input.stores.sessions,
        });
      } finally {
        invalidate(reference);
      }
    },
  };
}

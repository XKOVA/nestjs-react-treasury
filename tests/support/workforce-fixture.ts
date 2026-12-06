import { generateKeyPairSync, randomUUID, createHash, sign } from 'node:crypto';
import { expect } from 'vitest';
import type { XKOVAWorkforceStore } from '@xkova/sdk/workforce-bff';
import {
  createWorkforceAuth,
  type WorkforceStores,
} from '../../apps/api/src/auth/workforce.js';

/** Controlled stores for ordinary no-secret tests. Database tests inject real encrypted stores. */
class MemoryStore<T> implements XKOVAWorkforceStore<T> {
  private values = new Map<string, T>();
  private locks = new Map<string, Promise<void>>();
  async put(key: string, value: T) {
    if (this.values.has(key)) throw new Error('Duplicate test record');
    this.values.set(key, structuredClone(value));
  }
  async get(key: string) {
    return structuredClone(this.values.get(key) ?? null);
  }
  async replace(key: string, value: T) {
    if (!this.values.has(key)) throw new Error('Missing test record');
    this.values.set(key, structuredClone(value));
  }
  async delete(key: string) {
    this.values.delete(key);
  }
  async runExclusive<R>(key: string, work: () => Promise<R>): Promise<R> {
    const previous = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.locks.set(key, current);
    await previous;
    try {
      return await work();
    } finally {
      release();
      if (this.locks.get(key) === current) this.locks.delete(key);
    }
  }
}

/** Real published helper + locally signed provider + controlled XKOVA API; never vendor acceptance. */
export async function workforceFixture(
  stores?: WorkforceStores | ((applicationId: string) => WorkforceStores),
  resourceFetch?: (
    url: URL,
    options?: RequestInit,
  ) => Promise<Response | undefined>,
) {
  const issuer = 'https://staff-provider.example/';
  const subject = `fixture-subject-${randomUUID()}`;
  const walletId = 'vlt_A1b2C3d4E5f6G7h8J9k0L1';
  const tokenId = 'ctk_B1c2D3e4F5g6H7j8K9m0N1';
  const pins = {
    baseUrl: 'https://sandbox-api.xkova.com' as const,
    apiKey: 'xkv_test_fixture',
    workforceKey: `xkova_wf_${'k'.repeat(43)}`,
    applicationId: randomUUID(),
    tenantId: randomUUID(),
    workspaceId: randomUUID(),
    providerNamespace: 'fixture-workforce',
  };
  const oidc = {
    issuer,
    clientId: 'fixture-staff-client',
    clientSecret: 'SPS_SECRET_SENTINEL',
    callback: 'https://localhost:5445/api/workforce/callback',
    maxAuthAgeSeconds: 300,
  };
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = {
    ...key.publicKey.export({ format: 'jwk' }),
    kid: 'fixture',
    alg: 'RS256',
    use: 'sig',
  };
  const controls = {
    failExchange: false,
    loseProviderResponse: false,
    failLogout: false,
    revoked: false,
    denyRead: false,
    requiredAcr: [] as string[],
    /** Refresh returns this expiry instead of advancing (absolute limit reached). */
    refreshExpiresAt: undefined as string | undefined,
    /** Refresh is refused with this status (session cannot be extended). */
    refreshStatus: undefined as number | undefined,
    returnedSubject: subject,
    returnedStaffId: 'stf_C1d2E3f4G5h6J7k8L9n0P1',
    returnedWalletId: walletId,
    returnedTokenId: tokenId,
    returnedWorkspace: pins.workspaceId,
    returnedNamespace: pins.providerNamespace,
  };
  const calls = {
    provider: 0,
    exchange: 0,
    refresh: 0,
    product: 0,
    logout: 0,
    exchangeAttempts: [] as string[],
  };
  let challenge = '',
    nonce = '';
  let session = {
    session_id: randomUUID(),
    application_id: pins.applicationId,
    staff_id: 'stf_C1d2E3f4G5h6J7k8L9n0P1',
    person_id: randomUUID(),
    tenant_id: pins.tenantId,
    workspace_id: pins.workspaceId,
    provider_namespace: pins.providerNamespace,
    provider_subject: subject,
    roles: ['fixture-viewer'],
    scopes: [] as string[],
    creation_operations: [] as string[],
    resource_grants: {
      treasury_wallet_ids: [walletId],
      customer_token_ids: [tokenId],
    },
    action_authorization_enabled: false,
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    absolute_expires_at: new Date(Date.now() + 3600_000).toISOString(),
  };
  const material = () => ({
    session_token: `xwfs_${'s'.repeat(43)}`,
    refresh_token: `xwfr_${'r'.repeat(43)}`,
    refresh_attempt_token: `xwfa_${'t'.repeat(43)}`,
    session: {
      ...session,
      provider_subject: controls.returnedSubject,
      staff_id: controls.returnedStaffId,
      resource_grants: {
        treasury_wallet_ids: [controls.returnedWalletId],
        customer_token_ids: [controls.returnedTokenId],
      },
      workspace_id: controls.returnedWorkspace,
      provider_namespace: controls.returnedNamespace,
    },
  });
  const localStores: WorkforceStores = (typeof stores === 'function'
    ? stores(pins.applicationId)
    : stores) ?? {
    transactions: new MemoryStore(),
    sessions: new MemoryStore(),
    subjects: new MemoryStore(),
  };
  const error = (status: number) =>
    Response.json(
      {
        code: 'fixture_denied',
        message: 'Controlled failure',
        correlation_id: randomUUID(),
      },
      { status },
    );
  const createAuth = (compositionStores: WorkforceStores = localStores) =>
    createWorkforceAuth({
      pins,
      oidc,
      stores: compositionStores,
      oidcFetch: async (url, options) => {
        const target = new URL(url);
        if (target.href === `${issuer}.well-known/openid-configuration`)
          return Response.json({
            issuer,
            authorization_endpoint: `${issuer}authorize`,
            token_endpoint: `${issuer}token`,
            jwks_uri: `${issuer}jwks`,
            response_types_supported: ['code'],
            id_token_signing_alg_values_supported: ['RS256'],
            subject_types_supported: ['public'],
            token_endpoint_auth_methods_supported: ['client_secret_post'],
            authorization_response_iss_parameter_supported: true,
          });
        if (target.href === `${issuer}jwks`)
          return Response.json({ keys: [jwk] });
        if (target.href === `${issuer}token`) {
          calls.provider++;
          const body = new URLSearchParams(String(options.body));
          expect(
            createHash('sha256')
              .update(body.get('code_verifier')!)
              .digest('base64url'),
          ).toBe(challenge);
          expect(body.get('redirect_uri')).toBe(oidc.callback);
          expect(body.get('client_secret')).toBe(oidc.clientSecret);
          if (controls.loseProviderResponse)
            throw new Error('Controlled provider response loss');
          const encode = (value: unknown) =>
            Buffer.from(JSON.stringify(value)).toString('base64url');
          const now = Math.floor(Date.now() / 1000);
          const signed = `${encode({ alg: 'RS256', kid: 'fixture' })}.${encode({ iss: issuer, aud: oidc.clientId, sub: subject, nonce, auth_time: now, iat: now, exp: now + 300 })}`;
          const proof = `${signed}.${sign('RSA-SHA256', Buffer.from(signed), key.privateKey).toString('base64url')}`;
          return Response.json({
            access_token: 'fixture-access',
            token_type: 'Bearer',
            id_token: proof,
            expires_in: 300,
          });
        }
        throw new Error('Unexpected controlled provider URL');
      },
      apiFetch: async (url, options) => {
        const target = new URL(String(url));
        expect(target.origin).toBe(pins.baseUrl);
        const headers = new Headers(options?.headers);
        expect(headers.get('authorization')).toBe(`Bearer ${pins.apiKey}`);
        expect(headers.get('X-XKOVA-Workforce-Key')).toBe(pins.workforceKey);
        expect(headers.has('Cookie')).toBe(false);
        expect(headers.has('X-Member-Session-Id')).toBe(false);
        expect(headers.has('X-Account-Holder-Id')).toBe(false);
        const body = options?.body ? JSON.parse(String(options.body)) : {};
        const custom = await resourceFetch?.(target, options);
        if (custom) return custom;
        if (target.pathname === '/v1/workforce-auth/status') {
          return Response.json({
            application_id: pins.applicationId,
            workspace_id: pins.workspaceId,
            name: 'Fixture Workforce Application',
            workspace_mode: 'sandbox',
            ready: true,
          });
        }
        if (target.pathname === '/v1/workforce-auth/transactions') {
          challenge = body.code_challenge;
          nonce = 'n'.repeat(43);
          expect(body.browser_origin).toBe(new URL(oidc.callback).origin);
          return Response.json({
            transaction_id: randomUUID(),
            nonce,
            issuer,
            audience: oidc.clientId,
            authorization_endpoint: `${issuer}authorize`,
            max_auth_age_seconds: 300,
            required_acr_values: controls.requiredAcr,
            expires_at: new Date(Date.now() + 240_000).toISOString(),
          });
        }
        if (target.pathname === '/v1/workforce-auth/exchange') {
          calls.exchange++;
          calls.exchangeAttempts.push(body.exchange_attempt_id);
          expect(body.nonce).toBe(nonce);
          expect(typeof body.proof_token).toBe('string');
          if (controls.failExchange) {
            controls.failExchange = false;
            return error(503);
          }
          return Response.json(material());
        }
        if (target.pathname === '/v1/workforce-auth/session') {
          expect(headers.get('X-Workforce-Session')).toBe(
            material().session_token,
          );
          return controls.revoked
            ? error(401)
            : Response.json(material().session);
        }
        if (target.pathname === '/v1/workforce-auth/refresh') {
          calls.refresh++;
          if (controls.refreshStatus) return error(controls.refreshStatus);
          const refreshed = material();
          return Response.json(
            controls.refreshExpiresAt
              ? {
                  ...refreshed,
                  session: {
                    ...refreshed.session,
                    expires_at: controls.refreshExpiresAt,
                  },
                }
              : refreshed,
          );
        }
        if (target.pathname === '/v1/workforce-auth/sign-out') {
          calls.logout++;
          if (controls.failLogout) {
            controls.failLogout = false;
            return error(503);
          }
          return new Response(null, { status: 204 });
        }
        if (target.pathname === `/v1/treasury/wallets/${walletId}`) {
          calls.product++;
          expect(options?.method).toBe('GET');
          expect(headers.get('X-Workforce-Session')).toBe(
            material().session_token,
          );
          expect(headers.get('Origin')).toBe(new URL(oidc.callback).origin);
          expect(headers.has('X-XKOVA-Human-Authorization')).toBe(false);
          expect(headers.has('X-XKOVA-Workforce-Request')).toBe(false);
          if (controls.denyRead) return error(403);
          return Response.json({
            id: walletId,
            tenant_id: pins.tenantId,
            name: 'Synthetic vault',
            state: 'active',
            address: `0x${'1'.repeat(40)}`,
            chain_id: '43113',
            threshold: 2,
          });
        }
        throw new Error('Unexpected controlled XKOVA URL');
      },
    });
  const auth = await createAuth();
  async function begin() {
    const launch = await auth.begin();
    const callback = new URL(oidc.callback);
    callback.searchParams.set('code', 'fixture-code');
    callback.searchParams.set('state', launch.state);
    callback.searchParams.set('iss', issuer);
    return { ...launch, callbackUrl: callback.href };
  }
  return {
    auth,
    restart: createAuth,
    stores: localStores,
    pins,
    controls,
    calls,
    walletId,
    tokenId,
    begin,
    async expire(reference: string) {
      const stored = (await localStores.sessions.get(reference))!;
      session = {
        ...session,
        expires_at: new Date(Date.now() + 60_000).toISOString(),
      };
      await localStores.sessions.replace(reference, {
        ...stored,
        material: {
          ...stored.material,
          session: {
            ...stored.material.session,
            expires_at: new Date(Date.now() + 1000).toISOString(),
          },
        },
      });
    },
  };
}

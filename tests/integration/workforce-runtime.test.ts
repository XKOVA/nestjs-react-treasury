import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import pg from 'pg';
import supertest from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createWorkforceApp } from '../../apps/api/src/sandbox/app.js';
import { RecordCipher } from '../../apps/api/src/persistence/cipher.js';
import { HelperStore } from '../../apps/api/src/persistence/helper-store.js';
import { xkovaWorkforceFlowCookieName } from '@xkova/sdk/workforce-bff';
import { workforceUpstream } from '../support/workforce-upstream.js';

if (!process.env.DATABASE_URL)
  throw new Error('Use npm run test:db for the isolated database');
const databaseUrl = process.env.DATABASE_URL;
const pool = new pg.Pool({ connectionString: databaseUrl });
const apps = new Set<NestExpressApplication>();
beforeAll(async () => {
  await promisify(execFile)(process.execPath, ['scripts/migrate.mjs']);
});
afterEach(async () => {
  for (const app of apps) await app.close();
  apps.clear();
});
afterAll(async () => {
  for (const app of apps) await app.close();
  await pool.end();
});

async function environment(
  apiOrigin = 'https://sandbox-api.xkova.com',
  configure?: (upstream: Awaited<ReturnType<typeof workforceUpstream>>) => void,
  signingOrigin = 'https://sign.xkova.com',
) {
  const upstream = await workforceUpstream(
    'treasury',
    databaseUrl,
    apiOrigin,
    signingOrigin,
  );
  configure?.(upstream);
  let app = await createWorkforceApp(upstream.settings, undefined, {
    fetchImpl: upstream.fetchImpl,
  });
  apps.add(app);
  function actor(index: number) {
    const cookies = new Map<string, string>();
    let csrf = '';
    async function request(
      method: 'get' | 'post',
      path: string,
      body?: unknown,
      options: {
        csrf?: string;
        origin?: string;
        omitMainCookie?: boolean;
        cookieHeader?: string;
      } = {},
    ) {
      let req = supertest(app.getHttpServer())[method](path);
      const cookie =
        options.cookieHeader ??
        [...cookies]
          .filter(
            ([name]) => !options.omitMainCookie || !name.endsWith('-workforce'),
          )
          .map(([name, value]) => `${name}=${value}`)
          .join('; ');
      if (cookie) req = req.set('Cookie', cookie);
      if (method === 'post')
        req = req
          .set('Origin', options.origin ?? upstream.settings.origin)
          .set('X-Workforce-CSRF', options.csrf ?? csrf)
          .send(body ?? {});
      const diagnostic = process.env.WORKFORCE_TEST_DIAGNOSTICS === '1';
      const label =
        method.toUpperCase() +
        ' ' +
        new URL(path, 'https://fixture.example').pathname;
      const started = Date.now();
      if (diagnostic) console.info('[Controlled HTTP Start]', label);
      const result = await req;
      if (diagnostic)
        console.info(
          '[Controlled HTTP End]',
          label,
          result.status,
          Date.now() - started,
        );

      const setCookie = result.headers['set-cookie'];
      for (const value of Array.isArray(setCookie)
        ? setCookie
        : setCookie
          ? [setCookie]
          : []) {
        const [pair] = value.split(';'),
          at = pair!.indexOf('=');
        const name = pair!.slice(0, at),
          data = pair!.slice(at + 1);
        if (!data || /Max-Age=0/.test(value)) cookies.delete(name);
        else cookies.set(name, data);
      }
      return result;
    }
    async function login(returnWork?: string, resumeExpected = !!returnWork) {
      const start = await request(
        'post',
        '/api/workforce/login',
        returnWork ? { returnWork } : {},
      );
      expect(start.status).toBe(200);
      const callback = upstream.authorize(start.body.authorizationUrl, index);
      const completed = await request(
        'get',
        callback.pathname + callback.search,
      );
      expect(completed.status).toBe(303);
      expect(String(completed.headers['set-cookie'])).toContain(
        `__Host-${upstream.settings.starter}-${upstream.settings.provider.applicationId.replaceAll('-', '')}-workforce=`,
      );
      expect(completed.headers.location).toBe(
        resumeExpected ? `/?work=${returnWork}` : '/',
      );
      const session = await request('get', '/api/workforce/session');
      expect(session.status).toBe(200);
      expect(session.body.staffId).toBe(upstream.actors[index]!.staffId);
      csrf = session.body.csrf;
      expect(JSON.stringify(session.body)).not.toMatch(
        /session_token|refresh_token|provider_subject|SPS_SECRET_SENTINEL/,
      );
    }
    async function authorize(
      workRef: string,
      options: { amr?: string[]; asActor?: number } = {},
    ) {
      const start = await request(
        'post',
        `/api/workforce/work/${workRef}/authorize`,
      );
      expect(start.status).toBe(200);
      const launch = new URL(start.body.authorizationUrl);
      expect(launch.searchParams.get('prompt')).toBe('login');
      expect(launch.searchParams.get('max_age')).toBe('0');
      const callback = upstream.authorize(
        start.body.authorizationUrl,
        options.asActor ?? index,
        { amr: options.amr },
      );
      // A real cross-site return omits the Strict application cookie. Its genuine per-flow Lax cookie still binds the saved session.
      return request('get', callback.pathname + callback.search, undefined, {
        omitMainCookie: true,
      });
    }
    async function completeWork(workRef: string) {
      let result = await request(
        'post',
        `/api/workforce/work/${workRef}/perform`,
      );
      if (
        result.status === 409 &&
        result.body.code === 'HUMAN_AUTHORIZATION_REQUIRED'
      ) {
        expect(result.body.workReference).toBe(workRef);
        const completed = await authorize(workRef);
        expect(completed.status).toBe(303);
        expect(completed.headers.location).toContain(`work=${workRef}`);
        result = await request(
          'post',
          `/api/workforce/work/${workRef}/perform`,
        );
      }
      expect(result.status).toBe(200);
      return result;
    }
    async function enroll() {
      const reference = randomUUID();
      expect(
        (
          await request('post', '/api/workforce/wallet/enrollment', {
            reference,
          })
        ).status,
      ).toBe(201);
      const issued = await completeWork(reference);
      expect(issued.body.kind).toBe('hosted');
      expect(issued.body.workReference).toBe(reference);
      expect(issued.body.launch_url).toContain('https://sign.');
      const registrationRef = randomUUID();
      const prepared = await request(
        'post',
        '/api/workforce/wallet/registration',
        {
          reference: registrationRef,
          hostedWorkRef: reference,
        },
      );
      expect(prepared.status).toBe(201);
      const registered = await completeWork(registrationRef);
      expect(registered.body.state).toBe('active');
      return { reference, issued };
    }
    async function prepareCommand(command: unknown, reference = randomUUID()) {
      const result = await request('post', '/api/workforce/commands', {
        reference,
        command,
      });
      expect(result.status).toBe(201);
      return reference;
    }
    async function signProposal(resourceId: string) {
      const response = await request('post', '/api/workforce/reviews', {
        resourceId,
      });
      expect(response.status).toBe(201);
      const review = response.body;
      let admission = await request(
        'post',
        `/api/workforce/reviews/${review.reference}/admission`,
      );
      expect(admission.status).toBe(409);
      const completed = await authorize(admission.body.workReference);
      expect(completed.status).toBe(303);
      admission = await request(
        'post',
        `/api/workforce/reviews/${review.reference}/admission`,
      );
      expect(admission.status).toBe(201);
      expect(admission.body.kind).toBe('hosted');
      const reference = randomUUID();
      expect(
        (
          await request('post', '/api/workforce/signatures', {
            reference,
            hostedWorkRef: admission.body.workReference,
          })
        ).status,
      ).toBe(201);
      return completeWork(reference);
    }
    return {
      request,
      cookies,
      login,
      authorize,
      completeWork,
      enroll,
      prepareCommand,
      signProposal,
    };
  }
  return {
    upstream,
    actor,
    async restart() {
      await app.close();
      apps.delete(app);
      app = await createWorkforceApp(upstream.settings, undefined, {
        fetchImpl: upstream.fetchImpl,
      });
      apps.add(app);
    },
  };
}

async function sharedEnvironment() {
  return environment('https://sandbox-api.xkova.com', (upstream) => {
    upstream.settings.origin = 'https://localhost:5443';
    upstream.settings.provider.callbackMode = 'shared';
    upstream.controls.callbackUris = [
      'https://localhost:5443/api/auth/auth0/callback',
    ];
  });
}

describe('T02/T03/T08 actual mounted workforce HTTP + PostgreSQL with controlled signed provider/API', () => {
  it('returns explicit JSON null for a signed-out session without granting workspace access', async () => {
    const env = await environment(),
      actor = env.actor(0),
      before = { ...env.upstream.metrics };
    const response = await actor.request('get', '/api/workforce/session');
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe(
      'application/json; charset=utf-8',
    );
    expect(response.text).toBe('null');
    expect(response.body).toBeNull();
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(
      (await actor.request('get', '/api/workforce/workspace')).status,
    ).toBe(401);
    expect(env.upstream.metrics).toEqual(before);
  });

  it('shared callback rejects a login disguised as fresh action before consuming its provider code', async () => {
    const env = await sharedEnvironment(),
      alice = env.actor(0);
    const start = await alice.request('post', '/api/workforce/login');
    expect(start.status).toBe(200);
    const callback = env.upstream.authorize(start.body.authorizationUrl, 0);
    expect(callback.origin + callback.pathname).toBe(
      'https://localhost:5443/api/auth/auth0/callback',
    );
    const state = callback.searchParams.get('state')!;
    const prefix = `__Host-${env.upstream.settings.starter}-${env.upstream.settings.provider.applicationId.replaceAll('-', '')}-workforce`;
    const forgedAction = `${xkovaWorkforceFlowCookieName(`${prefix}-action`, state)}=${state}`;
    expect(
      (
        await alice.request(
          'get',
          callback.pathname + callback.search,
          undefined,
          { cookieHeader: '' },
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await alice.request(
          'get',
          callback.pathname + callback.search,
          undefined,
          { cookieHeader: forgedAction },
        )
      ).status,
    ).toBe(400);
    const actual = [...alice.cookies]
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
    expect(
      (
        await alice.request(
          'get',
          callback.pathname + callback.search,
          undefined,
          { cookieHeader: `${actual}; ${forgedAction}` },
        )
      ).status,
    ).toBe(400);
    expect(env.upstream.metrics.providerExchanges).toBe(0);
    expect(env.upstream.metrics.grants).toBe(0);
    const completed = await alice.request(
      'get',
      callback.pathname + callback.search,
    );
    expect(completed.status).toBe(303);
    expect(completed.headers.location).toBe('/');
    expect(
      (await alice.request('get', '/api/workforce/session')).body.staffId,
    ).toBe(env.upstream.actors[0]!.staffId);
    expect(env.upstream.metrics.providerExchanges).toBe(1);
  });

  async function pendingSharedAction() {
    const env = await sharedEnvironment(),
      alice = env.actor(0);
    await alice.login();
    const reference = randomUUID();
    await alice.request('post', '/api/workforce/wallet/enrollment', {
      reference,
    });
    const pending = await alice.request(
      'post',
      `/api/workforce/work/${reference}/perform`,
    );
    expect(pending.body.code).toBe('HUMAN_AUTHORIZATION_REQUIRED');
    const start = await alice.request(
      'post',
      `/api/workforce/work/${reference}/authorize`,
    );
    expect(start.status).toBe(200);
    const callback = env.upstream.authorize(start.body.authorizationUrl, 0);
    expect(callback.origin + callback.pathname).toBe(
      'https://localhost:5443/api/auth/auth0/callback',
    );
    const state = callback.searchParams.get('state')!;
    const actionName = xkovaWorkforceFlowCookieName(
      `__Host-${env.upstream.settings.starter}-${env.upstream.settings.provider.applicationId.replaceAll('-', '')}-workforce-action`,
      state,
    );
    expect(alice.cookies.get(actionName)).toBeTruthy();
    const actionCookie = `${actionName}=${alice.cookies.get(actionName)}`;
    return { env, alice, reference, callback, state, actionCookie };
  }

  it('shared callback rejects changed, conflicting and cross-purpose action bindings without a new login or grant', async () => {
    const { env, alice, reference, callback, state, actionCookie } =
      await pendingSharedAction();
    const path = callback.pathname + callback.search;
    const prefix = `__Host-${env.upstream.settings.starter}-${env.upstream.settings.provider.applicationId.replaceAll('-', '')}-workforce-login`;
    const forgedLogin = `${xkovaWorkforceFlowCookieName(prefix, state)}=${state}`;
    const changed = new URL(callback);
    changed.searchParams.set('state', `${state}-changed`);
    const duplicated = new URL(callback);
    duplicated.searchParams.append('state', state);
    for (const [url, header] of [
      [path, ''],
      [path, forgedLogin],
      [path, `${actionCookie}; ${forgedLogin}`],
      [changed.pathname + changed.search, actionCookie],
      [duplicated.pathname + duplicated.search, actionCookie],
      [path.replace('/auth0/', '/cognito/'), actionCookie],
    ])
      expect(
        (await alice.request('get', url!, undefined, { cookieHeader: header }))
          .status,
      ).toBe(400);
    const wrongAction = await alice.request(
      'get',
      path.replace('/auth/auth0/', '/workforce/action/'),
    );
    expect(wrongAction.headers.location).toContain('authorization=failed');
    const wrongLogin = await alice.request(
      'get',
      path.replace('/auth/auth0/', '/workforce/login/'),
    );
    expect(wrongLogin.headers.location).toContain('login=failed');
    expect(env.upstream.metrics.providerExchanges).toBe(1);
    expect(env.upstream.metrics.sessionExchanges).toBe(1);
    expect(env.upstream.metrics.grants).toBe(0);
    const completed = await alice.request('get', path, undefined, {
      cookieHeader: actionCookie,
    });
    expect(completed.status).toBe(303);
    expect(completed.headers.location).toBe(`/?work=${reference}`);
    expect(String(completed.headers['set-cookie'])).not.toMatch(/-workforce=/);
    expect(env.upstream.metrics.providerExchanges).toBe(2);
    expect(env.upstream.metrics.sessionExchanges).toBe(1);
    expect(env.upstream.metrics.grants).toBe(1);
    // Replaying the completed callback can recover only the same completed work;
    // it cannot redeem the code or issue another grant or login session.
    await alice.request('get', path, undefined, { cookieHeader: actionCookie });
    expect(env.upstream.metrics.providerExchanges).toBe(2);
    expect(env.upstream.metrics.grants).toBe(1);
    expect(env.upstream.metrics.sessionExchanges).toBe(1);
  });

  it('shared callback refuses conflicting encrypted server purpose records before provider exchange', async () => {
    const { env, alice, callback, state, actionCookie } =
      await pendingSharedAction();
    const key = createHash('sha256').update(state).digest('hex');
    const loginFlows = new HelperStore<{ expiresAt: number }>(
      pool,
      `${env.upstream.settings.starter}:workforce:${env.upstream.settings.provider.applicationId}:login-flows`,
      new RecordCipher(
        'current',
        new Map([['current', env.upstream.settings.encryptionKey]]),
      ),
    );
    // Fault injection is confined to this synthetic database namespace.
    await loginFlows.put(key, { expiresAt: Date.now() + 60_000 });
    expect(
      (
        await alice.request(
          'get',
          callback.pathname + callback.search,
          undefined,
          { cookieHeader: actionCookie },
        )
      ).status,
    ).toBe(400);
    expect(env.upstream.metrics.providerExchanges).toBe(1);
    expect(env.upstream.metrics.grants).toBe(0);
    await loginFlows.delete(key);
    expect(
      (
        await alice.request(
          'get',
          callback.pathname + callback.search,
          undefined,
          { cookieHeader: actionCookie },
        )
      ).status,
    ).toBe(303);
    expect(env.upstream.metrics.grants).toBe(1);
  });

  it('shared callback is opt-in and cannot invent a missing dedicated registration', async () => {
    const env = await environment(
      'https://sandbox-api.xkova.com',
      (upstream) => {
        upstream.controls.callbackUris = [
          `${upstream.settings.origin}/api/auth/auth0/callback`,
        ];
      },
    );
    const alice = env.actor(0);
    expect(
      (
        await alice.request(
          'get',
          '/api/auth/auth0/callback?state=unbound&code=unused',
        )
      ).status,
    ).toBe(400);
    expect((await alice.request('post', '/api/workforce/login')).status).toBe(
      403,
    );
    expect(env.upstream.metrics.providerExchanges).toBe(0);
    expect(env.upstream.metrics.sessionExchanges).toBe(0);
  });

  it('signs staff in through the generic oidc provider ID on its shared callback and reports oidc at runtime', async () => {
    const env = await environment(
      'https://sandbox-api.xkova.com',
      (upstream) => {
        upstream.settings.origin = 'https://localhost:5443';
        upstream.settings.provider.provider = 'oidc';
        upstream.settings.provider.callbackMode = 'shared';
        upstream.controls.callbackUris = [
          'https://localhost:5443/api/auth/oidc/callback',
        ];
      },
    );
    const alice = env.actor(0);
    const start = await alice.request('post', '/api/workforce/login');
    expect(start.status).toBe(200);
    expect(
      new URL(start.body.authorizationUrl).searchParams.get('redirect_uri'),
    ).toBe('https://localhost:5443/api/auth/oidc/callback');
    const callback = env.upstream.authorize(start.body.authorizationUrl, 0);
    expect(callback.pathname).toBe('/api/auth/oidc/callback');
    const completed = await alice.request(
      'get',
      callback.pathname + callback.search,
    );
    expect(completed.status).toBe(303);
    const session = await alice.request('get', '/api/workforce/session');
    expect(session.body.staffId).toBe(env.upstream.actors[0]!.staffId);
    for (const path of ['/api/runtime', '/api/workforce/runtime'])
      expect((await alice.request('get', path)).body.provider).toBe('oidc');
    expect(
      (
        await alice.request(
          'get',
          '/api/auth/auth0/callback?state=unbound&code=unused',
        )
      ).status,
    ).toBe(400);
    expect(env.upstream.metrics.providerExchanges).toBe(1);
  });

  it('exposes only exact sandbox tenant/workspace runtime metadata for installation-aware preflight', async () => {
    const env = await environment(),
      actor = env.actor(0);
    for (const path of ['/api/runtime', '/api/workforce/runtime']) {
      const response = await actor.request('get', path);
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        mode: 'sandbox',
        identity: 'workforce',
        apiOrigin: env.upstream.settings.apiUrl,
        tenantId: env.upstream.settings.provider.tenantId,
        workspaceId: env.upstream.settings.provider.workspaceId,
        liveQualification: 'unverified',
      });
      expect(JSON.stringify(response.body)).not.toContain(
        env.upstream.settings.provider.apiKey,
      );
      expect(JSON.stringify(response.body)).not.toContain(
        env.upstream.settings.provider.workforceKey,
      );
      expect(JSON.stringify(response.body)).not.toContain(
        env.upstream.settings.provider.clientSecret,
      );
    }
  });
  it('keeps a governance-held resource fenced across restart without replacing or replaying the held mutation', async () => {
    const env = await environment(),
      alice = env.actor(0);
    await alice.login();
    env.upstream.controls.holdProduct = true;
    const command = {
        kind: 'draft-transfer',
        walletId: env.upstream.vaultId,
        assetId: env.upstream.assetId,
        to: env.upstream.actors[1]!.account.address,
        amount: '1',
        memo: '',
      },
      reference = await alice.prepareCommand(command);
    const held = await alice.completeWork(reference);
    expect(held.body.status).toBe('pending_approval');
    expect(env.upstream.metrics.holds).toBe(1);
    expect(env.upstream.metrics.drafts).toBe(0);
    expect(env.upstream.tokenOperations.size).toBe(0);
    await env.restart();
    const saved = await alice.request(
      'get',
      `/api/workforce/work/${reference}`,
    );
    expect(saved.body.result.status).toBe('pending_approval');
    expect(
      (await alice.request('post', `/api/workforce/work/${reference}/perform`))
        .body,
    ).toEqual(held.body);
    expect(env.upstream.metrics.holds).toBe(1);
    const replacement = await alice.request('post', '/api/workforce/commands', {
      reference: randomUUID(),
      command,
    });
    expect(replacement.status).toBe(409);
    expect(replacement.body.code).toBe('RESOURCE_UNRESOLVED');
    expect(replacement.body.workReference).toBe(reference);
  });
  it('rejects an action challenge outside the published nonce-to-locator binding before any provider redirect', async () => {
    const env = await environment(),
      alice = env.actor(0);
    await alice.login();
    const reference = randomUUID();
    await alice.request('post', '/api/workforce/wallet/enrollment', {
      reference,
    });
    await alice.request('post', `/api/workforce/work/${reference}/perform`);
    env.upstream.controls.actionNonceMismatch = true;
    const before = env.upstream.metrics.providerExchanges;
    const rejected = await alice.request(
      'post',
      `/api/workforce/work/${reference}/authorize`,
    );
    expect(rejected.status).toBe(502);
    expect(rejected.body.authorizationUrl).toBeUndefined();
    expect(env.upstream.metrics.providerExchanges).toBe(before);
    expect(env.upstream.metrics.grants).toBe(0);
    expect(env.upstream.metrics.provisions).toBe(0);
  });
  it.each(['dedicated', 'shared'] as const)(
    '%s callback preserves a lost human-grant response as unknown across restart without replay or provisioning',
    async (mode) => {
      const env =
          mode === 'shared' ? await sharedEnvironment() : await environment(),
        alice = env.actor(0);
      await alice.login();
      const reference = randomUUID();
      await alice.request('post', '/api/workforce/wallet/enrollment', {
        reference,
      });
      await alice.request('post', `/api/workforce/work/${reference}/perform`);
      env.upstream.controls.failAfterGrant = true;
      const result = await alice.authorize(reference);
      expect(result.headers.location).toContain('authorization=failed');
      expect(result.headers.location).toContain(`work=${reference}`);
      expect(env.upstream.metrics.grants).toBe(1);
      await env.restart();
      expect(
        (await alice.request('get', `/api/workforce/work/${reference}`)).body
          .state,
      ).toBe('unknown');
      expect(
        (
          await alice.request(
            'post',
            `/api/workforce/work/${reference}/perform`,
          )
        ).status,
      ).toBe(409);
      expect(
        (
          await alice.request(
            'post',
            `/api/workforce/work/${reference}/authorize`,
          )
        ).status,
      ).toBe(409);
      expect(env.upstream.metrics.grants).toBe(1);
      expect(env.upstream.metrics.provisions).toBe(0);
    },
  );
  it.each(['dedicated', 'shared'] as const)(
    '%s callback completes two independent wallet enrollments, exact proposal signatures, quorum, explicit submission and authoritative fixture confirmation',
    async (mode) => {
      const env =
          mode === 'shared' ? await sharedEnvironment() : await environment(),
        alice = env.actor(0),
        bob = env.actor(1);
      await alice.login();
      await bob.login();
      await alice.enroll();
      await bob.enroll();
      const command = {
        kind: 'draft-transfer',
        walletId: env.upstream.vaultId,
        assetId: env.upstream.assetId,
        to: env.upstream.actors[1]!.account.address,
        amount: '1234567',
        memo: 'Controlled exact review',
      };
      const workRef = await alice.prepareCommand(command),
        draft = await alice.completeWork(workRef),
        proposalId = draft.body.resourceId;
      expect(env.upstream.metrics.drafts).toBe(1);
      expect(draft.body.state).toBe('drafted');
      await alice.signProposal(proposalId);
      const one = await alice.request('get', '/api/workforce/workspace');
      expect(one.body.workspace.wallets[0].proposals[0]).toMatchObject({
        state: 'partially_signed',
        signatures: 1,
        thresholdMet: false,
      });
      expect(
        (
          await alice.request('post', '/api/workforce/reviews', {
            resourceId: proposalId,
          })
        ).status,
      ).toBe(409);
      await bob.signProposal(proposalId);
      const two = await alice.request('get', '/api/workforce/workspace');
      expect(two.body.workspace.wallets[0].proposals[0]).toMatchObject({
        state: 'ready_to_execute',
        signatures: 2,
        thresholdMet: true,
      });
      expect(env.upstream.metrics.executions).toBe(0);
      const execute = await alice.prepareCommand({
        kind: 'execute-transfer',
        transferId: proposalId,
      });
      expect((await alice.completeWork(execute)).body.state).toBe('submitted');
      const pending = await alice.request('get', '/api/workforce/workspace');
      expect(pending.body.workspace.wallets[0].proposals[0].state).toBe(
        'submitted',
      );
      env.upstream.confirm(proposalId);
      const confirmed = await alice.request('get', '/api/workforce/workspace');
      expect(confirmed.body.workspace.wallets[0].proposals[0].state).toBe(
        'confirmed',
      );
      expect(confirmed.body.workspace.wallets[0].balances[0].raw).toBe(
        '98765433',
      );
      expect(env.upstream.metrics.signatures).toBe(2);
      expect(env.upstream.metrics.executions).toBe(1);
      expect(
        (await alice.request('post', '/api/workforce/logout')).status,
      ).toBe(204);
      expect(
        (await alice.request('get', '/api/workforce/workspace')).status,
      ).toBe(401);
      expect(
        (await bob.request('get', '/api/workforce/workspace')).status,
      ).toBe(200);
    },
  );
  it.each(['dedicated', 'shared'] as const)(
    '%s callback recovers the same saved login callback after restart without redeeming its provider code again',
    async (mode) => {
      const env =
          mode === 'shared' ? await sharedEnvironment() : await environment(),
        alice = env.actor(0);
      env.upstream.controls.failAfterSessionExchange = true;
      const start = await alice.request('post', '/api/workforce/login');
      const callback = env.upstream.authorize(start.body.authorizationUrl, 0);
      const result = await alice.request(
        'get',
        callback.pathname + callback.search,
      );
      expect(result.headers.location).toContain('login=recoverable');
      expect(env.upstream.metrics.providerExchanges).toBe(1);
      await env.restart();
      const retried = await alice.request('post', '/api/workforce/login/retry');
      expect(retried.status).toBe(200);
      const current = await alice.request('get', '/api/workforce/session');
      expect(current.body.staffId).toBe(env.upstream.actors[0]!.staffId);
      expect(env.upstream.metrics.providerExchanges).toBe(1);
      expect(env.upstream.metrics.sessionExchanges).toBe(2);
    },
  );
  it('revocation blocks a previously issued human grant and never resurrects its local session', async () => {
    const env = await environment(),
      alice = env.actor(0);
    await alice.login();
    const reference = randomUUID();
    await alice.request('post', '/api/workforce/wallet/enrollment', {
      reference,
    });
    await alice.request('post', `/api/workforce/work/${reference}/perform`);
    await alice.authorize(reference);
    env.upstream.controls.revokeActor = 0;
    expect(
      (await alice.request('post', `/api/workforce/work/${reference}/perform`))
        .status,
    ).toBe(401);
    expect(env.upstream.metrics.provisions).toBe(0);
    env.upstream.controls.revokeActor = -1;
    expect(
      (await alice.request('post', `/api/workforce/work/${reference}/perform`))
        .status,
    ).toBe(401);
    expect(env.upstream.metrics.provisions).toBe(0);
  });
  it('rejects Origin/CSRF/selector and cross-human saved-request attacks without issuing a financial request', async () => {
    const env = await environment(),
      alice = env.actor(0),
      bob = env.actor(1);
    await alice.login();
    await bob.login();
    const command = {
        kind: 'draft-transfer',
        walletId: env.upstream.vaultId,
        assetId: env.upstream.assetId,
        to: env.upstream.actors[1]!.account.address,
        amount: '1',
        memo: '',
      },
      reference = randomUUID();
    expect(
      (
        await alice.request(
          'post',
          '/api/workforce/commands',
          { reference, command },
          { csrf: 'wrong' },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await alice.request(
          'post',
          '/api/workforce/commands',
          { reference, command },
          { origin: 'https://unrelated.example' },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await alice.request('post', '/api/workforce/commands', {
          reference,
          command,
          staffId: env.upstream.actors[1]!.staffId,
        })
      ).status,
    ).toBe(400);
    await alice.prepareCommand(command, reference);
    expect(
      (await bob.request('get', `/api/workforce/work/${reference}`)).status,
    ).toBe(403);
    expect(
      (await bob.request('post', `/api/workforce/work/${reference}/perform`))
        .status,
    ).toBe(403);
    expect(
      (
        await alice.request('post', '/api/workforce/commands', {
          reference,
          command: { ...command, amount: '2' },
        })
      ).status,
    ).toBe(409);
    expect(env.upstream.metrics.drafts).toBe(0);
  });
  it.each(['dedicated', 'shared'] as const)(
    '%s callback rejects insufficient native AMR and another provider subject before completing a human grant',
    async (mode) => {
      const env =
          mode === 'shared' ? await sharedEnvironment() : await environment(),
        alice = env.actor(0);
      await alice.login();
      const reference = randomUUID();
      await alice.request('post', '/api/workforce/wallet/enrollment', {
        reference,
      });
      const pending = await alice.request(
        'post',
        `/api/workforce/work/${reference}/perform`,
      );
      expect(pending.body.code).toBe('HUMAN_AUTHORIZATION_REQUIRED');
      const weak = await alice.authorize(reference, { amr: ['pwd'] });
      expect(weak.headers.location).toContain('authorization=failed');
      expect(env.upstream.metrics.grants).toBe(0);
      const foreign = await alice.authorize(reference, { asActor: 1 });
      expect(foreign.headers.location).toContain('authorization=failed');
      expect(env.upstream.metrics.grants).toBe(0);
      expect(env.upstream.metrics.provisions).toBe(0);
      await alice.authorize(reference);
      expect(
        (
          await alice.request(
            'post',
            `/api/workforce/work/${reference}/perform`,
          )
        ).status,
      ).toBe(200);
      expect(env.upstream.metrics.provisions).toBe(1);
    },
  );
  it('retains only an exact first staff provisioning reservation and requires a new fresh Finish phase', async () => {
    async function dispatch(env: Awaited<ReturnType<typeof environment>>) {
      const alice = env.actor(0),
        reference = randomUUID();
      await alice.login();
      expect(
        (
          await alice.request('post', '/api/workforce/wallet/enrollment', {
            reference,
          })
        ).status,
      ).toBe(201);
      const perform = () =>
        alice.request('post', `/api/workforce/work/${reference}/perform`);
      expect((await perform()).body.code).toBe('HUMAN_AUTHORIZATION_REQUIRED');
      expect((await alice.authorize(reference)).status).toBe(303);
      return { alice, reference, perform, pending: await perform() };
    }
    const env = await environment();
    env.upstream.controls.provisionFailure = 'pending';
    const { alice, reference, perform, pending } = await dispatch(env);
    expect(pending.status).toBe(503);
    expect(pending.headers['retry-after']).toBe('1');
    expect(pending.body).toMatchObject({
      code: 'STAFF_MPC_PROVISIONING_PENDING',
      workReference: reference,
    });
    expect(Object.keys(pending.body).sort()).toEqual([
      'code',
      'message',
      'requestId',
      'workReference',
    ]);
    expect(env.upstream.metrics.provisions).toBe(1);
    expect(env.upstream.metrics.admissions).toBe(0);
    const workspace = () => alice.request('get', '/api/workforce/workspace');
    const wallet = (await workspace()).body.wallets[0];
    expect(wallet).toMatchObject({
      state: 'pending_provisioning',
      providerResolution: 'pending',
    });
    await env.restart();
    const read = () => alice.request('get', `/api/workforce/work/${reference}`);
    const retained = (await read()).body;
    expect(retained).toEqual({
      reference,
      state: 'completed',
      kind: 'provision-wallet',
      result: {
        kind: 'provision-wallet',
        status: 'pending_provider',
        walletId: wallet.id,
      },
    });
    expect((await perform()).status).toBe(409);
    const finish = randomUUID();
    const prepareFinish = () =>
      alice.request('post', '/api/workforce/wallet/enrollment', {
        reference: finish,
      });
    expect((await prepareFinish()).status).toBe(409);
    env.upstream.resolvePendingWallet(0);
    expect((await workspace()).body.wallets[0]).toMatchObject({
      id: wallet.id,
      providerResolution: 'resolved',
      address: null,
    });
    expect((await read()).body).toEqual(retained);
    expect(env.upstream.metrics.provisions).toBe(1);
    expect(env.upstream.metrics.grants).toBe(1);
    expect(env.upstream.metrics.providerExchanges).toBe(2);
    env.upstream.controls.provisionFailure = 'none';
    expect((await prepareFinish()).status).toBe(201);
    const finishPhase = () =>
      alice.request('post', `/api/workforce/work/${finish}/perform`);
    expect((await finishPhase()).body.code).toBe(
      'HUMAN_AUTHORIZATION_REQUIRED',
    );
    expect(env.upstream.metrics.provisions).toBe(1);
    expect((await alice.authorize(finish)).status).toBe(303);
    const issued = await finishPhase();
    expect(issued.status).toBe(200);
    expect(issued.body).toMatchObject({
      kind: 'hosted',
      workReference: finish,
    });
    expect(env.upstream.metrics.provisions).toBe(2);
    expect(env.upstream.metrics.grants).toBe(2);
    expect(env.upstream.metrics.registrations).toBe(0);
    expect((await workspace()).body.wallets[0].id).toBe(wallet.id);

    for (const [failure, observation] of [
      ['generic', 'own'],
      ['pending', 'foreign'],
      ['pending', 'unavailable'],
    ] as const) {
      const unsafe = await environment();
      unsafe.upstream.controls.provisionFailure = failure;
      unsafe.upstream.controls.pendingWalletRead = observation;
      const attempt = await dispatch(unsafe);
      expect(attempt.pending.status).toBe(502);
      expect(attempt.pending.headers['retry-after']).toBeUndefined();
      expect(
        (
          await attempt.alice.request(
            'get',
            `/api/workforce/work/${attempt.reference}`,
          )
        ).body.state,
      ).toBe('unknown');
      expect((await attempt.perform()).status).toBe(409);
      expect(unsafe.upstream.metrics.provisions).toBe(1);
    }
  });

  it('retains hosted action metadata across restart without persisting or replaying its launch URL', async () => {
    const env = await environment(),
      alice = env.actor(0);
    await alice.login();
    const first = randomUUID();
    await alice.request('post', '/api/workforce/wallet/enrollment', {
      reference: first,
    });
    const original = await alice.completeWork(first);
    expect(original.body.launch_url).toContain('https://sign.');
    const metadata = {
      kind: 'hosted',
      hostedActionId: original.body.hosted_action_id,
    };
    await env.restart();
    const replay = await alice.request(
      'post',
      `/api/workforce/work/${first}/perform`,
    );
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(metadata);
    expect(env.upstream.metrics.provisions).toBe(1);
    const rows = await pool.query(
      'SELECT reference,envelope FROM helper_records WHERE namespace=$1',
      [
        `treasury:workforce:${env.upstream.settings.provider.applicationId}:work`,
      ],
    );
    const cipher = new RecordCipher(
      'current',
      new Map([['current', env.upstream.settings.encryptionKey]]),
    );
    for (const row of rows.rows) {
      const plain = cipher.decrypt(
        row.envelope,
        JSON.stringify([
          `treasury:workforce:${env.upstream.settings.provider.applicationId}:work`,
          row.reference,
        ]),
      );
      expect(JSON.stringify(plain)).not.toContain(original.body.launch_url);
      expect(JSON.stringify(plain)).not.toContain('launch_url');
    }
    expect(JSON.stringify(rows.rows)).not.toMatch(
      /grant_token|session_token|SPS_SECRET_SENTINEL/,
    );
    const saved = await alice.request('get', `/api/workforce/work/${first}`);
    expect(saved.body.result).toEqual(metadata);
    expect(JSON.stringify(saved.body)).not.toMatch(
      /grant_token|session_token|proof_token|payload|SPS_SECRET_SENTINEL/,
    );
  });
  it('keeps accepted-response-loss unresolved across restart and never duplicates a draft', async () => {
    const env = await environment(),
      alice = env.actor(0);
    await alice.login();
    const reference = await alice.prepareCommand({
      kind: 'draft-transfer',
      walletId: env.upstream.vaultId,
      assetId: env.upstream.assetId,
      to: env.upstream.actors[1]!.account.address,
      amount: '1234567',
      memo: 'SPS_SECRET_SENTINEL_WORK',
    });
    await alice.request('post', `/api/workforce/work/${reference}/perform`);
    await alice.authorize(reference);
    env.upstream.controls.failAfterDraft = true;
    expect(
      (await alice.request('post', `/api/workforce/work/${reference}/perform`))
        .status,
    ).toBe(502);
    expect(env.upstream.metrics.drafts).toBe(1);
    await env.restart();
    expect(
      (await alice.request('get', `/api/workforce/work/${reference}`)).body
        .state,
    ).toBe('unknown');
    expect(
      (await alice.request('post', `/api/workforce/work/${reference}/perform`))
        .status,
    ).toBe(409);
    expect(env.upstream.metrics.drafts).toBe(1);
    const replacement = await alice.request('post', '/api/workforce/commands', {
      reference: randomUUID(),
      command: {
        kind: 'draft-transfer',
        walletId: env.upstream.vaultId,
        assetId: env.upstream.assetId,
        to: env.upstream.actors[1]!.account.address,
        amount: '1234567',
        memo: 'SPS_SECRET_SENTINEL_WORK',
      },
    });
    expect(replacement.status).toBe(409);
    expect(replacement.body.code).toBe('RESOURCE_UNRESOLVED');
    expect(replacement.body.workReference).toBe(reference);
    const existing = await alice.request('get', '/api/workforce/workspace');
    expect(existing.body.workspace.wallets[0].proposals).toHaveLength(1);
    expect(existing.body.workspace.wallets[0].proposals[0].state).toBe(
      'drafted',
    );
    // Explicit same-key recovery returns the existing draft; no second transfer or Safe nonce.
    const recovered = await alice.request(
      'post',
      `/api/workforce/work/${reference}/recover-draft`,
    );
    if (recovered.status === 409 && recovered.body.workReference) {
      await alice.authorize(reference);
      const resumed = await alice.request(
        'post',
        `/api/workforce/work/${reference}/perform`,
      );
      expect(resumed.status).toBe(200);
    } else expect(recovered.status).toBe(200);
    expect(env.upstream.metrics.drafts).toBe(1);
    expect(
      (await alice.request('get', `/api/workforce/work/${reference}`)).body
        .state,
    ).toBe('completed');
  });
});

// These are real local HTTP/SDK/PostgreSQL checks with a controlled provider, never live platform evidence.
const ledgerOperations = [
  'treasury.wallet.create',
  'treasury.signer.add',
  'treasury.signer.remove',
  'treasury.threshold.change',
  'treasury.revenue.designate',
];
function ledgerMaterial(
  env: Awaited<ReturnType<typeof environment>>,
  operation = ledgerOperations[0]!,
) {
  const u = env.upstream;
  if (
    operation === 'treasury.wallet.create' ||
    operation === 'tokenization.control_safe.create'
  )
    return {
      operation,
      request_body: {
        chain_id: u.chainId,
        name: 'Controlled New Safe',
        signer_staff_ids: u.actors.map((a) => a.staffId),
        threshold: 2,
        // This synthetic two-owner case explicitly exercises the API's warned path.
        acknowledged_unsafe: true,
      },
    };
  if (operation.startsWith('tokenization.erc'))
    return {
      operation,
      request_body: {
        chain_id: u.chainId,
        name: 'Controlled New Token',
        symbol: 'CNT',
        adminSafeAddress: u.settings.provider.issuerAdminSafeAddress!,
        accessControl: 'allowlist',
        ...(operation === 'tokenization.erc20.deploy' ? { decimals: 6 } : {}),
      },
    };
  if (operation === 'treasury.signer.add')
    return {
      operation,
      resource_id: u.vaultId,
      request_body: { staff_id: u.actors[1]!.staffId },
    };
  if (operation === 'treasury.signer.remove')
    return {
      operation,
      resource_id: u.vaultId,
      staff_id: u.actors[1]!.staffId,
      query: { acknowledged_unsafe: true },
    };
  if (operation === 'treasury.threshold.change')
    return {
      operation,
      resource_id: u.vaultId,
      request_body: { threshold: 2 },
    };
  return { operation, resource_id: u.vaultId };
}
async function prepareLedger(
  actor: ReturnType<Awaited<ReturnType<typeof environment>>['actor']>,
  command: unknown,
  reference = randomUUID(),
) {
  const response = await actor.request('post', '/api/workforce/requests', {
    reference,
    command,
  });
  expect(response.status).toBe(201);
  return reference;
}
function enableCreation(env: Awaited<ReturnType<typeof environment>>) {
  env.upstream.ledger.controls.creationOperations = ledgerOperations.filter(
    (v) => v.endsWith('.create') || v.endsWith('.deploy'),
  );
}
describe('RS08-RS14 mounted exact request journal and normal assignment continuation', () => {
  it('keeps creation disabled without the API-issued delegation and rejects mutation without CSRF', async () => {
    const env = await environment(),
      alice = env.actor(0);
    await alice.login();
    const setup = await alice.request('get', '/api/workforce/requests/setup');
    expect(setup.body.creationOperations).toEqual([]);
    expect(setup.body.chains[0].id).toBe(env.upstream.chainId);
    const material = ledgerMaterial(env);
    expect(
      (
        await alice.request('post', '/api/workforce/requests', {
          reference: randomUUID(),
          command: material,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await alice.request(
          'post',
          '/api/workforce/requests',
          { reference: randomUUID(), command: material },
          { csrf: 'wrong' },
        )
      ).status,
    ).toBe(403);
    expect(env.upstream.ledger.metrics.reservationCalls).toBe(0);
  });
  it('recovers one lost reservation with the retained key across restart, freezes its material and fences replacement', async () => {
    const env = await environment();
    enableCreation(env);
    const alice = env.actor(0);
    await alice.login();
    const command = ledgerMaterial(env),
      ref = await prepareLedger(alice, command);
    env.upstream.ledger.controls.failAfterReservation = true;
    expect(
      (await alice.request('post', `/api/workforce/work/${ref}/reserve`))
        .status,
    ).toBe(502);
    expect(env.upstream.ledger.metrics.reservations).toBe(1);
    await env.restart();
    expect(
      (await alice.request('get', `/api/workforce/work/${ref}`)).body.ledger
        .phase,
    ).toBe('reservation_unknown');
    const changed = structuredClone(command);
    if (
      'request_body' in changed &&
      changed.request_body &&
      'name' in changed.request_body
    )
      changed.request_body.name = 'Different Safe';
    expect(
      (
        await alice.request('post', '/api/workforce/requests', {
          reference: ref,
          command: changed,
        })
      ).status,
    ).toBe(409);
    const second = await prepareLedger(alice, command);
    expect(
      (await alice.request('post', `/api/workforce/work/${second}/reserve`))
        .status,
    ).toBe(409);
    const recovered = await alice.request(
      'post',
      `/api/workforce/work/${ref}/reserve`,
    );
    expect(recovered.status).toBe(200);
    expect(recovered.body.ledger.phase).toBe('reserved');
    expect(env.upstream.ledger.metrics).toMatchObject({
      reservations: 1,
      reservationCalls: 2,
      mutations: 0,
    });
  });
  it.each(ledgerOperations)(
    'mounts %s through the actual published method, one fresh grant and exact receipt',
    async (operation) => {
      const env = await environment();
      enableCreation(env);
      const alice = env.actor(0);
      await alice.login();
      const ref = await prepareLedger(alice, ledgerMaterial(env, operation));
      expect(
        (await alice.request('post', `/api/workforce/work/${ref}/reserve`))
          .status,
      ).toBe(200);
      const result = await alice.completeWork(ref);
      expect(result.body.ledger.phase).toBe('accepted');
      expect(result.body.ledger.receipt.settlement).toBe('unverified');
      expect(env.upstream.ledger.metrics.mutations).toBe(1);
      expect(env.upstream.metrics.grants).toBe(1);
      expect(
        (await alice.request('post', `/api/workforce/work/${ref}/perform`))
          .status,
      ).toBe(200);
      expect(env.upstream.ledger.metrics.mutations).toBe(1);
      const raw = JSON.stringify(result.body);
      expect(raw).not.toMatch(
        /session_token|refresh_token|provider_subject|SPS_SECRET_SENTINEL/,
      );
    },
  );
  it('reconciles a committed write after response loss without replay and requires assignment plus a new normal login', async () => {
    const env = await environment();
    enableCreation(env);
    const alice = env.actor(0),
      bob = env.actor(1);
    await alice.login();
    const ref = await prepareLedger(alice, ledgerMaterial(env));
    await alice.request('post', `/api/workforce/work/${ref}/reserve`);
    expect(
      (await alice.request('post', `/api/workforce/work/${ref}/perform`))
        .status,
    ).toBe(409);
    expect((await alice.authorize(ref)).status).toBe(303);
    env.upstream.ledger.controls.failAfterMutation = true;
    expect(
      (await alice.request('post', `/api/workforce/work/${ref}/perform`))
        .status,
    ).toBe(502);
    await env.restart();
    const recovered = await alice.request(
      'get',
      `/api/workforce/work/${ref}/receipt`,
    );
    expect(recovered.status).toBe(200);
    expect(recovered.body.ledger.phase).toBe('accepted');
    expect(recovered.body.ledger.requiresFreshLogin).toBe(true);
    const requestId = recovered.body.ledger.requestId;
    if (env.upstream.settings.starter === 'token-issuer')
      expect(recovered.body.ledger.receipt.resultReference.id).toMatch(/^tka_/);
    expect(
      (await alice.request('get', `/api/workforce/work/${ref}/lifecycle`))
        .status,
    ).toBe(409);
    expect((await alice.request('post', '/api/workforce/logout')).status).toBe(
      204,
    );
    await alice.login(ref);
    expect(
      (await alice.request('get', `/api/workforce/work/${ref}/lifecycle`))
        .status,
    ).toBe(403);
    env.upstream.ledger.assign(requestId, 0);
    env.upstream.ledger.activate(requestId);
    // Grants are a session snapshot: normal assignment alone cannot widen the old session.
    expect(
      (await alice.request('get', `/api/workforce/work/${ref}/lifecycle`))
        .status,
    ).toBe(403);
    await alice.request('post', '/api/workforce/logout');
    await alice.login(ref);
    const active = await alice.request(
      'get',
      `/api/workforce/work/${ref}/lifecycle`,
    );
    expect(active.status).toBe(200);
    expect(active.body.ledger.phase).toBe('resource_ready');
    expect(active.body.ledger.lifecycle.id).toBe(
      recovered.body.ledger.reservedResourceId,
    );
    expect(
      (await alice.request('post', `/api/workforce/work/${ref}/perform`))
        .status,
    ).toBe(200);
    expect(env.upstream.ledger.metrics.mutations).toBe(1);
    await bob.login(ref, false);
    expect(
      (await bob.request('get', `/api/workforce/work/${ref}`)).status,
    ).toBe(403);
  });
  it('holds without a product draft, pins immutable quorum material and requires deliberate ready-version review plus a NEW grant', async () => {
    const env = await environment();
    enableCreation(env);
    const alice = env.actor(0);
    await alice.login();
    env.upstream.ledger.controls.hold = true;
    const ref = await prepareLedger(alice, ledgerMaterial(env));
    await alice.request('post', `/api/workforce/work/${ref}/reserve`);
    const held = await alice.completeWork(ref);
    expect(held.body.ledger.phase).toBe('held');
    expect(env.upstream.ledger.metrics.mutations).toBe(0);
    expect(env.upstream.proposals.size).toBe(0);
    expect(env.upstream.ledger.createdWallets.size).toBe(0);
    const requestId = held.body.ledger.requestId,
      old = held.body.ledger.approval;
    env.upstream.ledger.approve(requestId);
    const ready = await alice.request(
      'get',
      `/api/workforce/work/${ref}/receipt`,
    );
    expect(ready.body.ledger.approval.version).toBe(old.version + 1);
    expect(
      (await alice.request('post', `/api/workforce/work/${ref}/perform`))
        .status,
    ).toBe(409);
    const { state: _state, ...pin } = ready.body.ledger.approval;
    expect(
      (
        await alice.request(
          'post',
          `/api/workforce/work/${ref}/approval-review`,
          { ...pin, version: old.version },
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await alice.request(
          'post',
          `/api/workforce/work/${ref}/approval-review`,
          pin,
        )
      ).status,
    ).toBe(200);
    const done = await alice.completeWork(ref);
    expect(done.body.ledger.phase).toBe('accepted');
    expect(done.body.ledger.approval.state).toBe('applied');
    expect(env.upstream.metrics.grants).toBe(2);
    expect(env.upstream.ledger.metrics.mutations).toBe(1);
  });
  it('rejects a mismatching receipt without clearing the durable fence or writing again', async () => {
    const env = await environment();
    enableCreation(env);
    const alice = env.actor(0);
    await alice.login();
    const ref = await prepareLedger(alice, ledgerMaterial(env));
    await alice.request('post', `/api/workforce/work/${ref}/reserve`);
    env.upstream.ledger.controls.corruptReceipt = true;
    expect(
      (await alice.request('get', `/api/workforce/work/${ref}/receipt`)).status,
    ).toBe(502);
    expect(
      (await alice.request('post', `/api/workforce/work/${ref}/perform`))
        .status,
    ).toBe(502);
    const second = await prepareLedger(alice, ledgerMaterial(env));
    expect(
      (await alice.request('post', `/api/workforce/work/${second}/reserve`))
        .status,
    ).toBe(409);
    expect(env.upstream.ledger.metrics.mutations).toBe(0);
  });
});

describe('RS15 exact treasury governance proposal continuation', () => {
  it('permits only its exact configuration proposal through independent signing/quorum, retains the parent fence until confirmed lifecycle', async () => {
    const env = await environment(),
      alice = env.actor(0),
      bob = env.actor(1);
    await alice.login();
    await bob.login();
    await alice.enroll();
    await bob.enroll();
    const ref = await prepareLedger(
      alice,
      ledgerMaterial(env, 'treasury.threshold.change'),
    );
    await alice.request('post', `/api/workforce/work/${ref}/reserve`);
    const accepted = await alice.completeWork(ref),
      id = accepted.body.ledger.receipt.resultReference.id;
    const draft = {
      kind: 'draft-transfer',
      walletId: env.upstream.vaultId,
      assetId: env.upstream.assetId,
      to: env.upstream.actors[1]!.account.address,
      amount: '1',
      memo: '',
    };
    const refuseReplacement = async () =>
      expect(
        (
          await alice.request('post', '/api/workforce/commands', {
            reference: randomUUID(),
            command: draft,
          })
        ).status,
      ).toBe(409);
    const p = env.upstream.proposals.get(id)!;
    expect(p.kind).toBe('change_threshold');
    p.kind = 'transfer';
    expect(
      (await alice.request('get', `/api/workforce/work/${ref}/receipt`)).status,
    ).toBe(403);
    await refuseReplacement();
    p.kind = 'change_threshold';
    await alice.signProposal(id);
    await bob.signProposal(id);
    const execute = await bob.prepareCommand({
      kind: 'execute-transfer',
      transferId: id,
    });
    const submitted = await bob.completeWork(execute);
    expect(submitted.body.state).toBe('submitted');
    await refuseReplacement();
    const pending = await alice.request(
      'get',
      `/api/workforce/work/${ref}/lifecycle`,
    );
    expect(pending.body.ledger.phase).toBe('accepted');
    await env.restart();
    await refuseReplacement();
    env.upstream.confirm(id);
    const confirmed = await alice.request(
      'get',
      `/api/workforce/work/${ref}/lifecycle`,
    );
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.ledger.lifecycle.state).toBe('confirmed');
    expect(confirmed.body.ledger.phase).toBe('resource_ready');
    expect(
      (
        await alice.request('post', '/api/workforce/commands', {
          reference: randomUUID(),
          command: draft,
        })
      ).status,
    ).toBe(201);
    expect(env.upstream.ledger.metrics.mutations).toBe(1);
    expect(env.upstream.metrics.executions).toBe(1);
  });
});

describe('RS16 exact explicitly allowed installation origin', () => {
  it('pins SDK discovery, authentication and reservation to the configured installation without any origin fallback', async () => {
    const origin = 'https://api.example.test';
    const signing = 'https://sign.example.test';
    const env = await environment(origin, undefined, signing);
    enableCreation(env);
    const alice = env.actor(0);
    await alice.login();
    const runtime = (await alice.request('get', '/api/workforce/runtime')).body;
    expect(runtime.apiOrigin).toBe(origin);
    expect(runtime.signingOrigin).toBe(signing);
    const ref = await prepareLedger(alice, ledgerMaterial(env));
    expect(
      (await alice.request('post', `/api/workforce/work/${ref}/reserve`))
        .status,
    ).toBe(200);
    expect(env.upstream.ledger.metrics.reservations).toBe(1);
    expect(env.upstream.ledger.metrics.mutations).toBe(0);
  });
});

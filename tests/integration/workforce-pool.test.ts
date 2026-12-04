import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import pg from 'pg';
import supertest from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createWorkforceApp } from '../../apps/api/src/sandbox/app.js';
import { RecordCipher } from '../../apps/api/src/persistence/cipher.js';
import { HelperStore } from '../../apps/api/src/persistence/helper-store.js';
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
  vi.restoreAllMocks();
  for (const app of apps) await app.close();
  apps.clear();
});
afterAll(async () => {
  for (const app of apps) await app.close();
  await pool.end();
});

type Upstream = Awaited<ReturnType<typeof workforceUpstream>>;
async function environment(wrap?: (upstream: Upstream) => typeof fetch) {
  const upstream = await workforceUpstream('treasury', databaseUrl);
  const app = await createWorkforceApp(upstream.settings, undefined, {
    fetchImpl: wrap ? wrap(upstream) : upstream.fetchImpl,
  });
  apps.add(app);
  function actor(index: number) {
    const cookies = new Map<string, string>();
    let csrf = '';
    async function request(
      method: 'get' | 'post',
      path: string,
      body?: unknown,
      options: { omitMainCookie?: boolean } = {},
    ) {
      let req = supertest(app.getHttpServer())[method](path);
      const cookie = [...cookies]
        .filter(
          ([name]) => !options.omitMainCookie || !name.endsWith('-workforce'),
        )
        .map(([name, value]) => `${name}=${value}`)
        .join('; ');
      if (cookie) req = req.set('Cookie', cookie);
      if (method === 'post')
        req = req
          .set('Origin', upstream.settings.origin)
          .set('X-Workforce-CSRF', csrf)
          .send(body ?? {});
      const result = await req;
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
    async function login() {
      const start = await request('post', '/api/workforce/login');
      expect(start.status).toBe(200);
      const callback = upstream.authorize(start.body.authorizationUrl, index);
      expect(
        (await request('get', callback.pathname + callback.search)).status,
      ).toBe(303);
      const session = await request('get', '/api/workforce/session');
      expect(session.body.staffId).toBe(upstream.actors[index]!.staffId);
      csrf = session.body.csrf;
    }
    async function authorize(workRef: string) {
      const start = await request(
        'post',
        `/api/workforce/work/${workRef}/authorize`,
      );
      expect(start.status).toBe(200);
      const callback = upstream.authorize(start.body.authorizationUrl, index);
      return request('get', callback.pathname + callback.search, undefined, {
        omitMainCookie: true,
      });
    }
    /** The opaque workforce session cookie value the SDK stores under. */
    function reference() {
      const entry = [...cookies].find(([name]) => name.endsWith('-workforce'));
      if (!entry) throw new Error('No workforce session cookie');
      return entry[1];
    }
    return {
      request,
      login,
      authorize,
      reference,
      get csrf() {
        return csrf;
      },
    };
  }
  return { upstream, actor };
}
type Actor = ReturnType<Awaited<ReturnType<typeof environment>>['actor']>;
/** Saves, reserves and completes one exact ledger configuration request with a fresh grant. */
async function acceptedThresholdChange(
  env: Awaited<ReturnType<typeof environment>>,
  alice: Actor,
) {
  const ref = randomUUID();
  expect(
    (
      await alice.request('post', '/api/workforce/requests', {
        reference: ref,
        command: {
          operation: 'treasury.threshold.change',
          resource_id: env.upstream.vaultId,
          request_body: { threshold: 2 },
        },
      })
    ).status,
  ).toBe(201);
  expect(
    (await alice.request('post', `/api/workforce/work/${ref}/reserve`)).status,
  ).toBe(200);
  expect(
    (await alice.request('post', `/api/workforce/work/${ref}/perform`)).body
      .code,
  ).toBe('HUMAN_AUTHORIZATION_REQUIRED');
  expect((await alice.authorize(ref)).status).toBe(303);
  const accepted = await alice.request(
    'post',
    `/api/workforce/work/${ref}/perform`,
  );
  expect(accepted.status).toBe(200);
  expect(accepted.body.ledger.phase).toBe('accepted');
  return ref;
}
function captureStderr() {
  const lines: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  vi.spyOn(process.stderr, 'write').mockImplementation(((
    chunk: string | Uint8Array,
    ...rest: unknown[]
  ) => {
    lines.push(String(chunk));
    return (write as (...args: unknown[]) => boolean)(chunk, ...rest);
  }) as typeof process.stderr.write);
  return lines;
}

describe('starter pool and session-lock regressions (PostgreSQL + controlled upstream; not live evidence)', () => {
  it('queues same-reference callers in process so lock waiters hold no pooled connection', async () => {
    const small = new pg.Pool({
      connectionString: databaseUrl,
      max: 3,
      connectionTimeoutMillis: 2000,
    });
    try {
      const store = new HelperStore<{ expiresAt: number }>(
        small,
        `pool-regression:${randomUUID()}`,
        new RecordCipher('current', new Map([['current', randomBytes(32)]])),
      );
      let peak = 0;
      const sample = setInterval(() => {
        peak = Math.max(peak, small.totalCount - small.idleCount);
      }, 5);
      const order: number[] = [];
      try {
        await Promise.all(
          Array.from({ length: 10 }, (_, index) =>
            store.runExclusive('one-reference', async () => {
              order.push(index);
              // Models an upstream call made while the record lock is held.
              await new Promise((resolve) => setTimeout(resolve, 250));
            }),
          ),
        );
      } finally {
        clearInterval(sample);
      }
      expect(order).toHaveLength(10);
      expect(peak).toBeLessThanOrEqual(1);
    } finally {
      await small.end();
    }
  }, 60_000);

  it('serves a burst of authenticated staff reads with a slow session endpoint without exhausting the pool', async () => {
    const env = await environment(),
      alice = env.actor(0);
    await alice.login();
    env.upstream.controls.sessionDelayMs = 1000;
    const checks = env.upstream.metrics.sessionChecks;
    const started = Date.now();
    const routes = [
      '/api/workforce/session',
      '/api/workforce/workspace',
      '/api/workforce/requests/setup',
    ];
    const results = await Promise.all(
      Array.from({ length: 21 }, (_, index) =>
        alice.request('get', routes[index % routes.length]!),
      ),
    );
    const elapsed = Date.now() - started;
    expect(results.map((result) => result.status)).toEqual(
      results.map(() => 200),
    );
    expect(results[0]!.body.staffId).toBe(env.upstream.actors[0]!.staffId);
    // Concurrent reads share in-flight validations instead of queueing one each on the session lock.
    expect(env.upstream.metrics.sessionChecks - checks).toBeLessThanOrEqual(6);
    expect(elapsed).toBeLessThan(12_000);
  }, 120_000);

  it('maps a local lock timeout to a retryable 503 and logs one bounded structured line', async () => {
    const env = await environment(),
      alice = env.actor(0);
    await alice.login();
    const lines = captureStderr();
    const holder = await pool.connect();
    try {
      await holder.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [
        JSON.stringify([
          `workforce:${env.upstream.settings.provider.applicationId}:sessions`,
          alice.reference(),
        ]),
      ]);
      const busy = await alice.request('get', '/api/workforce/workspace');
      expect(busy.status).toBe(503);
      expect(busy.body.code).toBe('LOCAL_STATE_BUSY');
      expect(busy.body.message).not.toMatch(/upstream/i);
      expect(busy.headers['retry-after']).toBe('2');
    } finally {
      await holder.query('SELECT pg_advisory_unlock_all()');
      holder.release();
    }
    const logged = lines
      .filter((line) => line.includes('"request_failed"'))
      .map((line) => JSON.parse(line));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      event: 'request_failed',
      method: 'GET',
      route: '/api/workforce/workspace',
      status: 503,
      failure: 'local',
      errorClass: 'DatabaseError',
      code: '55P03',
    });
    const text = lines.join('');
    expect(text).not.toContain(alice.reference());
    expect(text).not.toContain(alice.csrf);
    expect(text).not.toMatch(/xwfs_|xwfr_|xwfa_|xkv_test_|SPS_SECRET_SENTINEL/);
    expect(
      (await alice.request('get', '/api/workforce/workspace')).status,
    ).toBe(200);
  }, 60_000);

  it('refuses a logged-out session at once, without waiting on an upstream validation', async () => {
    const env = await environment(),
      alice = env.actor(0);
    await alice.login();
    expect(
      (await alice.request('get', '/api/workforce/workspace')).status,
    ).toBe(200);
    const cookie = alice.reference();
    expect((await alice.request('post', '/api/workforce/logout')).status).toBe(
      204,
    );
    env.upstream.controls.sessionDelayMs = 3000;
    const checks = env.upstream.metrics.sessionChecks;
    const started = Date.now();
    const replay = await supertest(apps.values().next().value!.getHttpServer())
      .get('/api/workforce/workspace')
      .set(
        'Cookie',
        `__Host-treasury-${env.upstream.settings.provider.applicationId.replaceAll('-', '')}-workforce=${cookie}`,
      );
    expect(replay.status).toBe(401);
    expect(Date.now() - started).toBeLessThan(1500);
    expect(env.upstream.metrics.sessionChecks).toBe(checks);
  }, 60_000);

  it('holds no advisory lock during staff read and receipt reconciliation upstream reads', async () => {
    let observe = false;
    const held: Record<string, number> = {};
    const env = await environment((upstream) => async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? 'GET';
      if (
        observe &&
        method === 'GET' &&
        url.origin === upstream.settings.apiUrl &&
        url.pathname !== '/v1/workforce-auth/session'
      ) {
        const locks = await pool.query(
          "SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND granted",
        );
        const name = url.pathname
          .replace(/(vlt|trf|mpc|stf)_[A-Za-z0-9]+/g, ':id')
          .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id');
        held[name] = Math.max(held[name] ?? 0, locks.rows[0].n);
      }
      return upstream.fetchImpl(input, init);
    });
    const alice = env.actor(0);
    await alice.login();
    const ref = await acceptedThresholdChange(env, alice);
    observe = true;
    expect(
      (await alice.request('get', '/api/workforce/workspace')).status,
    ).toBe(200);
    const receipt = await alice.request(
      'get',
      `/api/workforce/work/${ref}/receipt`,
    );
    expect(receipt.status).toBe(200);
    expect(receipt.body.ledger.phase).toBe('accepted');
    const lifecycle = await alice.request(
      'get',
      `/api/workforce/work/${ref}/lifecycle`,
    );
    expect(lifecycle.status).toBe(200);
    expect(lifecycle.body.ledger.lifecycle.kind).toBe('treasury_transfer');
    expect(
      (await alice.request('get', `/api/workforce/work/${ref}`)).status,
    ).toBe(200);
    observe = false;
    expect(Object.keys(held).sort()).toEqual([
      '/v1/treasury/assets',
      '/v1/treasury/transfers/:id',
      '/v1/treasury/wallets/:id',
      '/v1/treasury/wallets/:id/balance',
      '/v1/treasury/wallets/:id/transfers',
      '/v1/workforce-auth/me/wallets',
      '/v1/workforce-auth/requests/:id',
    ]);
    expect(held).toEqual(
      Object.fromEntries(Object.keys(held).map((name) => [name, 0])),
    );
    // Reconciliation still writes the observed outcome.
    expect(
      (await alice.request('get', `/api/workforce/work/${ref}`)).body.ledger
        .lifecycle,
    ).toMatchObject({ kind: 'treasury_transfer', state: 'drafted' });
    expect(env.upstream.ledger.metrics.mutations).toBe(1);
  }, 60_000);

  it('serializes concurrent identical reservations and transfer drafts to one upstream creation each', async () => {
    const env = await environment(),
      alice = env.actor(0);
    await alice.login();
    const ref = randomUUID();
    await alice.request('post', '/api/workforce/requests', {
      reference: ref,
      command: {
        operation: 'treasury.threshold.change',
        resource_id: env.upstream.vaultId,
        request_body: { threshold: 2 },
      },
    });
    const reserved = await Promise.all(
      Array.from({ length: 6 }, () =>
        alice.request('post', `/api/workforce/work/${ref}/reserve`),
      ),
    );
    expect(reserved.map((r) => r.status)).toEqual(reserved.map(() => 200));
    expect(env.upstream.ledger.metrics.reservations).toBe(1);

    // A separate vault workspace: the reserved configuration request above fences its own vault.
    const second = await environment(),
      bob = second.actor(0);
    await bob.login();
    const draft = randomUUID();
    expect(
      (
        await bob.request('post', '/api/workforce/commands', {
          reference: draft,
          command: {
            kind: 'draft-transfer',
            walletId: second.upstream.vaultId,
            assetId: second.upstream.assetId,
            to: second.upstream.actors[1]!.account.address,
            amount: '1',
            memo: '',
          },
        })
      ).status,
    ).toBe(201);
    expect(
      (await bob.request('post', `/api/workforce/work/${draft}/perform`)).body
        .code,
    ).toBe('HUMAN_AUTHORIZATION_REQUIRED');
    expect((await bob.authorize(draft)).status).toBe(303);
    const performed = await Promise.all(
      Array.from({ length: 6 }, () =>
        bob.request('post', `/api/workforce/work/${draft}/perform`),
      ),
    );
    expect(performed.map((r) => r.status)).toEqual(performed.map(() => 200));
    expect(new Set(performed.map((r) => r.body.resourceId)).size).toBe(1);
    expect(second.upstream.metrics.drafts).toBe(1);
  }, 60_000);
});

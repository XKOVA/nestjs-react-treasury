import { describe, expect, it } from 'vitest';
import pg from 'pg';
import { HttpException, type ArgumentsHost } from '@nestjs/common';
import { ZodError } from 'zod';
import { XKOVAApiError } from '@xkova/sdk';
import {
  WorkforceErrors,
  LOCAL_FAILURE_MESSAGE,
  SESSION_ENDED_MESSAGE,
  UPSTREAM_FAILURE_MESSAGE,
  UPSTREAM_UNAVAILABLE_MESSAGE,
} from '../../apps/api/src/sandbox/errors.js';
import {
  HumanActionRequired,
  StaffWalletProvisioningPending,
} from '../../apps/api/src/sandbox/work-state.js';
import {
  KeyedMutex,
  LocalLockTimeoutError,
} from '../../apps/api/src/persistence/local-lock.js';

const workRef = '6f4bd3c2-1d1b-4b8e-9a43-3f1f6c2f1a10';
function run(
  error: unknown,
  endSession?: (cookie: string | undefined) => Promise<string | undefined>,
) {
  const lines: string[] = [];
  const result: {
    status?: number;
    body?: Record<string, unknown>;
    headers: Record<string, string>;
  } = { headers: { 'X-Request-Id': 'req-1' } };
  const response = {
    getHeader: (name: string) => result.headers[name],
    setHeader: (name: string, value: string) => {
      result.headers[name] = value;
    },
    status(code: number) {
      result.status = code;
      return this;
    },
    json(body: Record<string, unknown>) {
      result.body = body;
      return this;
    },
  };
  const request = {
    method: 'GET',
    baseUrl: '',
    path: '/api/workforce/work/secret-looking-id/receipt',
    route: { path: '/api/workforce/work/:reference/receipt' },
    headers: { cookie: '__Host-treasury-workforce=opaque-reference' },
  };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => request,
    }),
  } as unknown as ArgumentsHost;
  const done = new WorkforceErrors(
    (line) => lines.push(line),
    endSession,
  ).catch(error, host);
  // The same object, so status and body written after an awaited session end are visible.
  return Object.assign(result, {
    done,
    lines: lines.map((line) => JSON.parse(line)),
  });
}

describe('workforce error mapping and request logging', () => {
  it('maps pool connect, lock and statement timeouts to a retryable local 503', () => {
    const lock = new pg.DatabaseError(
      'canceling statement due to lock timeout',
      0,
      'error',
    );
    lock.code = '55P03';
    const statement = new pg.DatabaseError(
      'canceling statement due to statement timeout',
      0,
      'error',
    );
    statement.code = '57014';
    for (const [error, code] of [
      [
        new Error('timeout exceeded when trying to connect'),
        'pool_connect_timeout',
      ],
      [lock, '55P03'],
      [statement, '57014'],
      [new LocalLockTimeoutError(), 'local_lock_timeout'],
    ] as const) {
      const result = run(error);
      expect(result.status).toBe(503);
      expect(result.body).toMatchObject({
        code: 'LOCAL_STATE_BUSY',
        message: LOCAL_FAILURE_MESSAGE,
        requestId: 'req-1',
      });
      expect(result.headers['Retry-After']).toBe('2');
      expect(result.lines).toEqual([
        expect.objectContaining({
          event: 'request_failed',
          route: '/api/workforce/work/:reference/receipt',
          status: 503,
          failure: 'local',
          code,
          requestId: 'req-1',
        }),
      ]);
    }
  });
  it('keeps the upstream 502 for upstream failures and logs only the safe code and correlation id', () => {
    const result = run(
      new XKOVAApiError({
        code: 'internal_error',
        message: 'private upstream detail',
        status: 500,
        correlationId: 'corr-123',
      }),
    );
    expect(result.status).toBe(502);
    expect(result.body).toMatchObject({
      code: 'HTTP_502',
      message: UPSTREAM_FAILURE_MESSAGE,
    });
    expect(result.headers['Retry-After']).toBeUndefined();
    expect(result.lines).toEqual([
      {
        event: 'request_failed',
        method: 'GET',
        route: '/api/workforce/work/:reference/receipt',
        status: 502,
        failure: 'upstream',
        errorClass: 'XKOVAApiError',
        code: 'internal_error',
        upstreamStatus: 500,
        correlationId: 'corr-123',
        requestId: 'req-1',
      },
    ]);
    expect(JSON.stringify(result.lines)).not.toMatch(
      /private upstream detail|opaque-reference|secret-looking-id/,
    );
    const other = run(new Error('Cannot replace a missing helper record'));
    expect(other.status).toBe(502);
    expect(other.lines[0]).toMatchObject({ errorClass: 'Error' });
    expect(JSON.stringify(other.lines)).not.toContain('missing helper record');
  });
  it('keeps published upstream, validation and workforce statuses unchanged', () => {
    const denied = run(
      new XKOVAApiError({
        code: 'forbidden',
        message: 'private',
        status: 403,
        correlationId: 'corr-403',
      }),
    );
    expect(denied.status).toBe(403);
    expect(denied.lines[0]).toMatchObject({
      status: 403,
      failure: 'upstream',
      upstreamStatus: 403,
    });
    const http = run(
      new HttpException('Sign in to the staff application', 401),
    );
    expect(http.status).toBe(401);
    expect(http.body).toMatchObject({
      code: 'HTTP_401',
      message: 'Sign in to the staff application',
    });
    expect(http.lines[0]).toMatchObject({ status: 401, failure: 'request' });
    expect(run(new ZodError([])).body).toMatchObject({
      message: 'Unexpected request fields',
    });
    const human = run(new HumanActionRequired(workRef));
    expect(human.status).toBe(409);
    expect(human.body).toMatchObject({
      code: 'HUMAN_AUTHORIZATION_REQUIRED',
      workReference: workRef,
    });
    const provisioning = run(new StaffWalletProvisioningPending(workRef, 1));
    expect(provisioning.status).toBe(503);
    expect(provisioning.body).toMatchObject({
      code: 'STAFF_MPC_PROVISIONING_PENDING',
      workReference: workRef,
    });
    expect(provisioning.headers['Retry-After']).toBe('1');
    expect(provisioning.lines[0]).toMatchObject({ failure: 'request' });
  });
  it('maps an upstream staff-session rejection to 401 SESSION_ENDED and ends the local session', async () => {
    const cookies: (string | undefined)[] = [];
    const result = run(
      new XKOVAApiError({
        code: 'workforce_auth_invalid',
        message: 'private upstream detail',
        status: 401,
        correlationId: 'corr-401',
      }),
      async (cookie) => {
        cookies.push(cookie);
        return '__Host-treasury-workforce=; Max-Age=0';
      },
    );
    await result.done;
    expect(cookies).toEqual(['__Host-treasury-workforce=opaque-reference']);
    expect(result.status).toBe(401);
    expect(result.body).toMatchObject({
      code: 'SESSION_ENDED',
      message: SESSION_ENDED_MESSAGE,
    });
    expect(result.headers['Set-Cookie']).toMatch(/Max-Age=0/);
    expect(result.lines[0]).toMatchObject({
      status: 401,
      failure: 'session',
      code: 'workforce_auth_invalid',
    });
    expect(JSON.stringify(result.body)).not.toMatch(
      /private upstream detail|workforce_auth/,
    );
    // Another upstream 401 is passed through unchanged and does not end the session.
    const other = run(
      new XKOVAApiError({
        code: 'unauthorized',
        message: 'x',
        status: 401,
        correlationId: 'corr-401',
      }),
      async () => {
        throw new Error('must not end the session');
      },
    );
    await other.done;
    expect(other.status).toBe(401);
    expect(other.body).toMatchObject({ code: 'HTTP_401' });
  });
  it('passes a platform service_unavailable through as 503 UPSTREAM_UNAVAILABLE with a validated Retry-After', () => {
    const busy = run(
      new XKOVAApiError({
        code: 'service_unavailable',
        message: 'private upstream detail',
        status: 503,
        correlationId: 'corr-503',
        retryAfter: '7',
      }),
    );
    expect(busy.status).toBe(503);
    expect(busy.body).toMatchObject({
      code: 'UPSTREAM_UNAVAILABLE',
      message: UPSTREAM_UNAVAILABLE_MESSAGE,
    });
    expect(busy.headers['Retry-After']).toBe('7');
    const invalid = run(
      new XKOVAApiError({
        code: 'service_unavailable',
        message: 'x',
        status: 503,
        correlationId: 'corr-503',
        retryAfter: 'not-a-delay',
      }),
    );
    expect(invalid.headers['Retry-After']).toBeUndefined();
    const other = run(
      new XKOVAApiError({
        code: 'internal_error',
        message: 'x',
        status: 503,
        correlationId: 'corr-503',
      }),
    );
    expect(other.status).toBe(502);
  });
  it('queues same-key work in process and bounds the wait', async () => {
    const mutex = new KeyedMutex(50);
    const order: string[] = [];
    let release!: () => void;
    const first = mutex.run('a', async () => {
      order.push('first');
      await new Promise<void>((resolve) => (release = resolve));
    });
    const timedOut = mutex.run('a', async () => order.push('never'));
    const other = mutex.run('b', async () => order.push('other'));
    await expect(timedOut).rejects.toBeInstanceOf(LocalLockTimeoutError);
    await other;
    const third = mutex.run('a', async () => order.push('third'));
    release();
    await first;
    await third;
    expect(order).toEqual(['first', 'other', 'third']);
  });
});

describe('documented 409 product refusals keep their status with a clear code', () => {
  it('maps idempotency_conflict and Safe nonce blocking without exposing the upstream message', async () => {
    const conflict = run(
      new XKOVAApiError({
        code: 'idempotency_conflict',
        message: 'SPS_SECRET_SENTINEL upstream text',
        status: 409,
        correlationId: 'corr-1',
      }),
    );
    await conflict.done;
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    expect(JSON.stringify(conflict.body)).not.toContain('SPS_SECRET_SENTINEL');
    const blocked = run(
      new XKOVAApiError({
        code: 'tokenization_safe_nonce_blocked',
        message: 'SPS_SECRET_SENTINEL upstream text',
        status: 409,
        correlationId: 'corr-2',
        details: {
          on_chain_safe_nonce: 4,
          blocking_operation_ids: [],
          blocking_operations: [],
          blocking_transfer_ids: ['trf_G1h2J3k4L5m6N7p8Q9r0S1'],
          blocking_transfers: [
            {
              transfer_id: 'trf_G1h2J3k4L5m6N7p8Q9r0S1',
              vault_id: 'vlt_fixture',
              safe_nonce: 4,
            },
          ],
          unreserved_safe_nonces: [],
          blocking_truncated: false,
          cancel_route:
            'POST /v1/tokenization/tokens/{id}/operations/{opId}/cancel',
          transfer_cancel_route: 'POST /v1/treasury/transfers/{id}/cancel',
        },
      }),
    );
    await blocked.done;
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({
      code: 'SAFE_NONCE_BLOCKED',
      blockers: {
        transfers: [{ id: 'trf_G1h2J3k4L5m6N7p8Q9r0S1' }],
        unreservedSafeNonces: [],
        truncated: false,
      },
    });
    expect(JSON.stringify(blocked.body)).not.toContain('SPS_SECRET_SENTINEL');
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MUTATION_TIMEOUT_MS,
  READ_TIMEOUT_MS,
  WorkforceRequestError,
  WorkforceRequestInterrupted,
  workforceRequest,
} from '../../apps/web/src/sandbox/client.js';

/** Never settles unless the request signal aborts, like a slow upstream. */
function hangingFetch() {
  return vi.fn(
    (_input: unknown, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      }),
  ) as unknown as typeof fetch;
}

describe('workforce web client budgets and failure types', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('gives mutations a long budget and reports an interrupted outcome, not a plain failure', async () => {
    expect(MUTATION_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000);
    const pending = workforceRequest('/api/workforce/work/x/perform', {
      body: {},
      fetchImpl: hangingFetch(),
    });
    const settled = vi.fn();
    pending.then(settled, settled);
    // Longer than the former 20 second budget that cut accepted mutations short.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(MUTATION_TIMEOUT_MS);
    const error = await pending.catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(WorkforceRequestInterrupted);
    expect(error).toMatchObject({ mutation: true, reason: 'timeout' });
  });

  it('bounds reads and maps a dropped connection to an interruption', async () => {
    const read = workforceRequest('/api/workforce/workspace', {
      fetchImpl: hangingFetch(),
    }).catch((reason) => reason);
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS + 1);
    expect(await read).toMatchObject({ mutation: false, reason: 'timeout' });
    const dropped = await workforceRequest('/api/workforce/commands', {
      body: {},
      fetchImpl: (async () => {
        throw new TypeError('Failed to fetch');
      }) as typeof fetch,
    }).catch((reason) => reason);
    expect(dropped).toBeInstanceOf(WorkforceRequestInterrupted);
    expect(dropped).toMatchObject({ mutation: true, reason: 'network' });
  });

  it('keeps an external abort as an abort', async () => {
    const controller = new AbortController();
    const read = workforceRequest('/api/workforce/session', {
      signal: controller.signal,
      fetchImpl: hangingFetch(),
    }).catch((reason) => reason);
    controller.abort();
    const error = await read;
    expect(error).not.toBeInstanceOf(WorkforceRequestInterrupted);
    expect((error as Error).name).toBe('AbortError');
  });

  it('recognizes an ended session and a platform outage with its Retry-After', async () => {
    const ended = await workforceRequest('/api/workforce/workspace', {
      fetchImpl: (async () =>
        Response.json(
          { code: 'SESSION_ENDED', message: 'x', requestId: 'r' },
          { status: 401 },
        )) as typeof fetch,
    }).catch((reason) => reason);
    expect(ended).toBeInstanceOf(WorkforceRequestError);
    expect(ended).toMatchObject({
      status: 401,
      code: 'SESSION_ENDED',
      sessionEnded: true,
      message: 'Your session ended. Sign in again.',
    });
    const outage = await workforceRequest('/api/workforce/workspace', {
      fetchImpl: (async () =>
        Response.json(
          { code: 'UPSTREAM_UNAVAILABLE', message: 'x', requestId: 'r' },
          { status: 503, headers: { 'Retry-After': '3' } },
        )) as typeof fetch,
    }).catch((reason) => reason);
    expect(outage).toMatchObject({
      status: 503,
      code: 'UPSTREAM_UNAVAILABLE',
      retryAfterMs: 3000,
      busy: false,
      sessionEnded: false,
    });
  });
});

import { describe, expect, it } from 'vitest';
import { workforceFixture } from '../support/workforce-fixture.js';
import {
  readWorkforceRequestReceipt,
  reserveWorkforceRequest,
  type WorkforceReservationInput,
} from '../../apps/api/src/sandbox/request-transport.js';
import { WorkforceReceiptRejected } from '../../apps/api/src/sandbox/request-receipt.js';

const requestId = '11111111-1111-4111-8111-111111111111';
const chainId = '22222222-2222-4222-8222-222222222222';
const walletId = 'vlt_A1b2C3d4E5f6G7h8J9k0L1';
const key = '33333333-3333-4333-8333-333333333333';
const input: WorkforceReservationInput = {
  operation: 'treasury.threshold.change',
  resource_id: walletId,
  request_body: { threshold: 2 },
};
const receipt = {
  request_id: requestId,
  request_kind: 'mutation',
  operation: input.operation,
  chain_id: chainId,
  target_resource_id: walletId,
  reserved_resource_id: null,
  operation_id: null,
  state: 'reserved',
  outcome: 'unresolved',
  assignment_required: false,
  approval: null,
  result_reference: null,
};
const expected = {
  requestId,
  operation: input.operation,
  chainId,
  targetResourceId: walletId,
};
async function login(fixture: Awaited<ReturnType<typeof workforceFixture>>) {
  const launch = await fixture.begin();
  return (await fixture.auth.complete(launch.callbackUrl, launch.state))
    .reference;
}

describe('RS07 actual published SDK11 transport with intercepted customer API, no actual provider/platform', () => {
  it('preserves one supplied key/body and reads the same exact receipt using current workforce authority', async () => {
    const calls: { path: string; method: string }[] = [];
    const fixture = await workforceFixture(undefined, async (url, options) => {
      if (!url.pathname.startsWith('/v1/workforce-auth/requests'))
        return undefined;
      const headers = new Headers(options?.headers);
      expect(headers.get('X-Workforce-Session')).toBeTruthy();
      expect(headers.has('X-Member-Session-Id')).toBe(false);
      expect(headers.has('X-XKOVA-Workforce-Request')).toBe(false);
      calls.push({ path: url.pathname, method: options!.method! });
      if (options?.method === 'POST') {
        expect(headers.get('Idempotency-Key')).toBe(key);
        expect(JSON.parse(String(options.body))).toEqual(input);
      } else expect(headers.has('Idempotency-Key')).toBe(false);
      return Response.json(receipt);
    });
    const reference = await login(fixture);
    const reserved = await fixture.auth.withResources(
      reference,
      undefined,
      (bound) => reserveWorkforceRequest(bound, input, key),
    );
    expect(reserved.request_id).toBe(requestId);
    const read = await fixture.auth.withResources(
      reference,
      undefined,
      (bound) => readWorkforceRequestReceipt(bound, expected),
    );
    expect(read.summary).toMatchObject({
      requestId,
      settlement: 'unverified',
      automaticRetryAllowed: false,
    });
    expect(calls).toEqual([
      { path: '/v1/workforce-auth/requests', method: 'POST' },
      { path: `/v1/workforce-auth/requests/${requestId}`, method: 'GET' },
    ]);
  });
  it('lets the SDK bind the exact reservation and grant to one mutation without leaking them into later resources', async () => {
    let mutations = 0;
    const grant = {
      grant_token: 'g'.repeat(43),
      expires_at: new Date(Date.now() + 60000).toISOString(),
    };
    const fixture = await workforceFixture(undefined, async (url, options) => {
      if (url.pathname !== `/v1/treasury/wallets/${walletId}/threshold`)
        return undefined;
      const headers = new Headers(options?.headers);
      expect(headers.get('X-XKOVA-Workforce-Request')).toBe(requestId);
      expect(headers.get('X-XKOVA-Human-Authorization')).toBe(
        grant.grant_token,
      );
      expect(headers.get('Idempotency-Key')).toBe(key);
      expect(JSON.parse(String(options?.body))).toEqual({ threshold: 2 });
      mutations++;
      return Response.json({ status: 'pending_approval' });
    });
    const reference = await login(fixture);
    const result = await fixture.auth.withRequestResources(
      reference,
      requestId,
      grant,
      (bound) =>
        bound.resources.treasury.changeThreshold(
          walletId,
          { threshold: 2 },
          { idempotencyKey: key },
        ),
    );
    expect(result).toEqual({ status: 'pending_approval' });
    expect(mutations).toBe(1);
    // The fixture's normal read rejects a retained human-authorization header.
    expect(
      (
        await fixture.auth.withResources(reference, undefined, (bound) =>
          bound.resources.treasury.getWallet(walletId),
        )
      ).id,
    ).toBe(walletId);
  });
  it('propagates an ambiguous reservation failure once, without a generated replacement key or automatic retry', async () => {
    let calls = 0;
    const fixture = await workforceFixture(undefined, async (url) => {
      if (url.pathname !== '/v1/workforce-auth/requests') return undefined;
      calls++;
      throw new Error('Controlled reservation response loss');
    });
    const reference = await login(fixture);
    await expect(
      fixture.auth.withResources(reference, undefined, (bound) =>
        reserveWorkforceRequest(bound, input, key),
      ),
    ).rejects.toThrow();
    expect(calls).toBe(1);
  });
  it('denies a changed returned request before providing a local receipt summary', async () => {
    const fixture = await workforceFixture(undefined, async (url) =>
      url.pathname === `/v1/workforce-auth/requests/${requestId}`
        ? Response.json({ ...receipt, request_id: key })
        : undefined,
    );
    const reference = await login(fixture);
    await expect(
      fixture.auth.withResources(reference, undefined, (bound) =>
        readWorkforceRequestReceipt(bound, expected),
      ),
    ).rejects.toThrow(WorkforceReceiptRejected);
  });
  it('rejects an invalid retained UUID before creating request-bound resources', async () => {
    const fixture = await workforceFixture();
    const reference = await login(fixture);
    let invoked = false;
    await expect(
      fixture.auth.withRequestResources(
        reference,
        'not-a-request',
        undefined,
        async () => {
          invoked = true;
        },
      ),
    ).rejects.toThrow();
    expect(invoked).toBe(false);
  });
});

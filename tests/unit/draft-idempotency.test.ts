import { describe, expect, it } from 'vitest';
import { XKOVAApiError } from '@xkova/sdk';
import {
  workforceProduct,
  type BoundWorkforce,
  type ProductCommand,
} from '../../apps/api/src/sandbox/product.js';
import type { WorkforceRuntimeSettings } from '../../apps/api/src/sandbox/config.js';
import {
  classifyProductRefusal,
  IDEMPOTENCY_CONFLICT_MESSAGE,
  SAFE_NONCE_BLOCKED_MESSAGE,
} from '../../apps/api/src/sandbox/errors.js';

const walletId = 'vlt_A1b2C3d4E5f6G7h8J9k0L1';
const assetId = 'ast_B1c2D3e4F5g6H7j8K9m0N1';
const tenantId = '7a9c1f0e-2b4d-4e6f-8a1b-3c5d7e9f1a2b';
const recipient = `0x${'2'.repeat(40)}`;
const settings = {
  starter: 'treasury',
  provider: { tenantId, allowedChainRefs: ['43113'] },
} as unknown as WorkforceRuntimeSettings;
const draft: ProductCommand = {
  kind: 'draft-transfer',
  walletId,
  to: recipient,
  assetId,
  amount: '1234567',
  memo: 'Synthetic payroll',
};

/**
 * Controlled XKOVA treasury double with the published draft idempotency rule (platform cd431f8d8):
 * same key + same body returns the existing draft, same key + different body is 409
 * idempotency_conflict, and no key drafts a new transfer every time. Never live evidence.
 */
function upstream() {
  const byKey = new Map<string, { body: string; draft: object }>();
  const state = {
    drafts: 0,
    keys: [] as (string | undefined)[],
    loseNextResponse: false,
    openProposals: [] as { state: string; treasury_wallet_id: string }[],
  };
  const chain = { kind: 'evm', is_testnet: true, ref: '43113' };
  const treasury = {
    getWallet: async (id: string) => ({
      id,
      tenant_id: tenantId,
      chain,
      chain_id: 'chain-43113',
    }),
    listAssets: async () => ({
      data: [{ id: assetId, chain_id: 'chain-43113', is_stable: true }],
    }),
    listTransfers: async () => ({
      data: state.openProposals,
      has_more: false,
    }),
    draftTransfer: async (
      wallet: string,
      body: Record<string, string>,
      opts?: { idempotencyKey?: string },
    ) => {
      state.keys.push(opts?.idempotencyKey);
      const serialized = JSON.stringify(body);
      const prior = opts?.idempotencyKey
        ? byKey.get(opts.idempotencyKey)
        : undefined;
      if (prior && prior.body !== serialized)
        throw new XKOVAApiError({
          code: 'idempotency_conflict',
          message: 'Controlled conflict',
          status: 409,
          correlationId: 'corr-1',
        });
      let created = prior?.draft;
      if (!created) {
        state.drafts++;
        created = {
          id: `trf_${String(state.drafts).padStart(22, 'G')}`,
          treasury_wallet_id: wallet,
          to_address: body.to,
          amount: body.amount,
          state: 'drafted',
        };
        if (opts?.idempotencyKey)
          byKey.set(opts.idempotencyKey, { body: serialized, draft: created });
        state.openProposals.push({
          state: 'drafted',
          treasury_wallet_id: wallet,
        });
      }
      if (state.loseNextResponse) {
        state.loseNextResponse = false;
        throw new Error('Controlled timeout after acceptance');
      }
      return created;
    },
  };
  const bound = {
    session: {
      material: {
        session: {
          resource_grants: {
            treasury_wallet_ids: [walletId],
            customer_token_ids: [],
          },
        },
      },
    },
    resources: { treasury },
  } as unknown as BoundWorkforce;
  return { bound, state };
}

describe('C3 treasury draft idempotency with a stable per-draft key', () => {
  it('sends the saved key and reuses it after a timeout, returning the existing draft without a second nonce', async () => {
    const { bound, state } = upstream();
    const product = workforceProduct(settings);
    const key = '6f4bd3c2-1d1b-4b8e-9a43-3f1f6c2f1a10';
    state.loseNextResponse = true;
    await expect(
      product.execute(bound, draft, key, async () => {}),
    ).rejects.toThrow('Controlled timeout');
    expect(state.drafts).toBe(1);
    // A plain replay is refused locally: the open proposal may be this request's own.
    await expect(
      product.execute(bound, draft, key, async () => {}),
    ).rejects.toThrow('Complete or reconcile the existing vault operation');
    const recovered = await product.execute(bound, draft, key, async () => {}, {
      recoverDraft: true,
    });
    expect(recovered).toEqual({
      resourceId: `trf_${'G'.repeat(21)}1`,
      state: 'drafted',
    });
    expect(state.drafts).toBe(1);
    expect(state.keys).toEqual([key, key]);
  });

  it('documents why the key matters: without one every retry drafts another transfer', async () => {
    const { bound, state } = upstream();
    const resources = bound.resources as unknown as {
      treasury: {
        draftTransfer: (w: string, b: object, o?: object) => Promise<unknown>;
      };
    };
    await resources.treasury.draftTransfer(walletId, { to: recipient });
    await resources.treasury.draftTransfer(walletId, { to: recipient });
    expect(state.drafts).toBe(2);
  });

  it('surfaces 409 idempotency_conflict for the same key with a different body', async () => {
    const { bound } = upstream();
    const product = workforceProduct(settings);
    const key = '1d2e3f40-5a6b-4c7d-8e9f-a0b1c2d3e4f5';
    await product.execute(bound, draft, key, async () => {});
    const changed = { ...draft, amount: '7654321' };
    const error = await product
      .execute(bound, changed, key, async () => {}, { recoverDraft: true })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(XKOVAApiError);
    expect(classifyProductRefusal(error)).toEqual({
      code: 'IDEMPOTENCY_CONFLICT',
      message: IDEMPOTENCY_CONFLICT_MESSAGE,
    });
  });

  it('refuses recovery for anything other than a draft and a replayed draft that changed', async () => {
    const { bound } = upstream();
    const product = workforceProduct(settings);
    await expect(
      product.execute(
        bound,
        { kind: 'execute-transfer', transferId: 'trf_x' },
        'k',
        async () => {},
        { recoverDraft: true },
      ),
    ).rejects.toThrow('Only a saved transfer draft');
    const resources = bound.resources as unknown as {
      treasury: { draftTransfer: unknown };
    };
    resources.treasury.draftTransfer = async () => ({
      id: 'trf_other',
      treasury_wallet_id: walletId,
      to_address: `0x${'3'.repeat(40)}`,
      amount: draft.kind === 'draft-transfer' ? draft.amount : '',
      state: 'drafted',
    });
    await expect(
      product.execute(bound, draft, 'k2', async () => {}, {
        recoverDraft: true,
      }),
    ).rejects.toThrow('does not match this saved request');
  });
});

describe('C4 Safe nonce blocking refusals', () => {
  const blocked = (
    details?: Record<string, unknown>,
    code = 'tokenization_safe_nonce_blocked',
  ) =>
    new XKOVAApiError({
      code,
      message: 'Controlled refusal',
      status: 409,
      correlationId: 'corr-2',
      details: {
        on_chain_safe_nonce: 4,
        blocking_operation_ids: [],
        blocking_operations: [],
        blocking_transfer_ids: [],
        blocking_transfers: [],
        unreserved_safe_nonces: [],
        blocking_truncated: false,
        cancel_route:
          'POST /v1/tokenization/tokens/{id}/operations/{opId}/cancel',
        transfer_cancel_route: 'POST /v1/treasury/transfers/{id}/cancel',
        ...details,
      },
    });

  it.each([
    'tokenization_safe_nonce_blocked',
    'treasury_transfer_nonce_blocked',
  ])(
    'maps %s through the shared shape, preserving the prefixed blocker IDs',
    (code) => {
      const result = classifyProductRefusal(
        blocked(
          {
            on_chain_safe_nonce: 4,
            blocking_operation_ids: ['tkop_A1b2C3d4E5f6G7h8J9k0L1'],
            blocking_transfer_ids: ['trf_G1h2J3k4L5m6N7p8Q9r0S1'],
            blocking_operations: [
              {
                operation_id: 'tkop_A1b2C3d4E5f6G7h8J9k0L1',
                customer_token_id: 'ctk_B1c2D3e4F5g6H7j8K9m0N1',
                kind: 'set_policy',
                safe_nonce: 4,
              },
            ],
            blocking_transfers: [
              {
                transfer_id: 'trf_G1h2J3k4L5m6N7p8Q9r0S1',
                vault_id: walletId,
                safe_nonce: 5,
              },
            ],
            unreserved_safe_nonces: [6],
            blocking_truncated: false,
            cancel_route:
              'POST /v1/tokenization/tokens/{id}/operations/{opId}/cancel',
          },
          code,
        ),
      );
      expect(result).toEqual({
        code: 'SAFE_NONCE_BLOCKED',
        message: SAFE_NONCE_BLOCKED_MESSAGE,
        blockers: {
          operations: [
            {
              id: 'tkop_A1b2C3d4E5f6G7h8J9k0L1',
              kind: 'set_policy',
              safeNonce: '4',
            },
          ],
          transfers: [
            {
              id: 'trf_G1h2J3k4L5m6N7p8Q9r0S1',
              vaultId: walletId,
              safeNonce: '5',
            },
          ],
          unreservedSafeNonces: ['6'],
          truncated: false,
        },
      });
    },
  );

  it('omits recovery instructions for a malformed details response', () => {
    const result = classifyProductRefusal(
      blocked({ blocking_operations: [{ operation_id: '<script>' }] }),
    );
    expect(result).toBeUndefined();
  });

  it('rejects older ID-only treasury details and ignores unrelated errors', () => {
    expect(
      classifyProductRefusal(
        new XKOVAApiError({
          code: 'treasury_transfer_nonce_blocked',
          message: 'Controlled refusal',
          status: 409,
          correlationId: 'corr-3',
          details: { blocking_operation_ids: ['tkop_A1b2C3d4E5f6G7h8J9k0L1'] },
        }),
      ),
    ).toBeUndefined();
    expect(
      classifyProductRefusal(
        new XKOVAApiError({
          code: 'conflict',
          message: 'Other',
          status: 409,
          correlationId: 'corr-4',
        }),
      ),
    ).toBeUndefined();
    expect(classifyProductRefusal(new Error('plain'))).toBeUndefined();
  });
});

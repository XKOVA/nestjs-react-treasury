import { describe, expect, it, vi } from 'vitest';
import {
  ledgerCommand,
  ledgerSetup,
} from '../../packages/contracts/src/ledger.js';
import { workforceProduct } from '../../apps/api/src/sandbox/product.js';

// Public-shape source regressions only. No provider, browser, database or real actor.
describe('canonical workforce chain and Safe creation contracts', () => {
  it('accepts 1-of-3 and 2-of-4 without unsafe acknowledgement and rejects undersized buffers', () => {
    const ids = [1, 2, 3, 4].map((n) => `stf_${'0'.repeat(21)}${n}`);
    for (const operation of [
      'tokenization.control_safe.create',
      'treasury.wallet.create',
    ]) {
      const material = (count: number, threshold: number) => ({
        operation,
        request_body: {
          chain_id: '11111111-1111-4111-8111-111111111111',
          name: 'Controlled Source Safe',
          signer_staff_ids: ids.slice(0, count),
          threshold,
        },
      });
      expect(ledgerCommand.safeParse(material(3, 1)).success).toBe(true);
      expect(ledgerCommand.safeParse(material(4, 2)).success).toBe(true);
      expect(ledgerCommand.safeParse(material(2, 1)).success).toBe(false);
      expect(ledgerCommand.safeParse(material(2, 2)).success).toBe(false);
      expect(ledgerCommand.safeParse(material(3, 3)).success).toBe(false);
    }
  });
  it('uses the exact decimal public chain reference in strict setup and resource validation', async () => {
    const chain = {
      id: '11111111-1111-4111-8111-111111111111',
      ref: '43113',
      name: 'Controlled Fuji',
    };
    expect(
      ledgerSetup.safeParse({
        creationOperations: [],
        chains: [chain],
        safes: [],
        signerRemovalAvailable: true,
      }).success,
    ).toBe(true);
    expect(
      ledgerSetup.safeParse({
        creationOperations: [],
        chains: [{ ...chain, ref: 'eip155:43113' }],
        safes: [],
        signerRemovalAvailable: true,
      }).success,
    ).toBe(false);
    const descriptor = {
      ref: '43113',
      kind: 'evm',
      is_testnet: true,
      name: 'Controlled Fuji',
      native_symbol: 'AVAX',
    };
    const settings = {
      starter: 'token-issuer',
      provider: { tenantId: 'controlled-tenant', allowedChainRefs: ['43113'] },
    };
    const bound = {
      session: {
        material: {
          session: {
            resource_grants: {
              customer_token_ids: ['controlled-token'],
              treasury_wallet_ids: [],
            },
          },
        },
      },
      resources: {
        tokenization: {
          retrieve: async () => ({ id: 'controlled-token', chain: descriptor }),
        },
      },
    };
    const product = workforceProduct(settings as never);
    await expect(
      product.fence(bound as never, {
        kind: 'pause',
        tokenId: 'controlled-token',
      }),
    ).resolves.toBe('token:controlled-token');
    descriptor.ref = 'eip155:43113';
    await expect(
      product.fence(bound as never, {
        kind: 'pause',
        tokenId: 'controlled-token',
      }),
    ).rejects.toThrow();
  });
});

describe('SDK lifecycle guards before workforce mutations', () => {
  it.each([
    'drafted',
    'partially_signed',
    'ready_to_execute',
    'submission_pending',
    'submitted',
    'future_review_state',
  ])('keeps an existing vault proposal fenced at %s', async (state) => {
    const chain = { ref: '43113', kind: 'evm', is_testnet: true };
    const beforeMutation = vi.fn();
    const draftTransfer = vi.fn();
    const product = workforceProduct({
      starter: 'treasury',
      provider: { tenantId: 'controlled-tenant', allowedChainRefs: ['43113'] },
    } as never);
    const bound = {
      session: {
        material: {
          session: {
            resource_grants: { treasury_wallet_ids: ['controlled-vault'] },
          },
        },
      },
      resources: {
        treasury: {
          getWallet: async () => ({
            id: 'controlled-vault',
            tenant_id: 'controlled-tenant',
            chain_id: 'controlled-chain',
            chain,
          }),
          listAssets: async () => ({
            data: [
              {
                id: 'controlled-asset',
                chain_id: 'controlled-chain',
                is_stable: true,
              },
            ],
          }),
          listTransfers: async () => ({ data: [{ state }], has_more: false }),
          draftTransfer,
        },
      },
    };
    await expect(
      product.execute(
        bound as never,
        {
          kind: 'draft-transfer',
          walletId: 'controlled-vault',
          assetId: 'controlled-asset',
          to: '0x1111111111111111111111111111111111111111',
          amount: '1',
          memo: '',
        },
        'controlled-key',
        beforeMutation,
      ),
    ).rejects.toThrow('existing vault operation');
    expect(beforeMutation).not.toHaveBeenCalled();
    expect(draftTransfer).not.toHaveBeenCalled();
  });

  it.each([
    'pending_sign',
    'submission_pending',
    'relayed',
    'future_review_state',
  ])('keeps an existing token operation fenced at %s', async (status) => {
    const beforeMutation = vi.fn();
    const mint = vi.fn();
    const product = workforceProduct({
      starter: 'token-issuer',
      provider: { allowedChainRefs: ['43113'] },
    } as never);
    const bound = {
      session: {
        material: {
          session: {
            resource_grants: { customer_token_ids: ['controlled-token'] },
          },
        },
      },
      resources: {
        tokenization: {
          retrieve: async () => ({
            id: 'controlled-token',
            chain: { ref: '43113', kind: 'evm', is_testnet: true },
          }),
          listOperations: async () => ({ data: [{ status }] }),
          mint,
        },
      },
    };
    await expect(
      product.execute(
        bound as never,
        {
          kind: 'mint',
          tokenId: 'controlled-token',
          to: '0x1111111111111111111111111111111111111111',
          amount: '1',
        },
        'controlled-key',
        beforeMutation,
      ),
    ).rejects.toThrow('existing token operation');
    expect(beforeMutation).not.toHaveBeenCalled();
    expect(mint).not.toHaveBeenCalled();
  });
});

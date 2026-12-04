import { describe, expect, it } from 'vitest';
import {
  inspectWorkforceRequestReceipt,
  WorkforceReceiptRejected,
  type WorkforceReceiptExpectation,
} from '../../apps/api/src/sandbox/request-receipt.js';

const requestId = '11111111-1111-4111-8111-111111111111';
const chainId = '22222222-2222-4222-8222-222222222222';
const tokenId = 'ctk_A1b2C3d4E5f6G7h8J9k0L1';
const walletId = 'vlt_A1b2C3d4E5f6G7h8J9k0L1';
const operationId = 'tkop_A1b2C3d4E5f6G7h8J9k0L1';
const pin = {
  approval_request_id: 'areq_A1b2C3d4E5f6G7h8J9k0L1',
  fingerprint: 'synthetic-pinned-review',
  requirement_version: 1,
  version: 1,
};
const expected: WorkforceReceiptExpectation = {
  requestId,
  operation: 'tokenization.erc20.deploy',
  chainId,
  targetResourceId: null,
  reservedResourceId: tokenId,
  operationId,
};
function fixture(overrides: Record<string, unknown> = {}) {
  return {
    request_id: requestId,
    request_kind: 'creation',
    operation: expected.operation,
    chain_id: chainId,
    target_resource_id: null,
    reserved_resource_id: tokenId,
    operation_id: operationId,
    state: 'reserved',
    outcome: 'unresolved',
    assignment_required: true,
    approval: null,
    result_reference: null,
    ...overrides,
  };
}

describe('RS01-RS06 public receipt reader only; no actual platform', () => {
  it.each([
    ['reserved', 'unresolved', 'Request Outcome Unresolved'],
    ['held', 'no_effect', 'Governance Approval Pending'],
    ['committed', 'accepted', 'Local Request Accepted'],
  ] as const)(
    'keeps %s/%s separate from settlement and retry authority',
    (state, outcome, title) => {
      const result = inspectWorkforceRequestReceipt(
        fixture({ state, outcome }),
        expected,
      );
      expect(result.summary).toMatchObject({
        requestId,
        state,
        outcome,
        title,
        assignmentRequired: true,
        settlement: 'unverified',
        automaticRetryAllowed: false,
      });
    },
  );
  it.each([
    { request_id: '33333333-3333-4333-8333-333333333333' },
    { operation: 'tokenization.erc721.deploy' },
    { chain_id: '33333333-3333-4333-8333-333333333333' },
    { target_resource_id: walletId },
    { request_kind: 'mutation' },
    { reserved_resource_id: 'ctk_B1c2D3e4F5g6H7j8K9m0N1' },
    { operation_id: 'tkop_B1c2D3e4F5g6H7j8K9m0N1' },
  ])(
    'rejects a receipt outside its retained operation/chain/resource identity: %j',
    (change) => {
      expect(() =>
        inspectWorkforceRequestReceipt(fixture(change), expected),
      ).toThrow(WorkforceReceiptRejected);
    },
  );
  it.each([
    'treasury.transfer.draft',
    'treasury.transfer.execute',
    'tokenization.erc20.mint',
    'tokenization.access.pause',
  ])('does not generalize the nine-operation ledger to %s', (operation) => {
    expect(() =>
      inspectWorkforceRequestReceipt(fixture({ operation }), expected),
    ).toThrow(WorkforceReceiptRejected);
  });
  it('accepts a governed mutation only for the retained exact target', () => {
    const binding: WorkforceReceiptExpectation = {
      requestId,
      operation: 'treasury.threshold.change',
      chainId,
      targetResourceId: walletId,
    };
    const r = fixture({
      operation: binding.operation,
      request_kind: 'mutation',
      target_resource_id: walletId,
      reserved_resource_id: null,
      operation_id: null,
    });
    expect(inspectWorkforceRequestReceipt(r, binding).summary.operation).toBe(
      binding.operation,
    );
    expect(() =>
      inspectWorkforceRequestReceipt(
        { ...r, target_resource_id: 'vlt_B1c2D3e4F5g6H7j8K9m0N1' },
        binding,
      ),
    ).toThrow(WorkforceReceiptRejected);
  });
  it.each([
    { approval_request_id: 'areq_B1c2D3e4F5g6H7j8K9m0N1' },
    { fingerprint: 'changed-review' },
    { requirement_version: 2 },
    { version: 2 },
  ])('rejects a changed pinned approval: %j', (change) => {
    const r = fixture({
      state: 'held',
      outcome: 'no_effect',
      approval: { ...pin, ...change, state: 'pending' },
    });
    expect(() =>
      inspectWorkforceRequestReceipt(r, { ...expected, approvalPin: pin }),
    ).toThrow(WorkforceReceiptRejected);
  });
  it('retains a matching approval pin and rejects its disappearance without clearing a fence', () => {
    const r = fixture({
      state: 'held',
      outcome: 'no_effect',
      approval: { ...pin, state: 'pending' },
    });
    const result = inspectWorkforceRequestReceipt(r, {
      ...expected,
      approvalPin: pin,
    });
    expect(result.approvalPin).toEqual(pin);
    expect(result.summary).toMatchObject({
      approvalReference: pin.approval_request_id,
      automaticRetryAllowed: false,
      settlement: 'unverified',
    });
    expect(() =>
      inspectWorkforceRequestReceipt(
        { ...r, approval: null },
        { ...expected, approvalPin: pin },
      ),
    ).toThrow(WorkforceReceiptRejected);
  });
  it('never projects raw receipt contents as settlement, authority or browser data', () => {
    const r = fixture({
      state: 'committed',
      outcome: 'accepted',
      result_reference: { resource_kind: 'customer_token', id: tokenId },
      receipt: {
        state: 'confirmed',
        private_data: 'SYNTHETIC_DO_NOT_PROJECT',
        action_grant: 'SYNTHETIC_NOT_AUTHORITY',
      },
    });
    const result = inspectWorkforceRequestReceipt(r, expected);
    expect(result.summary.resultReference).toEqual({
      resource_kind: 'customer_token',
      id: tokenId,
    });
    expect(result.summary.settlement).toBe('unverified');
    expect(JSON.stringify(result)).not.toMatch(
      /SYNTHETIC|confirmed|action_grant|private_data/,
    );
  });
  it.each([
    { state: 'reserved', outcome: 'accepted' },
    { state: 'held', outcome: 'accepted' },
    { state: 'committed', outcome: 'no_effect' },
    { state: 'settled', outcome: 'accepted' },
    { result_reference: { resource_kind: 'customer_token', id: walletId } },
  ])(
    'fails closed on inconsistent or unsupported receipt data: %j',
    (change) => {
      expect(() =>
        inspectWorkforceRequestReceipt(fixture(change), expected),
      ).toThrow(WorkforceReceiptRejected);
    },
  );
  it.each([
    { resource_kind: 'customer_token', id: 'ctk_B1c2D3e4F5g6H7j8K9m0N1' },
    { resource_kind: 'token_authority', id: 'tka_A1b2C3d4E5f6G7h8J9k0L1' },
  ])(
    'rejects an accepted creation result outside the reserved customer-token identity: %j',
    (result_reference) => {
      expect(() =>
        inspectWorkforceRequestReceipt(
          fixture({
            state: 'committed',
            outcome: 'accepted',
            result_reference,
          }),
          expected,
        ),
      ).toThrow(WorkforceReceiptRejected);
    },
  );
  it('rejects a wallet reservation for an ERC20 creation even if its scalar ID was pinned', () => {
    expect(() =>
      inspectWorkforceRequestReceipt(
        fixture({ reserved_resource_id: walletId }),
        { ...expected, reservedResourceId: walletId },
      ),
    ).toThrow(WorkforceReceiptRejected);
  });
  it('returns a bounded error without reflecting the rejected upstream body', () => {
    expect(() =>
      inspectWorkforceRequestReceipt(
        { session_token: 'SYNTHETIC_SECRET' },
        expected,
      ),
    ).toThrow(
      'The request receipt does not match the retained request. Keep it unresolved.',
    );
  });
});

import { z } from 'zod';

/** Published customer receipt schema. This pure validator performs no network call and grants no authority. */
const operation = z.enum([
  'treasury.wallet.create',
  'tokenization.control_safe.create',
  'tokenization.erc20.deploy',
  'tokenization.erc721.deploy',
  'tokenization.erc1155.deploy',
  'treasury.signer.add',
  'treasury.signer.remove',
  'treasury.threshold.change',
  'treasury.revenue.designate',
]);
const resourceId = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[0-9A-Za-z]{22}$`));
const walletId = resourceId('vlt');
const resultReference = z.discriminatedUnion('resource_kind', [
  z
    .object({ resource_kind: z.literal('treasury_wallet'), id: walletId })
    .strict(),
  z
    .object({
      resource_kind: z.literal('customer_token'),
      id: resourceId('ctk'),
    })
    .strict(),
  z
    .object({
      resource_kind: z.literal('token_authority'),
      id: resourceId('tka'),
    })
    .strict(),
  z
    .object({
      resource_kind: z.literal('treasury_transfer'),
      id: resourceId('trf'),
    })
    .strict(),
]);
const approvalPin = z
  .object({
    approval_request_id: resourceId('areq'),
    fingerprint: z.string(),
    requirement_version: z.int(),
    version: z.int(),
  })
  .strict();
const receipt = z
  .object({
    request_id: z.uuid(),
    request_kind: z.enum(['creation', 'mutation']),
    operation,
    chain_id: z.uuid(),
    target_resource_id: walletId.nullable(),
    reserved_resource_id: z.union([walletId, resourceId('ctk')]).nullable(),
    operation_id: resourceId('tkop').nullable(),
    state: z.enum(['reserved', 'held', 'committed']),
    outcome: z.enum(['unresolved', 'no_effect', 'accepted']),
    assignment_required: z.boolean(),
    approval: approvalPin.extend({ state: z.string() }).nullable(),
    result_reference: resultReference.nullable(),
    receipt: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
const expectation = z
  .object({
    requestId: z.uuid(),
    operation,
    chainId: z.uuid(),
    targetResourceId: walletId.nullable(),
    reservedResourceId: z.union([walletId, resourceId('ctk')]).optional(),
    operationId: resourceId('tkop').optional(),
    approvalPin: approvalPin.optional(),
  })
  .strict();

/** Server-retained request identity after reservation, never authority supplied by the browser. */
export type WorkforceReceiptExpectation = z.infer<typeof expectation>;
/** Safe failure omits the raw receipt, provider material and mismatching values. */
export class WorkforceReceiptRejected extends Error {
  constructor() {
    super(
      'The request receipt does not match the retained request. Keep it unresolved.',
    );
  }
}

/**
 * Validates a read-only public receipt against the server's exact saved request.
 * Call only after a supported SDK read under the current person's application/resource authority.
 * This function cannot establish that authority, clear a fence, retry a mutation or prove settlement.
 * @param value Untrusted receipt from the published customer SDK, or a controlled test fixture.
 * @param expected Server-retained request/operation/chain/resource and, when present, exact approval pin.
 * @returns A safe summary plus the current approval pin to retain server-side. Raw receipt data is omitted.
 * @throws {WorkforceReceiptRejected} For malformed input, changed identity/approval or unsupported outcome pairs.
 */
export function inspectWorkforceRequestReceipt(
  value: unknown,
  expected: WorkforceReceiptExpectation,
) {
  const parsed = receipt.safeParse(value),
    binding = expectation.safeParse(expected);
  if (!parsed.success || !binding.success) throw new WorkforceReceiptRejected();
  const r = parsed.data,
    e = binding.data;
  const creation = [
    'treasury.wallet.create',
    'tokenization.control_safe.create',
    'tokenization.erc20.deploy',
    'tokenization.erc721.deploy',
    'tokenization.erc1155.deploy',
  ].includes(e.operation);
  if (
    r.request_id !== e.requestId ||
    r.operation !== e.operation ||
    r.chain_id !== e.chainId ||
    r.target_resource_id !== e.targetResourceId ||
    r.request_kind !== (creation ? 'creation' : 'mutation')
  )
    throw new WorkforceReceiptRejected();
  if (
    (creation && e.targetResourceId !== null) ||
    (!creation && e.targetResourceId === null)
  )
    throw new WorkforceReceiptRejected();
  if (
    (e.reservedResourceId !== undefined &&
      r.reserved_resource_id !== e.reservedResourceId) ||
    (e.operationId !== undefined && r.operation_id !== e.operationId)
  )
    throw new WorkforceReceiptRejected();
  const pairs = {
    reserved: 'unresolved',
    held: 'no_effect',
    committed: 'accepted',
  } as const;
  if (r.outcome !== pairs[r.state]) throw new WorkforceReceiptRejected();
  if (creation) {
    const token = e.operation.startsWith('tokenization.erc');
    const controlSafe = e.operation === 'tokenization.control_safe.create';
    if (
      (r.reserved_resource_id !== null &&
        !r.reserved_resource_id.startsWith(token ? 'ctk_' : 'vlt_')) ||
      (!controlSafe &&
        r.result_reference !== null &&
        (r.result_reference.resource_kind !==
          (token ? 'customer_token' : 'treasury_wallet') ||
          r.result_reference.id !== r.reserved_resource_id))
    )
      throw new WorkforceReceiptRejected();
    if (controlSafe && r.state === 'committed') {
      const related = z
        .object({
          id: resourceId('tka'),
          treasury_wallet_id: walletId,
        })
        .passthrough()
        .safeParse(r.receipt);
      if (
        !related.success ||
        r.result_reference?.resource_kind !== 'token_authority' ||
        r.result_reference.id !== related.data.id ||
        related.data.treasury_wallet_id !== r.reserved_resource_id
      )
        throw new WorkforceReceiptRejected();
    }
  }
  if (
    e.approvalPin &&
    (!r.approval ||
      Object.entries(e.approvalPin).some(
        ([key, v]) => r.approval![key as keyof typeof e.approvalPin] !== v,
      ))
  )
    throw new WorkforceReceiptRejected();
  const titles = {
    reserved: 'Request Outcome Unresolved',
    held: 'Governance Approval Pending',
    committed: 'Local Request Accepted',
  } as const;
  const explanations = {
    reserved:
      'Read this same saved request. Its effect is unresolved; do not replace or replay it.',
    held: 'This request created no product draft. Governance and audit records may exist; keep the exact approval and request references.',
    committed:
      'A local result was accepted. Read its own lifecycle and verify any required signatures and settlement separately.',
  } as const;
  return {
    identity: {
      requestId: r.request_id,
      requestKind: r.request_kind,
      chainId: r.chain_id,
      targetResourceId: r.target_resource_id,
      reservedResourceId: r.reserved_resource_id,
      operationId: r.operation_id,
    },
    summary: {
      requestId: r.request_id,
      operation: r.operation,
      state: r.state,
      outcome: r.outcome,
      title: titles[r.state],
      explanation: explanations[r.state],
      assignmentRequired: r.assignment_required,
      resultReference: r.result_reference,
      approvalReference: r.approval?.approval_request_id ?? null,
      approvalState: r.approval?.state ?? null,
      settlement: 'unverified' as const,
      automaticRetryAllowed: false as const,
    },
    approvalPin: r.approval
      ? {
          approval_request_id: r.approval.approval_request_id,
          fingerprint: r.approval.fingerprint,
          requirement_version: r.approval.requirement_version,
          version: r.approval.version,
        }
      : undefined,
  };
}

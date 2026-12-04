import { z } from 'zod';

const staff = z.string().regex(/^stf_[0-9A-Za-z]{22}$/);
const vault = z.string().regex(/^vlt_[0-9A-Za-z]{22}$/);
const safeBody = z
  .object({
    chain_id: z.uuid(),
    name: z.string().trim().min(1).max(120),
    signer_staff_ids: z
      .array(staff)
      .min(1)
      .max(20)
      .refine((v) => new Set(v).size === v.length, 'Owners must be distinct'),
    threshold: z.int().min(1).max(20),
    acknowledged_unsafe: z.boolean().optional(),
  })
  .strict()
  .refine(
    (v) => v.threshold <= v.signer_staff_ids.length,
    'Threshold exceeds the owner count',
  )
  .refine(
    (v) =>
      v.signer_staff_ids.length - v.threshold >= 2 ||
      v.acknowledged_unsafe === true,
    'Fewer than two survivable signer losses require explicit unsafe acknowledgment',
  );
const tokenBody = z
  .object({
    chain_id: z.uuid(),
    name: z.string().trim().min(1).max(64),
    symbol: z.string().regex(/^[A-Z0-9]{1,11}$/),
    adminSafeAddress: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
    accessControl: z.enum(['allowlist', 'denylist']).optional(),
  })
  .strict();
/** Public nine-operation request material. It is frozen server-side before reservation; it grants no authority. */
export const ledgerCommand = z.discriminatedUnion('operation', [
  z
    .object({
      operation: z.literal('treasury.wallet.create'),
      request_body: safeBody,
    })
    .strict(),
  z
    .object({
      operation: z.literal('tokenization.control_safe.create'),
      request_body: safeBody,
    })
    .strict(),
  z
    .object({
      operation: z.literal('tokenization.erc20.deploy'),
      request_body: tokenBody.extend({ decimals: z.int().min(0).max(18) }),
    })
    .strict(),
  z
    .object({
      operation: z.literal('tokenization.erc721.deploy'),
      request_body: tokenBody,
    })
    .strict(),
  z
    .object({
      operation: z.literal('tokenization.erc1155.deploy'),
      request_body: tokenBody,
    })
    .strict(),
  z
    .object({
      operation: z.literal('treasury.signer.add'),
      resource_id: vault,
      request_body: z.object({ staff_id: staff }).strict(),
    })
    .strict(),
  z
    .object({
      operation: z.literal('treasury.signer.remove'),
      resource_id: vault,
      staff_id: staff,
      query: z
        .object({ acknowledged_unsafe: z.boolean().optional() })
        .strict()
        .optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal('treasury.threshold.change'),
      resource_id: vault,
      request_body: z
        .object({
          threshold: z.int().min(1).max(20),
          acknowledged_unsafe: z.boolean().optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      operation: z.literal('treasury.revenue.designate'),
      resource_id: vault,
    })
    .strict(),
]);
export type LedgerCommand = z.infer<typeof ledgerCommand>;
/** Application-safe catalog. Creation delegations are API-issued, not derived from a browser role. */
export const ledgerSetup = z
  .object({
    creationOperations: z.array(z.string()).max(20),
    chains: z
      .array(
        z
          .object({
            id: z.uuid(),
            ref: z.string().regex(/^[1-9][0-9]*$/),
            name: z.string(),
          })
          .strict(),
      )
      .max(50),
    safes: z
      .array(
        z
          .object({
            id: vault,
            address: z.string(),
            name: z.string(),
            chainId: z.uuid(),
            chainRef: z.string(),
            state: z.string(),
          })
          .strict(),
      )
      .max(20),
    signerRemovalAvailable: z.boolean(),
  })
  .strict();
export type LedgerSetup = z.infer<typeof ledgerSetup>;

/** Safe request/receipt view. Raw provider material and raw API receipt payloads are never projected. */
export const ledgerWorkView = z
  .object({
    phase: z.enum([
      'unreserved',
      'reserving',
      'reservation_unknown',
      'reserved',
      'mutation_unknown',
      'authorization_unknown',
      'held',
      'accepted',
      'resource_ready',
    ]),
    requestId: z.uuid().optional(),
    reservedResourceId: z.string().optional(),
    operationId: z.string().optional(),
    receipt: z
      .object({
        requestId: z.uuid(),
        operation: z.string(),
        state: z.enum(['reserved', 'held', 'committed']),
        outcome: z.enum(['unresolved', 'no_effect', 'accepted']),
        title: z.string(),
        explanation: z.string(),
        assignmentRequired: z.boolean(),
        resultReference: z
          .object({
            resource_kind: z.enum([
              'treasury_wallet',
              'customer_token',
              'token_authority',
              'treasury_transfer',
            ]),
            id: z.string(),
          })
          .strict()
          .nullable(),
        approvalReference: z.string().nullable(),
        approvalState: z.string().nullable(),
        settlement: z.literal('unverified'),
        automaticRetryAllowed: z.literal(false),
      })
      .strict()
      .optional(),
    approval: z
      .object({
        approval_request_id: z.string(),
        fingerprint: z.string(),
        requirement_version: z.int(),
        version: z.int(),
        state: z.string().nullable(),
      })
      .strict()
      .optional(),
    reviewedApprovalVersion: z.int().optional(),
    requiresFreshLogin: z.boolean(),
    lifecycle: z
      .object({
        kind: z.string(),
        id: z.string(),
        state: z.string(),
        address: z.string().nullable().optional(),
        transactionHash: z.string().nullable().optional(),
      })
      .strict()
      .optional(),
    lastReadAt: z.string().datetime().optional(),
  })
  .strict();
export type LedgerWorkView = z.infer<typeof ledgerWorkView>;

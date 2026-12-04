import { z } from 'zod';
import type { WorkforceAuthority } from '../auth/workforce.js';
import {
  inspectWorkforceRequestReceipt,
  type WorkforceReceiptExpectation,
} from './request-receipt.js';

type RequestResources = WorkforceAuthority['resources']['requests'];
/** Exact published SDK request union; this adds no inferred operations or protocol headers. */
export type WorkforceReservationInput = Parameters<
  RequestResources['reserve']
>[0];

/**
 * Makes one explicit reservation using the currently resolved person's published SDK resource.
 * The caller must commit its immutable input and existing key before this side effect, then retain
 * the returned request UUID. On response loss it must preserve uncertainty; this function never retries.
 * This server-only result is not a browser response, an action grant or new-resource admission.
 * @throws Propagates SDK/API failure without substituting another key or creating a replacement.
 */
export async function reserveWorkforceRequest(
  bound: WorkforceAuthority,
  input: WorkforceReservationInput,
  retainedKey: string,
) {
  const key = z.string().min(16).max(128).parse(retainedKey);
  return bound.resources.requests.reserve(input, { idempotencyKey: key });
}

/**
 * Reads only the saved exact request and validates its local receipt, with no recovery mutation.
 * Resolve the current person's supported resources first; expected identity/approval comes from
 * the encrypted journal, never a browser-selected request/resource. Neither a successful read nor
 * an accepted local result clears a financial fence or proves provider settlement.
 */
export async function readWorkforceRequestReceipt(
  bound: WorkforceAuthority,
  expected: WorkforceReceiptExpectation,
) {
  const requestId = z.uuid().parse(expected.requestId);
  return inspectWorkforceRequestReceipt(
    await bound.resources.requests.receipt(requestId),
    expected,
  );
}

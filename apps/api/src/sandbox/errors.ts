import {
  Catch,
  HttpException,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import pg from 'pg';
import { z, ZodError } from 'zod';
import { XKOVAApiError } from '@xkova/sdk';
import { XKOVAWorkforceBffError } from '@xkova/sdk/workforce-bff';
import { LocalLockTimeoutError } from '../persistence/local-lock.js';
import {
  ExistingWorkUnresolved,
  HumanActionRequired,
  StaffWalletProvisioningPending,
} from './work-state.js';

/** PostgreSQL classes that mean local capacity or a bounded local wait, not a failed upstream operation. */
const LOCAL_DATABASE_CODES = new Set([
  '55P03', // lock_not_available (lock_timeout)
  '57014', // query_canceled (statement_timeout)
  '53300', // too_many_connections
  '40P01', // deadlock_detected
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
]);
const POOL_TIMEOUT_MESSAGES = new Set([
  'timeout exceeded when trying to connect',
  'Connection terminated due to connection timeout',
]);
const SAFE_CODE = /^[A-Za-z0-9_.-]{1,80}$/;
const SAFE_CORRELATION = /^[A-Za-z0-9_-]{1,80}$/;
/** Upstream statuses the application passes through unchanged; anything else is an unverified outcome. */
const PASSED_UPSTREAM_STATUSES = new Set([401, 403, 404, 409, 422, 429]);

export const LOCAL_FAILURE_MESSAGE =
  'The application could not reach its local state in time. Wait a moment, refresh the existing state, then retry.';
export const UPSTREAM_FAILURE_MESSAGE =
  'The upstream outcome could not be verified. Read the existing state before retrying.';

/** True only for starter-side pool, lock and statement bounds. */
export function isLocalCapacityFailure(error: unknown): boolean {
  if (error instanceof LocalLockTimeoutError) return true;
  if (error instanceof pg.DatabaseError)
    return (
      !!error.code &&
      (LOCAL_DATABASE_CODES.has(error.code) || error.code.startsWith('08'))
    );
  return error instanceof Error && POOL_TIMEOUT_MESSAGES.has(error.message);
}

/** Bounded, nonsecret classification. Never includes messages, bodies, headers, cookies or tokens. */
export function describeFailure(error: unknown) {
  const errorClass =
    error instanceof Error ? error.constructor.name || 'Error' : typeof error;
  const raw =
    error instanceof XKOVAApiError || error instanceof XKOVAWorkforceBffError
      ? error.code
      : error instanceof LocalLockTimeoutError
        ? error.code
        : error instanceof pg.DatabaseError
          ? error.code
          : error instanceof Error && POOL_TIMEOUT_MESSAGES.has(error.message)
            ? 'pool_connect_timeout'
            : undefined;
  return {
    errorClass: SAFE_CODE.test(errorClass) ? errorClass : 'Unknown',
    ...(raw && SAFE_CODE.test(raw) ? { code: raw } : {}),
    ...(error instanceof XKOVAApiError
      ? {
          upstreamStatus: error.status,
          ...(SAFE_CORRELATION.test(error.correlationId ?? '')
            ? { correlationId: error.correlationId }
            : {}),
        }
      : {}),
  };
}

/** Writes one bounded JSON line; logging must never replace the response or the redirect. */
export function logFailure(
  write: (line: string) => void,
  event: 'request_failed' | 'callback_failed',
  request: Request,
  error: unknown,
  extra: Record<string, unknown> = {},
) {
  try {
    const routePath = (request.route as { path?: unknown } | undefined)?.path;
    write(
      `${JSON.stringify({
        event,
        method: request.method,
        route:
          typeof routePath === 'string'
            ? `${request.baseUrl ?? ''}${routePath}`
            : request.path,
        ...extra,
        ...describeFailure(error),
      })}\n`,
    );
  } catch {
    /* Logging is diagnostic only. */
  }
}
export const stderrLine = (line: string) => {
  process.stderr.write(line);
};

export const SESSION_ENDED_MESSAGE = 'Your session ended. Sign in again.';
export const UPSTREAM_UNAVAILABLE_MESSAGE =
  'This information is temporarily unavailable. Wait before refreshing.';

/** XKOVA rejected the staff session itself (invalid, expired, revoked or replayed). */
export function isUpstreamSessionFailure(error: unknown) {
  return (
    error instanceof XKOVAApiError &&
    error.status === 401 &&
    error.code.startsWith('workforce_auth_')
  );
}
/** Platform pass-through availability failure; its Retry-After is forwarded only when well formed. */
export function isUpstreamUnavailable(error: unknown) {
  return (
    error instanceof XKOVAApiError &&
    error.status === 503 &&
    error.code === 'service_unavailable'
  );
}
export function validRetryAfter(value: string | undefined) {
  return value &&
    (/^\d{1,10}$/.test(value) ||
      (Number.isFinite(Date.parse(value)) &&
        new Date(value).toUTCString() === value))
    ? value
    : undefined;
}

export const IDEMPOTENCY_CONFLICT_MESSAGE =
  'XKOVA already holds this saved request key for different input. The saved request is stopped and is not sent again. Review the existing vault proposals before preparing a new request.';
export const SAFE_NONCE_BLOCKED_MESSAGE =
  'XKOVA refused this build because a lower Safe nonce is still held by an unsigned operation or an unexecuted treasury transfer. Nothing was reserved. Sign, execute or cancel the named blocker in nonce order, then start the request again.';

const blockerId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const nonceText = z.union([
  z.string().regex(/^(0|[1-9][0-9]{0,77})$/),
  z.number().int().nonnegative(),
]);
const blockedDetails = z.object({
  blocking_operations: z
    .array(
      z.object({
        operation_id: blockerId,
        kind: z
          .string()
          .regex(/^[a-z_]{1,40}$/)
          .optional(),
        safe_nonce: nonceText.optional(),
      }),
    )
    .optional(),
  blocking_transfers: z
    .array(
      z.object({
        transfer_id: blockerId,
        vault_id: blockerId.optional(),
        safe_nonce: nonceText.optional(),
      }),
    )
    .optional(),
  blocking_operation_ids: z.array(blockerId).optional(),
  blocking_transfer_ids: z.array(blockerId).optional(),
  unreserved_safe_nonces: z.array(nonceText).optional(),
  blocking_truncated: z.boolean().optional(),
});

/** Bounded, credential-free projection of a Safe nonce refusal for the staff member who must resolve it. */
export interface SafeNonceBlockers {
  operations: { id: string; kind?: string; safeNonce?: string }[];
  transfers: { id: string; vaultId?: string; safeNonce?: string }[];
  unreservedSafeNonces: string[];
  truncated: boolean;
}

/**
 * Classifies the documented non-retryable 409 refusals of a product build or draft.
 *
 * - `idempotency_conflict`: the retained key was already used with a different body. The saved
 *   request must stop; replaying it can never succeed.
 * - `tokenization_safe_nonce_blocked` (tokenization builds) and `treasury_transfer_nonce_blocked`
 *   (transfer submission): a lower Safe nonce is held by people. Nothing was reserved, so a later
 *   explicit attempt is safe once the blocker is signed, executed or cancelled. Never retried here.
 *
 * Unrecognized or malformed details still classify by code; only validated IDs and nonces are kept.
 * @returns `undefined` for every other error.
 */
export function classifyProductRefusal(
  error: unknown,
):
  | { code: 'IDEMPOTENCY_CONFLICT'; message: string }
  | { code: 'SAFE_NONCE_BLOCKED'; message: string; blockers: SafeNonceBlockers }
  | undefined {
  if (!(error instanceof XKOVAApiError) || error.status !== 409) return;
  if (error.code === 'idempotency_conflict')
    return {
      code: 'IDEMPOTENCY_CONFLICT',
      message: IDEMPOTENCY_CONFLICT_MESSAGE,
    };
  if (
    error.code !== 'tokenization_safe_nonce_blocked' &&
    error.code !== 'treasury_transfer_nonce_blocked'
  )
    return;
  const parsed = blockedDetails.safeParse(error.details ?? {});
  const d = parsed.success ? parsed.data : {};
  const nonce = (v: string | number | undefined) =>
    v === undefined ? {} : { safeNonce: String(v) };
  const operations: SafeNonceBlockers['operations'] = d.blocking_operations
    ? d.blocking_operations.map((v) => ({
        id: v.operation_id,
        ...(v.kind ? { kind: v.kind } : {}),
        ...nonce(v.safe_nonce),
      }))
    : (d.blocking_operation_ids ?? []).map((id) => ({ id }));
  const transfers: SafeNonceBlockers['transfers'] = d.blocking_transfers
    ? d.blocking_transfers.map((v) => ({
        id: v.transfer_id,
        ...(v.vault_id ? { vaultId: v.vault_id } : {}),
        ...nonce(v.safe_nonce),
      }))
    : (d.blocking_transfer_ids ?? []).map((id) => ({ id }));
  return {
    code: 'SAFE_NONCE_BLOCKED',
    message: SAFE_NONCE_BLOCKED_MESSAGE,
    blockers: {
      operations: operations.slice(0, 20),
      transfers: transfers.slice(0, 20),
      unreservedSafeNonces: (d.unreserved_safe_nonces ?? [])
        .slice(0, 20)
        .map(String),
      truncated:
        !parsed.success ||
        !!d.blocking_truncated ||
        operations.length > 20 ||
        transfers.length > 20,
    },
  };
}

/**
 * Maps errors to bounded public responses and writes one structured line per failed request.
 * Local capacity failures are 503 LOCAL_STATE_BUSY and retryable; the published workforce codes and
 * the passed-through upstream statuses are unchanged. An upstream staff-session rejection keeps its
 * 401 with code SESSION_ENDED: the `endSession` hook refuses the local session and returns the
 * cleared cookie. A platform service_unavailable is 503 UPSTREAM_UNAVAILABLE. The documented 409
 * refusals `idempotency_conflict` and Safe nonce blocking keep their 409 with IDEMPOTENCY_CONFLICT or
 * SAFE_NONCE_BLOCKED and a bounded blocker projection. Other non-HTTP errors keep the unverified 502.
 */
@Catch()
export class WorkforceErrors implements ExceptionFilter {
  constructor(
    private readonly write: (line: string) => void = stderrLine,
    private readonly endSession?: (
      cookie: string | undefined,
    ) => Promise<string | undefined>,
  ) {}
  async catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const request = http.getRequest<Request>();
    const local = isLocalCapacityFailure(error);
    const ended = isUpstreamSessionFailure(error);
    const unavailable = isUpstreamUnavailable(error);
    const refusal = classifyProductRefusal(error);
    if (error instanceof StaffWalletProvisioningPending)
      response.setHeader('Retry-After', '1');
    if (local) response.setHeader('Retry-After', '2');
    const retryAfter =
      unavailable && error instanceof XKOVAApiError
        ? validRetryAfter(error.retryAfter)
        : undefined;
    if (retryAfter) response.setHeader('Retry-After', retryAfter);
    const status =
      error instanceof ZodError
        ? 400
        : error instanceof HttpException
          ? error.getStatus()
          : error instanceof XKOVAApiError &&
              PASSED_UPSTREAM_STATUSES.has(error.status)
            ? error.status
            : local || unavailable
              ? 503
              : 502;
    const requestId = response.getHeader('X-Request-Id');
    logFailure(this.write, 'request_failed', request, error, {
      status,
      failure: local
        ? 'local'
        : error instanceof HttpException || error instanceof ZodError
          ? 'request'
          : ended
            ? 'session'
            : 'upstream',
      ...(typeof requestId === 'string' ? { requestId } : {}),
    });
    if (ended && this.endSession) {
      try {
        const cleared = await this.endSession(request.headers?.cookie);
        if (cleared) response.setHeader('Set-Cookie', cleared);
      } catch {
        /* The 401 still sends the staff member to sign in; the record expires on its own. */
      }
    }
    response.status(status).json({
      code: refusal
        ? refusal.code
        : local
          ? 'LOCAL_STATE_BUSY'
          : ended
            ? 'SESSION_ENDED'
            : unavailable
              ? 'UPSTREAM_UNAVAILABLE'
              : error instanceof StaffWalletProvisioningPending
                ? 'STAFF_MPC_PROVISIONING_PENDING'
                : error instanceof HumanActionRequired
                  ? 'HUMAN_AUTHORIZATION_REQUIRED'
                  : error instanceof ExistingWorkUnresolved
                    ? 'RESOURCE_UNRESOLVED'
                    : `HTTP_${status}`,
      message: refusal
        ? refusal.message
        : error instanceof HttpException
          ? error.message
          : error instanceof ZodError
            ? 'Unexpected request fields'
            : local
              ? LOCAL_FAILURE_MESSAGE
              : ended
                ? SESSION_ENDED_MESSAGE
                : unavailable
                  ? UPSTREAM_UNAVAILABLE_MESSAGE
                  : UPSTREAM_FAILURE_MESSAGE,
      requestId,
      ...(refusal?.code === 'SAFE_NONCE_BLOCKED'
        ? { blockers: refusal.blockers }
        : {}),
      ...(error instanceof HumanActionRequired ||
      error instanceof StaffWalletProvisioningPending ||
      (error instanceof ExistingWorkUnresolved && error.workReference)
        ? { workReference: error.workReference }
        : {}),
    });
  }
}

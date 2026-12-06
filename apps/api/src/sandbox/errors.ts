import {
  Catch,
  HttpException,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import pg from 'pg';
import { z, ZodError } from 'zod';
import {
  XKOVAApiError,
  hasErrorCode,
  isStepUpRequired,
  isSafeNonceBlocked,
} from '@xkova/sdk';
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
  return hasErrorCode(error, 'service_unavailable') && error.status === 503;
}

export const IDEMPOTENCY_CONFLICT_MESSAGE =
  'XKOVA already holds this saved request key for different input. The saved request is stopped and is not sent again. Review the existing vault proposals before preparing a new request.';
export const SAFE_NONCE_BLOCKED_MESSAGE =
  'XKOVA refused this build because a lower Safe nonce is still held by an unsigned operation or an unexecuted treasury transfer. Nothing was reserved. Sign, execute or cancel the named blocker in nonce order, then start the request again.';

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
 * The SDK's shared blocker details supply the structured recovery information.
 * @returns `undefined` for every other error.
 */
export function classifyProductRefusal(
  error: unknown,
):
  | { code: 'IDEMPOTENCY_CONFLICT'; message: string }
  | { code: 'SAFE_NONCE_BLOCKED'; message: string; blockers: SafeNonceBlockers }
  | undefined {
  if (hasErrorCode(error, 'idempotency_conflict') && error.status === 409)
    return {
      code: 'IDEMPOTENCY_CONFLICT',
      message: IDEMPOTENCY_CONFLICT_MESSAGE,
    };
  if (!isSafeNonceBlocked(error) || error.status !== 409) return;
  const d = error.details;
  return {
    code: 'SAFE_NONCE_BLOCKED',
    message: SAFE_NONCE_BLOCKED_MESSAGE,
    blockers: {
      operations: d.blocking_operations.slice(0, 20).map((operation) => ({
        id: operation.operation_id,
        kind: operation.kind,
        safeNonce: String(operation.safe_nonce),
      })),
      transfers: d.blocking_transfers.slice(0, 20).map((transfer) => ({
        id: transfer.transfer_id,
        vaultId: transfer.vault_id,
        safeNonce: String(transfer.safe_nonce),
      })),
      unreservedSafeNonces: d.unreserved_safe_nonces.slice(0, 20).map(String),
      truncated:
        d.blocking_truncated ||
        d.blocking_operations.length > 20 ||
        d.blocking_transfers.length > 20 ||
        d.unreserved_safe_nonces.length > 20,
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
    if (error instanceof StaffWalletProvisioningPending) {
      if (error.retryAfterSeconds !== undefined)
        response.setHeader('Retry-After', String(error.retryAfterSeconds));
    }
    if (local) response.setHeader('Retry-After', '2');
    const retryAfter =
      unavailable && error instanceof XKOVAApiError
        ? error.retryAfterSeconds
        : undefined;
    if (retryAfter !== undefined)
      response.setHeader('Retry-After', String(retryAfter));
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
    if (isStepUpRequired(error)) {
      response.status(403).json({
        code: error.code,
        message: error.details?.recent_sign_in_required
          ? 'Sign in again with your staff identity before resuming the saved action.'
          : 'Complete the required stronger authentication before resuming the saved action.',
        requestId,
      });
      return;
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

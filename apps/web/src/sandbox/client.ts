import { z } from 'zod';
import { ledgerWorkView, workforceProviderIdSchema } from '@starter/contracts';

const id = z.string().min(1).max(128),
  uint = z
    .string()
    .regex(/^(0|[1-9][0-9]*)$/)
    .max(78);
const nullable = z.string().nullable();
const exactOrigin = z
  .url()
  .refine((v) => new URL(v).protocol === 'https:' && new URL(v).origin === v);
export const sessionSchema = z
  .object({
    signedIn: z.literal(true),
    staffId: id,
    roles: z.array(z.string().max(512)).max(100),
    expiresAt: z.string().datetime(),
    csrf: z.string().min(20).max(512),
  })
  .strict()
  .nullable();
export type WorkforceSession = z.infer<typeof sessionSchema>;
export const runtimeSchema = z
  .object({
    mode: z.literal('sandbox'),
    starter: z.enum(['treasury', 'token-issuer']),
    identity: z.literal('workforce'),
    tenantId: z.uuid(),
    workspaceId: z.uuid(),
    provider: workforceProviderIdSchema,
    /** Server-validated exact origins; the browser never derives or widens them. */
    apiOrigin: exactOrigin.refine((v) => v !== 'https://api.xkova.com'),
    signingOrigin: exactOrigin,
    liveQualification: z.literal('unverified'),
  })
  .strict();
const proposal = z
  .object({
    id,
    kind: z.enum([
      'transfer',
      'add_signer',
      'remove_signer',
      'change_threshold',
    ]),
    to: z.string(),
    amount: nullable,
    state: z.string(),
    threshold: z.number().int(),
    signatures: z.number().int(),
    thresholdMet: z.boolean(),
    nonce: uint,
    digest: z.string(),
    confirmedAt: nullable,
    transactionHash: nullable,
  })
  .strict();
const tokenOperation = z
  .object({
    id,
    kind: z.string(),
    status: z.string(),
    to: nullable,
    amount: nullable,
    threshold: z.number().int(),
    signatures: z.number().int(),
    thresholdMet: z.boolean(),
    digest: nullable,
    transactionHash: nullable,
  })
  .strict();
const vault = z
  .object({
    id,
    name: z.string(),
    address: z.string(),
    state: z.string(),
    chainRef: z.string(),
    threshold: z.number().int(),
    balances: z.array(
      z
        .object({
          assetId: id,
          symbol: z.string(),
          decimals: z.number().int().min(0).max(255),
          raw: uint,
          formatted: z.string(),
          available: z.boolean(),
        })
        .strict(),
    ),
    assets: z.array(
      z
        .object({
          id,
          symbol: z.string(),
          decimals: z.number().int().min(0).max(255),
        })
        .strict(),
    ),
    /** The balance read failed upstream this time; `balances` is empty, not authoritative. */
    balancesUnavailable: z.literal(true).optional(),
    proposals: z.array(proposal),
  })
  .strict();
const token = z
  .object({
    id,
    name: z.string(),
    symbol: z.string(),
    decimals: z.number().int().min(0).max(255).nullable(),
    status: z.string(),
    address: nullable,
    chainRef: z.string(),
    operations: z.array(tokenOperation),
  })
  .strict();
export const snapshotSchema = z
  .object({
    workspace: z.discriminatedUnion('kind', [
      z
        .object({
          kind: z.literal('treasury'),
          wallets: z.array(vault),
          hasMore: z.boolean(),
        })
        .strict(),
      z
        .object({
          kind: z.literal('issuer'),
          tokens: z.array(token),
          hasMore: z.boolean(),
        })
        .strict(),
    ]),
    wallets: z.array(
      z
        .object({
          id,
          address: nullable,
          state: z.string(),
          providerResolution: z.string(),
        })
        .strict(),
    ),
  })
  .strict();
export type WorkforceSnapshot = z.infer<typeof snapshotSchema>;
export const workSchema = z
  .object({
    reference: z.uuid(),
    state: z.enum([
      'prepared',
      'requesting',
      'authorization_required',
      'authorized',
      'completed',
      'unknown',
      'conflict',
    ]),
    recoverDraft: z.literal(true).optional(),
    kind: z.enum([
      'product',
      'ledger',
      'provision-wallet',
      'register-wallet',
      'admission',
      'signature',
    ]),
    request: z.unknown().optional(),
    action: z
      .object({
        operation: z.string(),
        digest: z.string(),
        expiresAt: z.string().datetime(),
      })
      .strict()
      .optional(),
    result: z.unknown().optional(),
    ledger: ledgerWorkView.optional(),
  })
  .strict();
export type SavedWork = z.infer<typeof workSchema>;

/** Reads fail fast enough to offer a retry; the page keeps whatever it already shows. */
export const READ_TIMEOUT_MS = 20_000;
/**
 * Mutations wait for real platform latency (accepted platform mutations have taken over 11 seconds).
 * The BFF's own upstream deadline is shorter, so it answers before the browser gives up.
 */
export const MUTATION_TIMEOUT_MS = 60_000;

/** Safe BFF failure: no raw upstream response, proof, admission or provider message is retained. */
export class WorkforceRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly workReference?: string,
    readonly retryAfterMs?: number,
  ) {
    super(
      code === 'IDEMPOTENCY_CONFLICT'
        ? 'XKOVA already holds this saved request key for different input. The saved request is stopped and is not sent again.'
        : code === 'SAFE_NONCE_BLOCKED'
          ? 'A lower Safe nonce is held by an unsigned operation or an unexecuted treasury transfer. Nothing was reserved. Sign, execute or cancel it, then start again.'
          : code === 'RESOURCE_UNRESOLVED'
            ? 'An existing unresolved request blocks another change to this resource. Ask its owner to reconcile it.'
            : code === 'LOCAL_STATE_BUSY'
              ? 'The application is busy. Wait a moment, refresh the existing state, then retry.'
              : code === 'SESSION_ENDED'
                ? 'Your session ended. Sign in again.'
                : code === 'UPSTREAM_UNAVAILABLE'
                  ? 'This information is temporarily unavailable. Wait, then refresh the existing state.'
                  : code === 'HUMAN_AUTHORIZATION_REQUIRED'
                    ? 'Fresh authorization is required for this exact request.'
                    : status === 401
                      ? 'Sign in again before continuing.'
                      : status === 403
                        ? 'This staff session is not allowed to perform that action.'
                        : 'The request could not be verified. Refresh the saved state before retrying.',
    );
  }
  /** Local application capacity only (503 LOCAL_STATE_BUSY); a read may be repeated after a pause. Never a mutation outcome. */
  get busy() {
    return this.status === 503 && this.code === 'LOCAL_STATE_BUSY';
  }
  /** The staff session is no longer usable (an upstream rejection the BFF already ended, or no session). */
  get sessionEnded() {
    return this.status === 401;
  }
}
/**
 * No response arrived (deadline or dropped connection). For a mutation the outcome is unknown:
 * re-read the saved request and continue from its real state; never submit a second operation.
 */
export class WorkforceRequestInterrupted extends Error {
  constructor(
    readonly mutation: boolean,
    readonly reason: 'timeout' | 'network',
  ) {
    super(
      mutation
        ? 'The connection ended before the result arrived. The saved request was re-read; nothing was sent again.'
        : 'This information did not load in time. Refresh the existing state to retry.',
    );
    this.name = 'WorkforceRequestInterrupted';
  }
}
function retryAfterMs(value: string | null) {
  if (!value) return undefined;
  if (/^\d{1,10}$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}
/**
 * Same-origin application requests only. Mutations never retry, follow redirects or accept authority
 * selectors. Every call has a budget (20 s for reads, 60 s for mutations). A caller's own signal still
 * aborts it and surfaces as that abort; only the budget or a dropped connection becomes
 * `WorkforceRequestInterrupted`.
 */
export async function workforceRequest(
  path: string,
  options: {
    csrf?: string;
    body?: unknown;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  } = {},
) {
  if (!/^\/api\/workforce\/[A-Za-z0-9_/-]+$/.test(path))
    throw new Error('Unsupported workforce request path');
  const mutation = options.body !== undefined;
  const deadline = new AbortController();
  let timedOut = false;
  const timer = setTimeout(
    () => {
      timedOut = true;
      deadline.abort();
    },
    options.timeoutMs ?? (mutation ? MUTATION_TIMEOUT_MS : READ_TIMEOUT_MS),
  );
  const forward = () => deadline.abort(options.signal?.reason);
  if (options.signal?.aborted) forward();
  options.signal?.addEventListener('abort', forward);
  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(path, {
      method: mutation ? 'POST' : 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: deadline.signal,
      headers: {
        ...(mutation ? { 'Content-Type': 'application/json' } : {}),
        ...(options.csrf ? { 'X-Workforce-CSRF': options.csrf } : {}),
      },
      ...(mutation ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new WorkforceRequestInterrupted(
      mutation,
      timedOut ? 'timeout' : 'network',
    );
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', forward);
  }
  if (!response.ok) {
    let workReference: string | undefined;
    let code = `HTTP_${response.status}`;
    try {
      const raw = await response.json();
      if (response.status === 503 && raw?.code === 'LOCAL_STATE_BUSY')
        code = raw.code;
      else if (
        (response.status === 401 && raw?.code === 'SESSION_ENDED') ||
        (response.status === 503 && raw?.code === 'UPSTREAM_UNAVAILABLE')
      )
        code = raw.code;
      else if (
        ['HUMAN_AUTHORIZATION_REQUIRED', 'RESOURCE_UNRESOLVED'].includes(
          raw?.code,
        )
      ) {
        code = raw.code;
        workReference = z.uuid().safeParse(raw.workReference).success
          ? raw.workReference
          : undefined;
      }
    } catch {
      /* Unexpected proxy bodies never reach the UI. */
    }
    throw new WorkforceRequestError(
      response.status,
      code,
      workReference,
      retryAfterMs(response.headers.get('Retry-After')),
    );
  }
  if (response.status === 204) return null;
  const body = await response.text();
  if (body.length > 1_048_576)
    throw new Error('The application response is too large');
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new Error('The application response is invalid');
  }
}

/** Exact decimal-to-base-unit conversion from verified resource precision. No rounding or number arithmetic. */
export function workforceUnits(value: string, decimals: number): string {
  if (
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 36 ||
    !/^(0|[1-9][0-9]{0,77})(\.[0-9]+)?$/.test(value)
  )
    throw new Error('Use a positive decimal amount supported by this asset.');
  const [whole, fraction = ''] = value.split('.');
  if (fraction.length > decimals)
    throw new Error('The amount has more precision than this asset supports.');
  const units =
    BigInt(whole!) * 10n ** BigInt(decimals) +
    BigInt(fraction.padEnd(decimals, '0') || '0');
  if (units <= 0n || units >= 1n << 256n)
    throw new Error('The amount is outside the supported range.');
  return units.toString();
}

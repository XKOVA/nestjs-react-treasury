import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import type { XKOVAWorkforceActionGrant } from '@xkova/sdk/workforce-bff';
import type { LedgerCommand } from '@starter/contracts';
import type { ProductCommand } from './product.js';
import type { LedgerCheckpoint } from './ledger.js';

/** Immutable application work material. Only verified server contexts may create or read these encrypted records. */
export type Spec =
  | { kind: 'ledger'; command: LedgerCommand }
  | { kind: 'product'; command: ProductCommand }
  | {
      kind: 'provision-wallet';
      wallet?: { id: string; address: string | null };
    }
  | {
      kind: 'register-wallet';
      hostedActionId: string;
    }
  | { kind: 'admission'; reviewRef: string }
  | { kind: 'signature'; reviewRef: string; hostedActionId: string };
export type Work = {
  expiresAt: number;
  owner: string;
  spec: Spec;
  state:
    | 'prepared'
    | 'requesting'
    | 'authorization_required'
    | 'authorized'
    | 'completed'
    | 'unknown'
    /** XKOVA refused the retained key for different input (409 idempotency_conflict). Never sent again. */
    | 'conflict';
  key: string;
  /**
   * Set by an explicit draft recovery after an ambiguous response and kept through any fresh
   * authorization, so the replay keeps the same key and skips only the open-proposal precheck.
   */
  recoverDraft?: true;
  ledger?: LedgerCheckpoint;
  locator?: string;
  actionReview?: {
    operation: string;
    review: Readonly<Record<string, unknown>>;
    review_digest: string;
    expires_at: string;
  };
  grant?: XKOVAWorkforceActionGrant;
  grantSession?: string;
  result?: unknown;
};
export type LedgerWork = Work & {
  spec: { kind: 'ledger'; command: LedgerCommand };
  ledger: LedgerCheckpoint;
};
/** Exact per-token deployment authority binding; it confers no resource grant. */
export type TokenAdminBinding = {
  expiresAt: number;
  requestId: string;
  chainId: string;
  address: string;
};
export type FinancialFence = {
  expiresAt: number;
  workRef: string;
  owner: string;
  continuation?: { kind: 'treasury_transfer'; id: string };
};
/** Stable encoding for this application's saved-input equality, not an API authorization digest. */
export function canonicalJson(value: unknown): string {
  const sort = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sort)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((key) => [key, sort((v as Record<string, unknown>)[key])]),
          )
        : v;
  return JSON.stringify(sort(value));
}
/** Durable operation retention sentinel, independent of short-lived credentials and grants. */
export const immortal = Date.UTC(9999, 11, 31);

/** A bounded, credential-free response for an explicit fresh human review. */
export class HumanActionRequired extends ConflictException {
  constructor(readonly workReference: string) {
    super('Fresh authorization is required for this exact request');
  }
}
/** A prior unresolved request fences its resource; only its owner may receive its opaque reference. */
export class ExistingWorkUnresolved extends ConflictException {
  constructor(readonly workReference?: string) {
    super(
      'An existing unresolved request must be reconciled before another mutation',
    );
  }
}

/** Only the exact native committed reservation signal, never a generic upstream failure. */
export class StaffWalletProvisioningPending extends ServiceUnavailableException {
  constructor(
    readonly workReference: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(
      'The existing staff wallet reservation is provisioning. Refresh its state before a new explicit enrollment phase.',
    );
  }
}

import type { Pool } from 'pg';
import type { WorkforceStores } from '../auth/workforce.js';
import type { RecordCipher } from './cipher.js';
import { HelperStore } from './helper-store.js';

/**
 * Own encrypted namespaces for one pinned workforce registration. Separate store instances
 * permit the SDK's transaction/session lock nesting without sharing a rollback transaction.
 * @param registrationId Exact application UUID, from trusted backend configuration.
 */
export function createWorkforceStores(
  pool: Pool,
  cipher: RecordCipher,
  registrationId: string,
): WorkforceStores {
  return {
    transactions: new HelperStore(
      pool,
      `workforce:${registrationId}:transactions`,
      cipher,
    ),
    sessions: new HelperStore(
      pool,
      `workforce:${registrationId}:sessions`,
      cipher,
    ),
    subjects: new HelperStore(
      pool,
      `workforce:${registrationId}:subjects`,
      cipher,
    ),
  };
}

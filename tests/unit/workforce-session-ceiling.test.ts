import { describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import type { StoredXKOVAWorkforceSession } from '@xkova/sdk/workforce-bff';
import { workforceFixture } from '../support/workforce-fixture.js';
import { HelperStore } from '../../apps/api/src/persistence/helper-store.js';
import { RecordCipher } from '../../apps/api/src/persistence/cipher.js';

/** In-memory stand-in for the helper_records table: the starter's own SQL and encryption still run. */
function fakePool() {
  const rows = new Map<string, { envelope: unknown; expires: Date }>();
  const query = async (sql: string, params: unknown[]) => {
    const key = `${params[0]}\u0000${params[1]}`;
    if (sql.startsWith('INSERT')) {
      rows.set(key, { envelope: params[2], expires: params[3] as Date });
      return { rowCount: 1, rows: [] };
    }
    if (sql.startsWith('SELECT')) {
      const row = rows.get(key);
      return row && row.expires.getTime() > Date.now()
        ? { rowCount: 1, rows: [{ envelope: row.envelope }] }
        : { rowCount: 0, rows: [] };
    }
    if (sql.startsWith('UPDATE')) {
      if (!rows.has(key)) return { rowCount: 0, rows: [] };
      rows.set(key, { envelope: params[2], expires: params[3] as Date });
      return { rowCount: 1, rows: [] };
    }
    rows.delete(key);
    return { rowCount: 1, rows: [] };
  };
  return { query } as unknown as Pool;
}

describe('C2 workforce refresh ceiling and terminal session handling (controlled doubles)', () => {
  it('records refreshCeilingExpiresAt after a refresh that does not move expiry later and stops refreshing', async () => {
    const fixture = await workforceFixture();
    const launch = await fixture.begin();
    const { reference } = await fixture.auth.complete(
      launch.callbackUrl,
      launch.state,
    );
    await fixture.expire(reference);
    const stuck = (await fixture.stores.sessions.get(reference))!.material
      .session.expires_at;
    fixture.controls.refreshExpiresAt = stuck;
    expect((await fixture.auth.session(reference))?.signedIn).toBe(true);
    expect(fixture.calls.refresh).toBe(1);
    const stored = (await fixture.stores.sessions.get(reference))!;
    expect(stored.refreshCeilingExpiresAt).toBe(Date.parse(stuck));
    expect((await fixture.auth.session(reference))?.signedIn).toBe(true);
    expect(fixture.calls.refresh).toBe(1);
  });

  it('ends the session when XKOVA refuses to extend it, without resurrecting it', async () => {
    const fixture = await workforceFixture();
    const launch = await fixture.begin();
    const { reference } = await fixture.auth.complete(
      launch.callbackUrl,
      launch.state,
    );
    await fixture.expire(reference);
    fixture.controls.refreshStatus = 401;
    expect(await fixture.auth.session(reference)).toBeNull();
    expect((await fixture.stores.sessions.get(reference))?.logoutPending).toBe(
      true,
    );
    fixture.controls.refreshStatus = undefined;
    expect(await fixture.auth.session(reference)).toBeNull();
    expect(fixture.calls.refresh).toBe(1);
  });

  it('persists refreshCeilingExpiresAt through the encrypted PostgreSQL helper store', async () => {
    const store = new HelperStore<StoredXKOVAWorkforceSession<unknown>>(
      fakePool(),
      'workforce:test:sessions',
      new RecordCipher('k', new Map([['k', Buffer.alloc(32, 7)]])),
    );
    const now = Date.now();
    const record = {
      clientFingerprint: 'fingerprint',
      authorizationCodeHash: 'hash',
      material: {} as StoredXKOVAWorkforceSession['material'],
      applicationExpiresAt: now + 60_000,
      applicationData: { bindingReference: 'binding' },
    };
    await store.put('ref', record);
    await store.replace('ref', {
      ...record,
      refreshCeilingExpiresAt: now + 30_000,
    });
    expect((await store.get('ref'))?.refreshCeilingExpiresAt).toBe(
      now + 30_000,
    );
  });
});

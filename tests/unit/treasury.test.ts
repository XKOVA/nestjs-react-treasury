import { describe, it, expect } from 'vitest';
import { TreasuryService } from '../../apps/api/src/vaults/treasury.service.js';
const input = {
  amount: '25.123456',
  counterparty: 'acme' as const,
  scenario: 'confirmed' as const,
};
describe('T03/T05–T10 synthetic treasury authority and quorum', () => {
  it('enforces distinct owner approvals, exact intent and pending submission before confirmation', () => {
    let now = Date.now();
    const s = new TreasuryService(() => now),
      p = s.propose('proposer', input, 'propose-operation-attempt');
    expect(s.propose('proposer', input, 'propose-operation-attempt').id).toBe(
      p.id,
    );
    expect(() => s.detail('outsider', p.id)).toThrow('not found');
    expect(() => s.approve('viewer', p.id, p.digest)).toThrow('Role');
    expect(() => s.approve('owner1', p.id, 'changed')).toThrow('changed');
    s.approve('owner1', p.id, p.digest);
    expect(s.approve('owner1', p.id, p.digest).simulatedApprovals).toHaveLength(
      1,
    );
    expect(() =>
      s.submit('proposer', p.id, p.digest, 'submit-operation-attempt'),
    ).toThrow('Two independent');
    expect(s.approve('owner2', p.id, p.digest).state).toBe('ready');
    expect(() =>
      s.submit('owner2', p.id, p.digest, 'submit-operation-attempt'),
    ).toThrow('Role');
    expect(
      s.submit('proposer', p.id, p.digest, 'submit-operation-attempt').state,
    ).toBe('pending');
    expect(s.snapshot('viewer').vault.balance).toBe('2500.000000');
    now += 501;
    expect(s.detail('viewer', p.id).state).toBe('confirmed');
    expect(s.snapshot('viewer').vault.balance).toBe('2474.876544');
    s.submit('proposer', p.id, p.digest, 'submit-operation-attempt');
    expect(s.snapshot('viewer').vault.balance).toBe('2474.876544');
  });
  it.each(['failed', 'unknown'] as const)(
    '%s does not change confirmed vault balance',
    (scenario) => {
      let now = Date.now();
      const s = new TreasuryService(() => now),
        p = s.propose(
          'proposer',
          { ...input, scenario },
          'propose-operation-attempt',
        );
      s.approve('owner1', p.id, p.digest);
      s.approve('owner2', p.id, p.digest);
      s.submit('proposer', p.id, p.digest, 'submit-operation-attempt');
      now += 501;
      expect(s.detail('viewer', p.id).state).toBe(scenario);
      expect(s.snapshot('viewer').vault.balance).toBe('2500.000000');
    },
  );
  it('nonce/owner set or review expiry invalidates approvals rather than silently rewriting a transaction', () => {
    let now = Date.now();
    const s = new TreasuryService(() => now),
      p = s.propose('proposer', input, 'propose-operation-attempt');
    s.approve('owner1', p.id, p.digest);
    s.advanceNonce('admin');
    expect(s.detail('viewer', p.id).state).toBe('stale');
    expect(() => s.approve('owner2', p.id, p.digest)).toThrow('changed');
    const q = s.propose('proposer', input, 'propose-second-attempt');
    now += 300001;
    expect(() => s.approve('owner1', q.id, q.digest)).toThrow('expiry');
  });
  it('concurrent proposals cannot reuse a consumed nonce or duplicate a submission', () => {
    let now = Date.now();
    const s = new TreasuryService(() => now);
    const a = s.propose('proposer', input, 'propose-operation-attempt'),
      b = s.propose(
        'proposer',
        { ...input, amount: '1' },
        'propose-second-attempt',
      );
    for (const p of [a, b]) {
      s.approve('owner1', p.id, p.digest);
      s.approve('owner2', p.id, p.digest);
    }
    s.submit('proposer', a.id, a.digest, 'submit-operation-attempt');
    expect(() =>
      s.submit('proposer', b.id, b.digest, 'submit-second-attempt'),
    ).toThrow('in-flight');
    now += 501;
    s.snapshot('viewer');
    expect(s.detail('viewer', b.id).state).toBe('stale');
  });
  it('rejects viewer mutations, insufficient balance, precision errors and changed-input keys', () => {
    const s = new TreasuryService();
    expect(() =>
      s.propose('viewer', input, 'propose-operation-attempt'),
    ).toThrow('Role');
    expect(() =>
      s.propose(
        'proposer',
        { ...input, amount: '2501' },
        'propose-operation-attempt',
      ),
    ).toThrow('Insufficient');
    expect(() =>
      s.propose(
        'proposer',
        { ...input, amount: '1e2' },
        'propose-operation-attempt',
      ),
    ).toThrow('decimal');
    s.propose('proposer', input, 'propose-operation-attempt');
    expect(() =>
      s.propose(
        'proposer',
        { ...input, amount: '1' },
        'propose-operation-attempt',
      ),
    ).toThrow('different');
  });
});

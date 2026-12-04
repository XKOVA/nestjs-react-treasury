import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import {
  actorProfiles,
  type Actor,
  type Proposal,
  type proposalInputSchema,
} from '@starter/contracts';
import type { z } from 'zod';
import { parseUnits, formatUnits } from '../payments/amount.js';
import { PreviewAttempts } from '../preview/attempts.js';

type Vault = {
  id: string;
  balance: bigint;
  nonce: number;
  ownerVersion: number;
};
type Record = Proposal & { readyAt: number };
/** Synthetic 2-of-3 proposal state. Simulated approvals are never cryptographic Safe signatures. */
export class TreasuryService {
  private vaults = new Map<string, Vault>([
    [
      'operations',
      { id: 'operations', balance: 2_500_000_000n, nonce: 0, ownerVersion: 1 },
    ],
    [
      'restricted',
      { id: 'restricted', balance: 100_000_000n, nonce: 0, ownerVersion: 1 },
    ],
  ]);
  private proposals = new Map<string, Record>();
  private attempts = new PreviewAttempts();
  constructor(private readonly now: () => number = Date.now) {}
  /** Binds vault and proposal reads to server fixture membership, not caller selectors. */
  snapshot(actor: Actor) {
    this.reconcile();
    const v = this.vault(actor);
    return {
      actor,
      pending: [...this.proposals.values()].some(
        (p) => p.vaultId === v.id && p.state === 'pending',
      ),
      vault: {
        id: v.id,
        name:
          v.id === 'operations' ? 'Operations treasury' : 'Restricted vault',
        safe: `preview:safe:${v.id}`,
        network: 'Preview network' as const,
        asset: 'DEMO_USDC' as const,
        balance: formatUnits(v.balance),
        nonce: v.nonce,
        ownerVersion: v.ownerVersion,
        owners: ['owner1', 'owner2', 'owner3'] as Actor[],
        threshold: 2 as const,
        readiness: 'synthetic_ready' as const,
      },
      proposals: [...this.proposals.values()]
        .filter((p) => p.vaultId === v.id)
        .reverse()
        .map((p) => this.project(p)),
    };
  }
  /** Freezes amount, approved counterparty, chain/Safe/nonce/owner set and outcome before any approval. */
  propose(
    actor: Actor,
    input: z.infer<typeof proposalInputSchema>,
    key: string,
  ) {
    this.role(actor, ['proposer', 'admin']);
    this.reconcile();
    const v = this.vault(actor);
    const units = this.units(input.amount);
    if (units > v.balance)
      throw new BadRequestException('Insufficient fixture vault balance');
    const id = this.attempts.run(
      actor,
      key,
      JSON.stringify(['propose', input]),
      () => {
        const id = randomUUID(),
          expiresAt = this.now() + 300_000;
        const immutable = {
          id,
          vaultId: v.id,
          amount: formatUnits(units),
          recipient: 'preview:approved-counterparty:acme',
          asset: 'DEMO_USDC' as const,
          network: 'Preview network' as const,
          safe: `preview:safe:${v.id}`,
          nonce: v.nonce,
          ownerVersion: v.ownerVersion,
          scenario: input.scenario,
          expiresAt,
        };
        const digest = createHash('sha256')
          .update(JSON.stringify(immutable))
          .digest('hex');
        this.proposals.set(id, {
          ...immutable,
          digest,
          simulatedApprovals: [],
          threshold: 2,
          state: 'awaiting_quorum',
          readyAt: 0,
        });
        return id;
      },
    );
    return this.detail(actor, id);
  }
  /** Adds at most one approval for the authenticated fixture owner and unchanged transaction. */
  approve(actor: Actor, id: string, digest: string) {
    const p = this.record(actor, id);
    this.role(actor, ['signer']);
    this.fresh(p);
    if (!['owner1', 'owner2', 'owner3'].includes(actor))
      throw new ForbiddenException('Current owner required');
    if (p.digest !== digest)
      throw new ConflictException('Reviewed intent changed');
    if (!['awaiting_quorum', 'ready'].includes(p.state))
      throw new ConflictException('Proposal is not accepting approvals');
    if (!p.simulatedApprovals.includes(actor)) p.simulatedApprovals.push(actor);
    if (p.simulatedApprovals.length >= 2) p.state = 'ready';
    return this.project(p);
  }
  /** Submission requires exact immutable review, current nonce and distinct simulated quorum; it is still pending. */
  submit(actor: Actor, id: string, digest: string, key: string) {
    this.role(actor, ['proposer', 'admin']);
    const p = this.record(actor, id);
    this.attempts.run(actor, key, `submit:${id}:${digest}`, () => {
      this.fresh(p);
      if (p.digest !== digest)
        throw new ConflictException('Reviewed intent changed');
      if (p.state !== 'ready' || new Set(p.simulatedApprovals).size < 2)
        throw new ConflictException(
          'Two independent owner approvals are required',
        );
      if (
        [...this.proposals.values()].some(
          (other) =>
            other.vaultId === p.vaultId &&
            ['pending', 'unknown'].includes(other.state),
        )
      )
        throw new ConflictException(
          'Reconcile the existing in-flight transfer',
        );
      if (this.vault(actor).balance < this.units(p.amount))
        throw new ConflictException('Vault balance changed');
      p.state = 'pending';
      p.readyAt = this.now() + 500;
      return p.id;
    });
    return this.project(p);
  }
  /** Fixture-only stale-state control; it cannot change a real Safe or preserve authority for old reviews. */
  advanceNonce(actor: Actor) {
    this.role(actor, ['admin']);
    const vault = this.vault(actor);
    if (
      [...this.proposals.values()].some(
        (p) =>
          p.vaultId === vault.id && ['pending', 'unknown'].includes(p.state),
      )
    )
      throw new ConflictException('Resolve in-flight transfer first');
    vault.nonce++;
    vault.ownerVersion++;
    for (const p of this.proposals.values())
      if (
        p.vaultId === vault.id &&
        ['ready', 'awaiting_quorum'].includes(p.state)
      )
        p.state = 'stale';
  }
  /** Read access is rechecked on every proposal ID. */
  detail(actor: Actor, id: string) {
    this.reconcile();
    return this.project(this.record(actor, id));
  }
  private reconcile() {
    for (const p of this.proposals.values()) {
      if (p.state !== 'pending' || p.readyAt > this.now()) continue;
      p.state = p.scenario;
      const v = this.vaults.get(p.vaultId)!;
      if (p.state === 'confirmed') {
        v.balance -= this.units(p.amount);
        v.nonce++;
      }
      if (p.state === 'confirmed')
        for (const other of this.proposals.values())
          if (
            other.vaultId === v.id &&
            other.id !== p.id &&
            ['ready', 'awaiting_quorum'].includes(other.state)
          )
            other.state = 'stale';
    }
  }
  private fresh(p: Record) {
    const v = this.vaults.get(p.vaultId)!;
    if (
      p.nonce !== v.nonce ||
      p.ownerVersion !== v.ownerVersion ||
      p.expiresAt <= this.now()
    ) {
      p.state = 'stale';
      throw new ConflictException(
        'Proposal nonce, owners or review expiry changed; create a new review',
      );
    }
  }
  private role(actor: Actor, roles: string[]) {
    if (!roles.includes(actorProfiles[actor].role))
      throw new ForbiddenException('Role does not permit this operation');
  }
  private vault(actor: Actor) {
    return this.vaults.get(actorProfiles[actor].scope)!;
  }
  private record(actor: Actor, id: string) {
    const p = this.proposals.get(id);
    if (!p || p.vaultId !== this.vault(actor).id)
      throw new NotFoundException('Proposal not found');
    return p;
  }
  private units(value: string) {
    try {
      return parseUnits(value);
    } catch {
      throw new BadRequestException(
        'Use a positive amount with at most six decimal places',
      );
    }
  }
  private project({ readyAt: _readyAt, ...safe }: Record): Proposal {
    return structuredClone(safe);
  }
}

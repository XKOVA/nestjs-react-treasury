import { ConflictException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import { XKOVAApiError } from '@xkova/sdk';
import type { XKOVAWorkforceActionGrant } from '@xkova/sdk/workforce-bff';
import type {
  createWorkforceAuth,
  WorkforceAuthority,
} from '../auth/workforce.js';
import { HelperStore } from '../persistence/helper-store.js';
import type { WorkforceRuntimeSettings } from './config.js';
import {
  canonicalJson,
  immortal,
  HumanActionRequired,
  ExistingWorkUnresolved,
  type Work,
  type LedgerWork,
  type FinancialFence,
  type TokenAdminBinding,
  type Spec,
} from './work-state.js';
import {
  checkLedgerAuthority,
  checkLedgerReceipt,
  executeLedger,
  isLedgerCreation,
  ledgerFence,
  ledgerReply,
  ledgerSetupFor,
  parseLedgerCommand,
} from './ledger.js';
import { reserveWorkforceRequest } from './request-transport.js';

/** Existing authenticated work/session boundary. No browser selector or machine credential may implement authority here. */
export interface RequestJournalPorts {
  bound<T>(
    reference: string,
    grant: XKOVAWorkforceActionGrant | undefined,
    work: (bound: WorkforceAuthority) => Promise<T>,
  ): Promise<T>;
  owner(bound: WorkforceAuthority): string;
  prepare(reference: string, workRef: string, spec: Spec): Promise<unknown>;
  ownedWork(reference: string, workRef: string): Promise<Work>;
  readWork(reference: string, workRef: string): Promise<unknown>;
  auth: Pick<
    Awaited<ReturnType<typeof createWorkforceAuth>>,
    'inspectAction' | 'withRequestResources'
  >;
}
const opaque = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
/** The next checkpoint for one inspected receipt, plus its dependent local records. */
type ReceiptPlan = {
  updated: LedgerWork;
  tokenAdmin?: { id: string; binding: TokenAdminBinding };
  continuation?: FinancialFence['continuation'];
};
/**
 * Owns only bounded creation/governance reservation, approval and result recovery.
 * Existing transfer/mint/access/pause and wallet-signing workflows retain their own operation contracts.
 * All writes checkpoint before RPC, and an unknown outcome never schedules a retry or replacement.
 */
export class WorkforceRequestJournal {
  constructor(
    private readonly settings: WorkforceRuntimeSettings,
    private readonly work: HelperStore<Work>,
    private readonly financialFences: HelperStore<FinancialFence>,
    private readonly tokenAdmins: HelperStore<TokenAdminBinding>,
    private readonly ports: RequestJournalPorts,
  ) {}
  /** Current delegations, selected server-held chains and explicitly granted Safe metadata only. */
  async ledgerSetup(reference: string) {
    return this.ports.bound(reference, undefined, (v) =>
      ledgerSetupFor(this.settings, v),
    );
  }
  /** Saves one immutable intent before any reservation, provider ceremony or business mutation. */
  async prepareLedger(reference: string, workRef: string, value: unknown) {
    const command = parseLedgerCommand(this.settings, value);
    const context = await this.ports.bound(reference, undefined, async (v) => ({
      owner: this.ports.owner(v),
      chainId: await checkLedgerAuthority(this.settings, v, command),
    }));
    await this.ports.prepare(reference, workRef, { kind: 'ledger', command });
    await this.work.runExclusive(workRef, async () => {
      const saved = await this.ports.ownedWork(reference, workRef);
      if (!saved.ledger)
        await this.work.replace(workRef, {
          ...saved,
          ledger: {
            schemaVersion: 1,
            chainId: context.chainId,
            fenceKey: ledgerFence(command, context.owner, context.chainId),
            phase: 'unreserved',
          },
        });
    });
    return this.ports.readWork(reference, workRef);
  }
  private ledgerWork(saved: Work): LedgerWork {
    if (saved.spec.kind !== 'ledger' || !saved.ledger)
      throw new ConflictException('This is not a saved ledger request');
    return saved as LedgerWork;
  }
  /**
   * Mutation paths only. The fence lock, then the request lock, are deliberately held across the
   * upstream reservation or business call: they order the durable checkpoint, the single retained
   * idempotency identity and the unknown-outcome fence, so two concurrent callers cannot both send.
   * Lock order is always fence, then request, then (inside the SDK) the staff session, so there is no
   * cycle; each holder uses at most three pooled connections, and waiters queue in process.
   */
  private async ledgerLocked<T>(
    reference: string,
    workRef: string,
    run: (work: LedgerWork) => Promise<T>,
  ) {
    const initial = this.ledgerWork(
      await this.ports.ownedWork(reference, workRef),
    );
    return this.financialFences.runExclusive(initial.ledger.fenceKey, () =>
      this.work.runExclusive(workRef, async () =>
        run(this.ledgerWork(await this.ports.ownedWork(reference, workRef))),
      ),
    );
  }
  /**
   * Read and reconcile paths. `read` performs the upstream reads against a snapshot of the saved request
   * with no lock or held connection; the fence and request locks then cover only the local
   * compare-and-write. If the saved request changed meanwhile, `read` runs again against the latest
   * state inside the locks, which is the previous behavior, so a concurrent change is never overwritten.
   */
  private async reconcileLedger<T>(
    reference: string,
    workRef: string,
    read: (work: LedgerWork) => Promise<T>,
    write: (work: LedgerWork, observed: T) => Promise<void>,
  ) {
    const initial = this.ledgerWork(
      await this.ports.ownedWork(reference, workRef),
    );
    const observed = await read(initial);
    await this.financialFences.runExclusive(initial.ledger.fenceKey, () =>
      this.work.runExclusive(workRef, async () => {
        const latest = await this.work.get(workRef);
        // Ownership was checked against the current staff session above; the owner never changes.
        if (!latest || latest.owner !== initial.owner)
          throw new ForbiddenException(
            'This saved request is unavailable to the signed-in staff member',
          );
        const saved = this.ledgerWork(latest);
        await write(
          saved,
          canonicalJson(saved) === canonicalJson(initial)
            ? observed
            : await read(saved),
        );
      }),
    );
    return this.ports.readWork(reference, workRef);
  }
  private async keepLedgerFence(saved: LedgerWork, workRef: string) {
    const existing = await this.financialFences.get(saved.ledger.fenceKey);
    if (existing && existing.workRef !== workRef)
      throw new ExistingWorkUnresolved(
        existing.owner === saved.owner ? existing.workRef : undefined,
      );
    if (!existing)
      await this.financialFences.put(saved.ledger.fenceKey, {
        owner: saved.owner,
        workRef,
        expiresAt: immortal,
      });
  }
  /** Explicit same-key reservation recovery is not a retry of the underlying business operation. */
  async reserveLedger(reference: string, workRef: string) {
    return this.ledgerLocked(reference, workRef, async (saved) => {
      if (saved.ledger.requestId)
        return this.ports.readWork(reference, workRef);
      if (
        !['unreserved', 'reservation_unknown', 'reserving'].includes(
          saved.ledger.phase,
        )
      )
        throw new ConflictException('Keep the unresolved original request');
      await this.ports.bound(reference, undefined, (v) =>
        checkLedgerAuthority(this.settings, v, saved.spec.command),
      );
      await this.keepLedgerFence(saved, workRef);
      saved = {
        ...saved,
        state: 'requesting',
        ledger: { ...saved.ledger, phase: 'reserving' },
      };
      await this.work.replace(workRef, saved);
      try {
        const result = await this.ports.bound(reference, undefined, (v) =>
          reserveWorkforceRequest(v, saved.spec.command, saved.key),
        );
        const adopted = await this.adoptLedgerReceipt(
          reference,
          workRef,
          saved,
          result,
        );
        if (adopted.ledger.phase === 'reserved')
          await this.work.replace(workRef, { ...adopted, state: 'prepared' });
      } catch (error) {
        await this.work.replace(workRef, {
          ...saved,
          state: 'unknown',
          ledger: { ...saved.ledger, phase: 'reservation_unknown' },
          grant: undefined,
        });
        throw error;
      }
      return this.ports.readWork(reference, workRef);
    });
  }
  private async adoptLedgerReceipt(
    reference: string,
    workRef: string,
    saved: LedgerWork,
    value: unknown,
  ): Promise<LedgerWork> {
    return this.applyLedgerReceipt(
      workRef,
      saved,
      await this.inspectLedgerReceipt(reference, saved, value),
    );
  }
  /** Validates one exact receipt and its result binding (upstream reads) and computes the next checkpoint. Writes nothing. */
  private async inspectLedgerReceipt(
    reference: string,
    saved: LedgerWork,
    value: unknown,
  ): Promise<ReceiptPlan> {
    const view = checkLedgerReceipt(saved.spec.command, saved.ledger, value);
    // The receipt only names a result. Check its current parent/kind before allowing the exact signing continuation.
    if (
      view.summary.state === 'committed' &&
      view.summary.resultReference?.resource_kind === 'treasury_transfer'
    ) {
      const proposalId = view.summary.resultReference.id,
        command = saved.spec.command;
      if (!('resource_id' in command))
        throw new ForbiddenException(
          'Creation cannot become a treasury proposal',
        );
      await this.ports.bound(reference, undefined, async (v) => {
        if (
          !v.session.material.session.resource_grants.treasury_wallet_ids.includes(
            command.resource_id,
          )
        )
          throw new ForbiddenException(
            'The result Safe is not currently assigned',
          );
        const proposal = await v.resources.treasury.getTransfer(proposalId);
        const wallet = await v.resources.treasury.getWallet(
          command.resource_id,
        );
        const expectedKind =
          command.operation === 'treasury.signer.add'
            ? 'add_signer'
            : command.operation === 'treasury.signer.remove'
              ? 'remove_signer'
              : command.operation === 'treasury.threshold.change'
                ? 'change_threshold'
                : undefined;
        if (
          !expectedKind ||
          proposal.id !== proposalId ||
          proposal.kind !== expectedKind ||
          proposal.treasury_wallet_id !== command.resource_id ||
          wallet.id !== command.resource_id ||
          wallet.chain_id !== saved.ledger.chainId ||
          wallet.tenant_id !== v.session.material.session.tenant_id ||
          !wallet.chain.is_testnet ||
          proposal.chain.ref !== wallet.chain.ref ||
          !this.settings.provider.allowedChainRefs.includes(wallet.chain.ref)
        )
          throw new ForbiddenException(
            'The exact configuration result binding changed',
          );
      });
    }
    const changedApproval =
      saved.ledger.view?.approvalPin?.version !== view.approvalPin?.version;
    const phase =
      view.summary.state === 'committed'
        ? saved.ledger.phase === 'resource_ready'
          ? 'resource_ready'
          : 'accepted'
        : view.summary.state === 'held'
          ? 'held'
          : ['mutation_unknown', 'authorization_unknown'].includes(
                saved.ledger.phase,
              )
            ? saved.ledger.phase
            : 'reserved';
    const updated: LedgerWork = {
      ...saved,
      state:
        phase === 'accepted' || phase === 'resource_ready' || phase === 'held'
          ? 'completed'
          : saved.state,
      ledger: {
        ...saved.ledger,
        requestId: view.identity.requestId,
        view,
        phase,
        lastReadAt: new Date().toISOString(),
        ...(changedApproval ? { reviewedApprovalVersion: undefined } : {}),
      },
      ...(phase === 'accepted' || phase === 'resource_ready' || changedApproval
        ? { grant: undefined, locator: undefined, actionReview: undefined }
        : {}),
    };
    if (
      view.summary.state === 'committed' &&
      saved.ledger.grantVerified !== true
    )
      throw new ForbiddenException(
        'A committed result lacks this journal’s fresh-grant checkpoint',
      );
    const tokenAdmin =
      view.summary.state === 'committed' &&
      view.summary.resultReference?.resource_kind === 'customer_token' &&
      'request_body' in saved.spec.command &&
      'adminSafeAddress' in saved.spec.command.request_body
        ? {
            id: view.summary.resultReference.id,
            binding: {
              expiresAt: immortal,
              requestId: view.identity.requestId,
              chainId: saved.ledger.chainId,
              address: saved.spec.command.request_body.adminSafeAddress,
            },
          }
        : undefined;
    const continuation =
      view.summary.state === 'committed' &&
      view.summary.resultReference?.resource_kind === 'treasury_transfer'
        ? {
            kind: 'treasury_transfer' as const,
            id: view.summary.resultReference.id,
          }
        : undefined;
    return { updated, tokenAdmin, continuation };
  }
  /** Local writes for an inspected receipt. Callers hold the fence and request locks. */
  private async applyLedgerReceipt(
    workRef: string,
    saved: LedgerWork,
    plan: ReceiptPlan,
  ): Promise<LedgerWork> {
    const { updated, tokenAdmin, continuation } = plan;
    if (tokenAdmin) {
      const { id, binding } = tokenAdmin;
      await this.tokenAdmins.runExclusive(id, async () => {
        const prior = await this.tokenAdmins.get(id);
        if (
          prior &&
          (prior.requestId !== binding.requestId ||
            prior.chainId !== binding.chainId ||
            prior.address.toLowerCase() !== binding.address.toLowerCase())
        )
          throw new ForbiddenException('The recorded token authority changed');
        if (!prior) await this.tokenAdmins.put(id, binding);
      });
    }
    await this.work.replace(workRef, updated);
    if (continuation) {
      const fence = await this.financialFences.get(saved.ledger.fenceKey);
      if (fence?.workRef === workRef)
        await this.financialFences.replace(saved.ledger.fenceKey, {
          ...fence,
          continuation,
        });
    }
    return updated;
  }
  /** Reads the same person's exact receipt; it never invokes a business mutation or clears another fence. */
  async refreshLedgerReceipt(reference: string, workRef: string) {
    return this.reconcileLedger(
      reference,
      workRef,
      (saved) => this.readReceipt(reference, saved),
      async (saved, plan) => {
        await this.applyLedgerReceipt(workRef, saved, plan);
      },
    );
  }
  /** Upstream receipt read and result-binding check for a saved reservation. Writes nothing. */
  private async readReceipt(reference: string, saved: LedgerWork) {
    if (!saved.ledger.requestId)
      throw new ConflictException(
        'Recover the original reservation with its retained key',
      );
    const result = await this.ports.bound(reference, undefined, (v) =>
      v.resources.requests.receipt(saved.ledger.requestId!),
    );
    return this.inspectLedgerReceipt(reference, saved, result);
  }
  /** A mutable approval.version advances only after a deliberate exact review; its immutable tuple cannot change. */
  async reviewLedgerApproval(
    reference: string,
    workRef: string,
    value: unknown,
  ) {
    const pin = z
      .object({
        approval_request_id: z.string(),
        fingerprint: z.string(),
        requirement_version: z.int(),
        version: z.int(),
      })
      .strict()
      .parse(value);
    // Only a local review checkpoint is written here; no upstream mutation is made, so the receipt
    // read runs before the locks like the other reconcile paths.
    return this.reconcileLedger(
      reference,
      workRef,
      (saved) => {
        if (!saved.ledger.requestId)
          throw new ConflictException('The reservation is unavailable');
        return this.readReceipt(reference, saved);
      },
      async (saved, plan) => {
        saved = await this.applyLedgerReceipt(workRef, saved, plan);
        const current = saved.ledger.view;
        if (
          saved.ledger.phase !== 'held' ||
          current?.summary.approvalState !== 'ready' ||
          canonicalJson(current.approvalPin) !== canonicalJson(pin)
        )
          throw new ConflictException(
            'Read and review the current ready approval version first',
          );
        await this.work.replace(workRef, {
          ...saved,
          state: 'prepared',
          grant: undefined,
          locator: undefined,
          actionReview: undefined,
          ledger: { ...saved.ledger, reviewedApprovalVersion: pin.version },
        });
      },
    );
  }
  /** Executes exactly one explicit reserved request. Only an authoritative held/no_effect continuation may be resubmitted. */
  async performLedger(reference: string, workRef: string) {
    return this.ledgerLocked(reference, workRef, async (saved) => {
      if (!saved.ledger.requestId)
        throw new ConflictException('Reserve this exact saved request first');
      const receipt = await this.ports.bound(reference, undefined, (v) =>
        v.resources.requests.receipt(saved.ledger.requestId!),
      );
      saved = await this.adoptLedgerReceipt(reference, workRef, saved, receipt);
      if (['accepted', 'resource_ready'].includes(saved.ledger.phase))
        return this.ports.readWork(reference, workRef);
      if (
        saved.state === 'unknown' ||
        ['mutation_unknown', 'authorization_unknown'].includes(
          saved.ledger.phase,
        )
      )
        throw new ConflictException(
          'The exact operation is still unresolved; do not replay it',
        );
      if (
        saved.ledger.phase === 'held' &&
        (saved.ledger.view?.summary.approvalState !== 'ready' ||
          saved.ledger.reviewedApprovalVersion !==
            saved.ledger.view.approvalPin?.version)
      )
        throw new ConflictException(
          'Wait for quorum, then deliberately review its exact ready version',
        );
      const context = await this.ports.bound(
        reference,
        undefined,
        async (v) => {
          const session = v.session.material.session;
          if (
            !session.action_authorization_enabled ||
            !this.settings.provider.actionPolicy
          )
            throw new ConflictException(
              'Qualified fresh authorization must be configured before this operation',
            );
          const chainId = await checkLedgerAuthority(
            this.settings,
            v,
            saved.spec.command,
          );
          if (chainId !== saved.ledger.chainId)
            throw new ForbiddenException('The frozen request chain changed');
          return { sessionId: session.session_id };
        },
      );
      const grant =
        saved.grant &&
        saved.grantSession === context.sessionId &&
        Date.parse(saved.grant.expires_at) > Date.now()
          ? saved.grant
          : undefined;
      if (grant && saved.locator && saved.actionReview) {
        const exact = await this.ports.auth.inspectAction(
          reference,
          saved.locator,
        );
        if (canonicalJson(exact) !== canonicalJson(saved.actionReview)) {
          await this.work.replace(workRef, {
            ...saved,
            state: 'prepared',
            grant: undefined,
            locator: undefined,
            actionReview: undefined,
          });
          throw new ForbiddenException(
            'The exact human review changed; review again',
          );
        }
      }
      await this.keepLedgerFence(saved, workRef);
      const priorPhase = saved.ledger.phase;
      saved = {
        ...saved,
        state: 'requesting',
        grant: undefined,
        ledger: {
          ...saved.ledger,
          phase: 'mutation_unknown',
          mutationSessionId: context.sessionId,
          grantVerified: !!grant,
        },
      };
      await this.work.replace(workRef, saved);
      try {
        const reply = await this.ports.auth.withRequestResources(
          reference,
          saved.ledger.requestId!,
          grant,
          (v) => executeLedger(v, saved.spec.command, saved.key),
        );
        saved = {
          ...saved,
          ledger: {
            ...saved.ledger,
            reply: ledgerReply(saved.spec.command, reply),
          },
        };
        await this.work.replace(workRef, saved);
        const exact = await this.ports.bound(reference, undefined, (v) =>
          v.resources.requests.receipt(saved.ledger.requestId!),
        );
        const updated = await this.adoptLedgerReceipt(
          reference,
          workRef,
          saved,
          exact,
        );
        if (updated.ledger.phase === 'accepted' && !grant)
          throw new ForbiddenException(
            'A fresh human grant was not established; keep this outcome for investigation',
          );
        return this.ports.readWork(reference, workRef);
      } catch (error) {
        if (
          error instanceof XKOVAApiError &&
          error.code === 'human_authorization_required'
        ) {
          const locator = z
            .object({ authorization_token: opaque })
            .passthrough()
            .parse(error.details).authorization_token;
          const actionReview = await this.ports.auth.inspectAction(
            reference,
            locator,
          );
          await this.work.replace(workRef, {
            ...saved,
            state: 'authorization_required',
            grant: undefined,
            locator,
            actionReview,
            ledger: {
              ...saved.ledger,
              phase: priorPhase === 'held' ? 'held' : 'reserved',
            },
          });
          throw new HumanActionRequired(workRef);
        }
        // Even a 4xx does not authorize reissuing a business write; the exact receipt decides its effect.
        await this.work.replace(workRef, {
          ...saved,
          state: 'unknown',
          grant: undefined,
          ledger: { ...saved.ledger, phase: 'mutation_unknown' },
        });
        throw error;
      }
    });
  }
  /** After normal Console assignment and a NEW login, inspect the exact created resource's own lifecycle. */
  async ledgerLifecycle(reference: string, workRef: string) {
    return this.reconcileLedger(
      reference,
      workRef,
      (saved) => this.readLifecycle(reference, saved),
      async (saved, current) => {
        const cp = saved.ledger;
        const ready = ['active', 'paused', 'confirmed'].includes(current.state);
        await this.work.replace(workRef, {
          ...saved,
          ledger: {
            ...cp,
            lifecycle: current,
            phase: ready ? 'resource_ready' : 'accepted',
          },
        });
        if (ready) {
          const fence = await this.financialFences.get(cp.fenceKey);
          if (fence?.workRef === workRef)
            await this.financialFences.delete(cp.fenceKey);
        }
      },
    );
  }
  /** Upstream reads of the exact created or changed resource's lifecycle. Writes nothing. */
  private async readLifecycle(reference: string, saved: LedgerWork) {
    const cp = saved.ledger,
      r = cp.view?.summary.resultReference;
    if (!cp.view || cp.view.summary.state !== 'committed' || !r)
      throw new ConflictException('Read the accepted exact receipt first');
    const current = await this.ports.bound(reference, undefined, async (v) => {
      const s = v.session.material.session;
      if (
        isLedgerCreation(saved.spec.command) &&
        s.session_id === cp.mutationSessionId
      )
        throw new ConflictException(
          'Have the Console administrator assign the new resource, then sign out and sign in again',
        );
      const walletId =
        saved.spec.command.operation === 'tokenization.control_safe.create'
          ? cp.view!.identity.reservedResourceId
          : r.resource_kind === 'treasury_wallet'
            ? r.id
            : undefined;
      if (walletId) {
        if (!s.resource_grants.treasury_wallet_ids.includes(walletId))
          throw new ForbiddenException(
            'The new Safe has not been explicitly assigned to this membership',
          );
        const value = await v.resources.treasury.getWallet(walletId);
        if (
          value.id !== walletId ||
          value.chain_id !== cp.chainId ||
          value.tenant_id !== s.tenant_id ||
          !value.chain.is_testnet ||
          !this.settings.provider.allowedChainRefs.includes(value.chain.ref)
        )
          throw new ForbiddenException(
            'The exact Safe lifecycle binding changed',
          );
        const state =
          saved.spec.command.operation === 'treasury.revenue.designate' &&
          !value.is_revenue_treasury
            ? 'awaiting_designation'
            : value.state;
        return {
          kind:
            saved.spec.command.operation === 'tokenization.control_safe.create'
              ? 'control_safe_wallet'
              : 'treasury_wallet',
          id: walletId,
          state,
          address: value.address,
          transactionHash: value.deploy_tx_hash,
        };
      }
      if (r.resource_kind === 'customer_token') {
        if (!s.resource_grants.customer_token_ids.includes(r.id))
          throw new ForbiddenException(
            'The new token has not been explicitly assigned to this membership',
          );
        const value = await v.resources.tokenization.retrieve(r.id);
        if (
          value.id !== r.id ||
          value.chain_id !== cp.chainId ||
          !value.chain.is_testnet ||
          !this.settings.provider.allowedChainRefs.includes(value.chain.ref)
        )
          throw new ForbiddenException(
            'The exact token lifecycle binding changed',
          );
        return {
          kind: 'customer_token',
          id: r.id,
          state: value.status,
          address: value.token_proxy_address,
        };
      }
      if (
        r.resource_kind === 'treasury_transfer' &&
        'resource_id' in saved.spec.command
      ) {
        if (
          !s.resource_grants.treasury_wallet_ids.includes(
            saved.spec.command.resource_id,
          )
        )
          throw new ForbiddenException('This Safe assignment is unavailable');
        const value = await v.resources.treasury.getTransfer(r.id);
        const wallet = await v.resources.treasury.getWallet(
          saved.spec.command.resource_id,
        );
        if (
          value.id !== r.id ||
          value.treasury_wallet_id !== wallet.id ||
          value.kind !==
            (saved.spec.command.operation === 'treasury.signer.add'
              ? 'add_signer'
              : saved.spec.command.operation === 'treasury.signer.remove'
                ? 'remove_signer'
                : 'change_threshold') ||
          wallet.id !== saved.spec.command.resource_id ||
          wallet.chain_id !== cp.chainId ||
          wallet.tenant_id !== s.tenant_id ||
          !wallet.chain.is_testnet ||
          value.chain.ref !== wallet.chain.ref ||
          !this.settings.provider.allowedChainRefs.includes(wallet.chain.ref)
        )
          throw new ForbiddenException(
            'The exact configuration proposal changed',
          );
        return {
          kind: 'treasury_transfer',
          id: r.id,
          state: value.state,
          transactionHash: value.execute_tx_hash,
        };
      }
      throw new ConflictException(
        'This result needs its supported resource lifecycle',
      );
    });
    return current;
  }
}

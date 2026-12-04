import { ConflictException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import { ledgerCommand, type LedgerCommand } from '@starter/contracts';
import type { WorkforceAuthority } from '../auth/workforce.js';
import type { WorkforceRuntimeSettings } from './config.js';
import {
  inspectWorkforceRequestReceipt,
  type WorkforceReceiptExpectation,
} from './request-receipt.js';

export type LedgerView = ReturnType<typeof inspectWorkforceRequestReceipt>;
/** Encrypted local request checkpoint. A receipt is correlation, never a resource/admission grant. */
export interface LedgerCheckpoint {
  schemaVersion: 1;
  chainId: string;
  fenceKey: string;
  phase:
    | 'unreserved'
    | 'reserving'
    | 'reservation_unknown'
    | 'reserved'
    | 'mutation_unknown'
    | 'authorization_unknown'
    | 'held'
    | 'accepted'
    | 'resource_ready';
  requestId?: string;
  view?: LedgerView;
  reviewedApprovalVersion?: number;
  mutationSessionId?: string;
  grantVerified?: boolean;
  reply?: {
    id?: string;
    draftTransferId?: string;
    authorityWalletId?: string;
    operationId?: string;
    approvalId?: string;
  };
  lifecycle?: {
    kind: string;
    id: string;
    state: string;
    address?: string | null;
    transactionHash?: string | null;
  };
  lastReadAt?: string;
}
/** Public input validation with explicit app scope; the API still checks roles, quorum and delegation. */
export function parseLedgerCommand(
  settings: WorkforceRuntimeSettings,
  value: unknown,
): LedgerCommand {
  const command = ledgerCommand.parse(value);
  if (
    (settings.starter === 'treasury') !==
    command.operation.startsWith('treasury.')
  )
    throw new ForbiddenException('This operation is outside this starter');
  return command;
}
export const isLedgerCreation = (command: LedgerCommand) =>
  !('resource_id' in command);
function fail(message: string): never {
  throw new ConflictException(message);
}
function allowedChain(
  settings: WorkforceRuntimeSettings,
  chain: { kind: string; is_testnet: boolean; ref: string },
) {
  if (
    chain.kind !== 'evm' ||
    !chain.is_testnet ||
    !settings.provider.allowedChainRefs.includes(chain.ref)
  )
    fail('Choose a verified configured sandbox chain');
}
/** Reads only current explicit grants. It never tries a machine-key fallback or /chains/available. */
export async function ledgerSetupFor(
  settings: WorkforceRuntimeSettings,
  bound: WorkforceAuthority,
) {
  const session = bound.session.material.session;
  const safes = [];
  for (const id of session.resource_grants.treasury_wallet_ids.slice(0, 20)) {
    const wallet = await bound.resources.treasury.getWallet(id);
    if (wallet.id !== id || wallet.tenant_id !== session.tenant_id)
      fail('The granted Safe identity changed');
    allowedChain(settings, wallet.chain);
    safes.push({
      id: wallet.id,
      address: wallet.address,
      name: wallet.name,
      chainId: wallet.chain_id,
      chainRef: wallet.chain.ref,
      state: wallet.state,
    });
  }
  const chains = (settings.provider.creationChains ?? []).filter((v) =>
    settings.provider.allowedChainRefs.includes(v.ref),
  );
  return {
    creationOperations: [...session.creation_operations],
    chains,
    safes,
    signerRemovalAvailable: true,
  };
}
/** Resolves exact selected chain/resource under current authority before reserving or executing. */
export async function checkLedgerAuthority(
  settings: WorkforceRuntimeSettings,
  bound: WorkforceAuthority,
  command: LedgerCommand,
) {
  const session = bound.session.material.session;
  if ('resource_id' in command) {
    if (
      !session.resource_grants.treasury_wallet_ids.includes(command.resource_id)
    )
      throw new ForbiddenException(
        'This Safe is not assigned to this staff application',
      );
    const wallet = await bound.resources.treasury.getWallet(
      command.resource_id,
    );
    if (
      wallet.id !== command.resource_id ||
      wallet.tenant_id !== session.tenant_id
    )
      fail('Safe identity changed');
    allowedChain(settings, wallet.chain);
    return wallet.chain_id;
  }
  if (!session.creation_operations.includes(command.operation))
    throw new ForbiddenException(
      'Creation delegation is disabled for this staff membership',
    );
  const selected = (settings.provider.creationChains ?? []).find(
    (v) => v.id === command.request_body.chain_id,
  );
  if (!selected || !settings.provider.allowedChainRefs.includes(selected.ref))
    fail('Configure the exact selected test chain from verified Console setup');
  if ('adminSafeAddress' in command.request_body) {
    const setup = await ledgerSetupFor(settings, bound);
    const expectedAddress = command.request_body.adminSafeAddress.toLowerCase();
    if (
      !setup.safes.some(
        (v) =>
          v.chainId === selected.id &&
          v.state === 'active' &&
          v.address.toLowerCase() === expectedAddress,
      )
    )
      fail('Assign and activate the same-chain admin Safe before deployment');
  }
  return selected.id;
}
/** Stable resource fence shared with existing transfers; creation is fenced before its first reservation. */
export function ledgerFence(
  command: LedgerCommand,
  owner: string,
  chainId: string,
) {
  return 'resource_id' in command
    ? `vault:${command.resource_id}`
    : `ledger-create:${owner}:${command.operation}:${chainId}`;
}
/** Uses the exact published business method/body/query with one retained key; no replay loop exists. */
export async function executeLedger(
  bound: WorkforceAuthority,
  command: LedgerCommand,
  key: string,
) {
  const options = { idempotencyKey: key };
  switch (command.operation) {
    case 'treasury.wallet.create':
      return bound.resources.treasury.createWallet(
        command.request_body,
        options,
      );
    case 'tokenization.control_safe.create':
      return bound.resources.tokenization.createControlSafe(
        command.request_body,
        options,
      );
    case 'tokenization.erc20.deploy':
      return bound.resources.tokenization.deployErc20(
        command.request_body,
        options,
      );
    case 'tokenization.erc721.deploy':
      return bound.resources.tokenization.deployErc721(
        command.request_body,
        options,
      );
    case 'tokenization.erc1155.deploy':
      return bound.resources.tokenization.deployErc1155(
        command.request_body,
        options,
      );
    case 'treasury.signer.add':
      return bound.resources.treasury.addSigner(
        command.resource_id,
        command.request_body,
        options,
      );
    case 'treasury.signer.remove':
      return bound.resources.treasury.deleteSigner(
        command.resource_id,
        command.staff_id,
        options,
        command.query ?? {},
      );
    case 'treasury.threshold.change':
      return bound.resources.treasury.changeThreshold(
        command.resource_id,
        command.request_body,
        options,
      );
    case 'treasury.revenue.designate':
      return bound.resources.treasury.designateRevenueWallet(
        command.resource_id,
        options,
      );
  }
}
/** Exact server-retained expectation, with mutable approval.version handled explicitly by the workflow. */
export function ledgerExpectation(
  command: LedgerCommand,
  checkpoint: LedgerCheckpoint,
  requestId = checkpoint.requestId,
): WorkforceReceiptExpectation {
  if (!requestId) fail('Recover the same reservation before proceeding');
  const identity = checkpoint.view?.identity;
  return {
    requestId,
    operation: command.operation,
    chainId: checkpoint.chainId,
    targetResourceId: 'resource_id' in command ? command.resource_id : null,
    ...(identity?.reservedResourceId
      ? { reservedResourceId: identity.reservedResourceId }
      : {}),
    ...(identity?.operationId ? { operationId: identity.operationId } : {}),
  };
}
/** Pins immutable approval fields and result identity; normal version advancement is shown for deliberate review. */
export function checkLedgerReceipt(
  command: LedgerCommand,
  checkpoint: LedgerCheckpoint,
  value: unknown,
): LedgerView {
  const requestId =
    checkpoint.requestId ??
    z.object({ request_id: z.uuid() }).parse(value).request_id;
  const view = inspectWorkforceRequestReceipt(
    value,
    ledgerExpectation(command, checkpoint, requestId),
  );
  const prior = checkpoint.view;
  const result = view.summary.resultReference;
  if (view.summary.state === 'committed') {
    if (!result) fail('The accepted receipt has no exact result');
    if (!isLedgerCreation(command)) {
      if (command.operation === 'treasury.revenue.designate') {
        if (
          result.resource_kind !== 'treasury_wallet' ||
          result.id !== command.resource_id
        )
          fail('The designation result differs from the selected Safe');
      } else if (result.resource_kind !== 'treasury_transfer')
        fail('The configuration result is not a signing proposal');
    }
  } else if (result)
    fail('An unresolved request cannot claim a product result');
  if (view.summary.assignmentRequired !== isLedgerCreation(command))
    fail('The resource assignment requirement changed');
  if (prior?.approvalPin) {
    const a = prior.approvalPin,
      b = view.approvalPin;
    if (
      !b ||
      a.approval_request_id !== b.approval_request_id ||
      a.fingerprint !== b.fingerprint ||
      a.requirement_version !== b.requirement_version ||
      b.version < a.version
    )
      fail(
        'The pinned governance requirement changed; keep this request unresolved',
      );
  }
  if (
    prior?.summary.state === 'committed' &&
    view.summary.state !== 'committed'
  )
    fail('The exact receipt regressed');
  if (prior?.summary.state === 'held' && view.summary.state === 'reserved')
    fail('The held receipt regressed');
  if (
    prior?.summary.resultReference &&
    JSON.stringify(prior.summary.resultReference) !==
      JSON.stringify(view.summary.resultReference)
  )
    fail('The exact result reference changed');
  const reply = checkpoint.reply,
    r = view.summary.resultReference;
  if (r && reply) {
    if (reply.draftTransferId && r.id !== reply.draftTransferId)
      fail('The returned proposal differs from the exact receipt');
    if (reply.id && r.id !== reply.id)
      fail('The returned creation differs from the exact receipt');
    if (
      reply.authorityWalletId &&
      reply.authorityWalletId !== view.identity.reservedResourceId
    )
      fail('Control Safe wallet correlation changed');
    if (reply.operationId && view.identity.operationId !== reply.operationId)
      fail('The token deployment operation changed');
  }
  if (
    reply?.approvalId &&
    view.approvalPin?.approval_request_id !== reply.approvalId
  )
    fail('The approval acknowledgment differs from its receipt');
  return view;
}
/** Retains only public correlation identifiers, never raw response payloads or provider credentials. */
export function ledgerReply(
  command: LedgerCommand,
  value: unknown,
): LedgerCheckpoint['reply'] {
  const resource = (prefix: string) =>
    z.string().regex(new RegExp(`^${prefix}_[0-9A-Za-z]{22}$`));
  const held = z
    .object({
      status: z.literal('pending_approval'),
      pending_approval_request_id: resource('areq'),
    })
    .passthrough()
    .safeParse(value);
  if (held.success)
    return { approvalId: held.data.pending_approval_request_id };
  if (command.operation.startsWith('tokenization.erc')) {
    const reply = z
      .object({
        customer_token_id: resource('ctk'),
        operation_id: resource('tkop'),
      })
      .passthrough()
      .parse(value);
    return { id: reply.customer_token_id, operationId: reply.operation_id };
  }
  if (command.operation === 'tokenization.control_safe.create') {
    const reply = z
      .object({ id: resource('tka'), treasury_wallet_id: resource('vlt') })
      .passthrough()
      .parse(value);
    return { id: reply.id, authorityWalletId: reply.treasury_wallet_id };
  }
  if (
    command.operation === 'treasury.wallet.create' ||
    command.operation === 'treasury.revenue.designate'
  ) {
    const reply = z
      .object({ id: resource('vlt') })
      .passthrough()
      .parse(value);
    if (
      command.operation === 'treasury.revenue.designate' &&
      reply.id !== command.resource_id
    )
      fail('The returned designation is for another Safe');
    return { id: reply.id };
  }
  if (!('resource_id' in command)) fail('The creation reply is unsupported');
  const reply = z
    .object({
      wallet: z.object({ id: resource('vlt') }).passthrough(),
      draft_transfer_id: resource('trf'),
    })
    .passthrough()
    .parse(value);
  if (reply.wallet.id !== command.resource_id)
    fail('The returned configuration proposal is for another Safe');
  return { draftTransferId: reply.draft_transfer_id };
}

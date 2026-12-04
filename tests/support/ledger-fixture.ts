import { randomBytes, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { ledgerCommand, type LedgerCommand } from '@starter/contracts';
import { z } from 'zod';
import type { WorkforceRuntimeSettings } from '../../apps/api/src/sandbox/config.js';

const id = (prefix: string) =>
  `${prefix}_${randomBytes(20).toString('hex').slice(0, 22)}`;
const copy = <T>(v: T): T => structuredClone(v);
type Receipt = {
  request_id: string;
  request_kind: 'creation' | 'mutation';
  operation: LedgerCommand['operation'];
  chain_id: string;
  target_resource_id: string | null;
  reserved_resource_id: string | null;
  operation_id: string | null;
  state: 'reserved' | 'held' | 'committed';
  outcome: 'unresolved' | 'no_effect' | 'accepted';
  assignment_required: boolean;
  approval: {
    approval_request_id: string;
    fingerprint: string;
    requirement_version: number;
    version: number;
    state: string;
  } | null;
  result_reference: {
    resource_kind:
      | 'treasury_wallet'
      | 'token_authority'
      | 'customer_token'
      | 'treasury_transfer';
    id: string;
  } | null;
  receipt?: Record<string, unknown>;
};
type Reservation = {
  actor: number;
  key: string;
  command: LedgerCommand;
  receipt: Receipt;
  reply?: Record<string, unknown>;
};
/** Synthetic customer-API ledger only. It performs no actual provisioning, chain work or Console approval. */
export function ledgerFixture(
  settings: WorkforceRuntimeSettings,
  chainId: string,
  chain: {
    ref: string;
    kind: 'evm';
    is_testnet: boolean;
    name: string;
    native_symbol: string;
  },
  mutation: (
    command: Extract<LedgerCommand, { resource_id: string }>,
  ) => Record<string, unknown>,
) {
  const records = new Map<string, Reservation>(),
    byKey = new Map<string, string>();
  const createdWallets = new Map<string, Record<string, unknown>>(),
    createdTokens = new Map<string, Record<string, unknown>>();
  const assignments = new Map<number, { vaults: string[]; tokens: string[] }>();
  const controls = {
    creationOperations: [] as string[],
    failAfterReservation: false,
    failAfterMutation: false,
    hold: false,
    corruptReceipt: false,
  };
  const metrics = {
    reservations: 0,
    reservationCalls: 0,
    mutations: 0,
    receiptReads: 0,
  };
  const error = (status: number) =>
    Response.json(
      {
        code: 'controlled_ledger_denied',
        message: 'Controlled ledger refusal',
        correlation_id: randomUUID(),
      },
      { status },
    );
  function grants(actor: number) {
    return copy(assignments.get(actor) ?? { vaults: [], tokens: [] });
  }
  function requestFor(header: string | null) {
    return header ? records.get(header) : undefined;
  }
  function expected(r: Reservation) {
    const c = r.command;
    switch (c.operation) {
      case 'treasury.wallet.create':
        return {
          method: 'POST',
          path: '/treasury/wallets',
          body: c.request_body,
          query: '',
        };
      case 'tokenization.control_safe.create':
        return {
          method: 'POST',
          path: '/tokenization/authorities/control-safes',
          body: c.request_body,
          query: '',
        };
      case 'tokenization.erc20.deploy':
        return {
          method: 'POST',
          path: '/tokenization/erc20',
          body: c.request_body,
          query: '',
        };
      case 'tokenization.erc721.deploy':
        return {
          method: 'POST',
          path: '/tokenization/erc721',
          body: c.request_body,
          query: '',
        };
      case 'tokenization.erc1155.deploy':
        return {
          method: 'POST',
          path: '/tokenization/erc1155',
          body: c.request_body,
          query: '',
        };
      case 'treasury.signer.add':
        return {
          method: 'POST',
          path: `/treasury/wallets/${c.resource_id}/signers`,
          body: c.request_body,
          query: '',
        };
      case 'treasury.signer.remove':
        return {
          method: 'DELETE',
          path: `/treasury/wallets/${c.resource_id}/signers/${c.staff_id}`,
          body: {},
          query:
            c.query?.acknowledged_unsafe === undefined
              ? ''
              : `?acknowledged_unsafe=${c.query.acknowledged_unsafe}`,
        };
      case 'treasury.threshold.change':
        return {
          method: 'POST',
          path: `/treasury/wallets/${c.resource_id}/threshold`,
          body: c.request_body,
          query: '',
        };
      case 'treasury.revenue.designate':
        return {
          method: 'POST',
          path: `/treasury/wallets/${c.resource_id}/designate-revenue`,
          body: {},
          query: '',
        };
    }
  }
  async function direct(
    path: string,
    method: string,
    headers: Headers,
    body: unknown,
    actor: number,
    material: Record<string, unknown>,
  ) {
    const session = z
      .object({
        creation_operations: z.array(z.string()),
        resource_grants: z.object({
          treasury_wallet_ids: z.array(z.string()),
          customer_token_ids: z.array(z.string()),
        }),
      })
      .parse(material);
    if (path === '/workforce-auth/requests' && method === 'POST') {
      metrics.reservationCalls++;
      const command = ledgerCommand.parse(body),
        key = headers.get('Idempotency-Key')!;
      const found = byKey.get(`${actor}:${key}`);
      if (found) {
        const r = records.get(found)!;
        return JSON.stringify(r.command) === JSON.stringify(command)
          ? Response.json(copy(r.receipt))
          : error(409);
      }
      if (
        'resource_id' in command
          ? !session.resource_grants.treasury_wallet_ids.includes(
              command.resource_id,
            )
          : !session.creation_operations.includes(command.operation)
      )
        return error(403);
      const creation = !('resource_id' in command),
        token = command.operation.startsWith('tokenization.erc');
      const receipt: Receipt = {
        request_id: randomUUID(),
        request_kind: creation ? 'creation' : 'mutation',
        operation: command.operation,
        chain_id: chainId,
        target_resource_id:
          'resource_id' in command ? command.resource_id : null,
        reserved_resource_id: creation ? id(token ? 'ctk' : 'vlt') : null,
        operation_id: token ? id('tkop') : null,
        state: 'reserved',
        outcome: 'unresolved',
        assignment_required: creation,
        approval: null,
        result_reference: null,
      };
      records.set(receipt.request_id, { actor, key, command, receipt });
      byKey.set(`${actor}:${key}`, receipt.request_id);
      metrics.reservations++;
      if (controls.failAfterReservation) {
        controls.failAfterReservation = false;
        throw new Error('Controlled reservation response loss after storage');
      }
      return Response.json(copy(receipt));
    }
    if (path.startsWith('/workforce-auth/requests/') && method === 'GET') {
      metrics.receiptReads++;
      const r = records.get(path.split('/').at(-1)!);
      if (!r || r.actor !== actor) return error(403);
      return Response.json(
        controls.corruptReceipt
          ? { ...copy(r.receipt), request_id: randomUUID() }
          : copy(r.receipt),
      );
    }
    const wallet = createdWallets.get(path.replace('/treasury/wallets/', ''));
    if (wallet && method === 'GET')
      return session.resource_grants.treasury_wallet_ids.includes(
        String(wallet.id),
      )
        ? Response.json(copy(wallet))
        : error(403);
    const token = createdTokens.get(path.replace('/tokenization/tokens/', ''));
    if (token && method === 'GET')
      return session.resource_grants.customer_token_ids.includes(
        String(token.id),
      )
        ? Response.json(copy(token))
        : error(403);
    const tokenOperations =
      /^\/tokenization\/tokens\/(ctk_[A-Za-z0-9]{22})\/operations$/.exec(path);
    if (
      tokenOperations &&
      createdTokens.has(tokenOperations[1]!) &&
      method === 'GET'
    )
      return session.resource_grants.customer_token_ids.includes(
        tokenOperations[1]!,
      )
        ? Response.json({ data: [] })
        : error(403);
    if (
      createdWallets.has(
        path.replace(/\/balance$/, '').replace('/treasury/wallets/', ''),
      ) &&
      path.endsWith('/balance')
    ) {
      const walletId = path.split('/')[3]!;
      return session.resource_grants.treasury_wallet_ids.includes(walletId)
        ? Response.json({
            treasury_wallet_id: walletId,
            chain_id: chainId,
            balances: [],
            fetched_at: new Date().toISOString(),
          })
        : error(403);
    }
    const transfers =
      /^\/treasury\/wallets\/(vlt_[A-Za-z0-9]{22})\/transfers$/.exec(path);
    if (transfers && createdWallets.has(transfers[1]!) && method === 'GET')
      return session.resource_grants.treasury_wallet_ids.includes(transfers[1]!)
        ? Response.json({ data: [], has_more: false, next_cursor: null })
        : error(403);
  }
  function validate(
    r: Reservation,
    path: string,
    method: string,
    query: string,
    body: unknown,
    key: string,
    actor: number,
  ) {
    if (r.actor !== actor || r.key !== key) return false;
    const spec = expected(r);
    expect({ path, method, query, body }).toEqual(spec);
    return true;
  }
  async function execute(r: Reservation) {
    if (r.receipt.state === 'committed') return Response.json(copy(r.reply));
    if (controls.hold && r.receipt.approval?.state !== 'ready') {
      r.receipt.state = 'held';
      r.receipt.outcome = 'no_effect';
      r.receipt.approval ??= {
        approval_request_id: id('areq'),
        fingerprint: 'controlled-immutable-fingerprint',
        requirement_version: 1,
        version: 1,
        state: 'pending',
      };
      return Response.json(
        {
          status: 'pending_approval',
          pending_approval_request_id: r.receipt.approval.approval_request_id,
        },
        { status: 202 },
      );
    }
    const c = r.command,
      now = new Date().toISOString();
    let reply: Record<string, unknown>;
    if (!('resource_id' in c)) {
      const reserved = r.receipt.reserved_resource_id!;
      if (c.operation.startsWith('tokenization.erc')) {
        const b = c.request_body as {
          name: string;
          symbol: string;
          decimals?: number;
          accessControl?: string;
        };
        createdTokens.set(reserved, {
          id: reserved,
          standard: c.operation.split('.')[1],
          name: b.name,
          symbol: b.symbol,
          decimals: b.decimals ?? null,
          status: 'pending_deploy',
          chain_id: chainId,
          chain,
          token_proxy_address: '0x4444444444444444444444444444444444444444',
          access_registry_proxy_address: null,
          access_control: b.accessControl ?? null,
          created_at: now,
        });
        reply = {
          customer_token_id: reserved,
          operation_id: r.receipt.operation_id,
          status: 'pending_deploy',
          token_proxy_address: '0x4444444444444444444444444444444444444444',
        };
        r.receipt.result_reference = {
          resource_kind: 'customer_token',
          id: reserved,
        };
      } else {
        const b = c.request_body as {
          name: string;
          threshold: number;
          signer_staff_ids: string[];
        };
        const wallet = {
          id: reserved,
          tenant_id: settings.provider.tenantId,
          chain_id: chainId,
          chain,
          name: b.name,
          address: '0x6666666666666666666666666666666666666666',
          threshold: b.threshold,
          state: 'deploying',
          is_revenue_treasury: false,
          signers: b.signer_staff_ids.map((staff_id) => ({ staff_id })),
          deploy_tx_hash: null,
          created_at: now,
          updated_at: now,
        };
        createdWallets.set(reserved, wallet);
        if (c.operation === 'tokenization.control_safe.create') {
          reply = {
            id: id('tka'),
            kind: 'safe',
            purpose: 'operator',
            safe_purpose: 'token_control',
            managed_safe_state: 'deploying',
            address: wallet.address,
            label: b.name,
            managed_safe_id: id('msf'),
            treasury_wallet_id: reserved,
            verified_at: null,
            created_at: now,
          };
          r.receipt.result_reference = {
            resource_kind: 'token_authority',
            id: String(reply.id),
          };
        } else {
          reply = wallet;
          r.receipt.result_reference = {
            resource_kind: 'treasury_wallet',
            id: reserved,
          };
        }
      }
    } else {
      reply = mutation(c);
      r.receipt.result_reference =
        c.operation === 'treasury.revenue.designate'
          ? { resource_kind: 'treasury_wallet', id: String(reply.id) }
          : {
              resource_kind: 'treasury_transfer',
              id: String(reply.draft_transfer_id),
            };
    }
    metrics.mutations++;
    r.reply = reply;
    r.receipt.receipt = copy(reply);
    r.receipt.state = 'committed';
    r.receipt.outcome = 'accepted';
    if (r.receipt.approval) {
      r.receipt.approval.state = 'applied';
      r.receipt.approval.version++;
    }
    if (controls.failAfterMutation) {
      controls.failAfterMutation = false;
      throw new Error('Controlled business response loss after commit');
    }
    return Response.json(copy(reply));
  }
  return {
    controls,
    metrics,
    records,
    createdWallets,
    createdTokens,
    grants,
    direct,
    requestFor,
    validate,
    execute,
    approve(requestId: string) {
      const r = records.get(requestId)!;
      if (!r.receipt.approval) throw Error('No controlled approval');
      r.receipt.approval.state = 'ready';
      r.receipt.approval.version++;
    },
    assign(requestId: string, actor: number) {
      const r = records.get(requestId)!,
        g = assignments.get(actor) ?? { vaults: [], tokens: [] };
      const resource = r.receipt.reserved_resource_id!;
      const field = r.command.operation.startsWith('tokenization.erc')
        ? 'tokens'
        : 'vaults';
      if (!g[field].includes(resource)) g[field].push(resource);
      assignments.set(actor, g);
    },
    activate(requestId: string) {
      const r = records.get(requestId)!;
      const resource = r.receipt.reserved_resource_id!;
      const value = createdWallets.get(resource) ?? createdTokens.get(resource);
      if (!value) throw Error('No controlled resource');
      if ('state' in value) value.state = 'active';
      else value.status = 'active';
    },
  };
}

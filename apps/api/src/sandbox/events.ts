import { z } from 'zod';
import { XKOVAClient } from '@xkova/sdk';
import {
  verifyWebhookSignature,
  type WebhookEventType,
} from '@xkova/sdk/webhook';
import type { Pool } from 'pg';
import { RecordCipher } from '../persistence/cipher.js';
import { WebhookObservations } from '../webhooks/observations.js';
import { WebhookInbox } from '../webhooks/inbox.js';
import type { OriginalWebhookRequest } from '../webhooks/request.js';
import type { WorkforceRuntimeSettings } from './config.js';

/** Exact published SDK15 event names; no wildcard or fabricated event family. */
export const workforceEventTypes = [
  'treasury.transfer.cancelled',
  'treasury.transfer.drafted',
  'treasury.transfer.executed',
  'treasury.transfer.ready_to_execute',
  'treasury.transfer.signed',
  'treasury.transfer.confirmed',
  'treasury.transfer.failed',
  'tokenization.operation.confirmed',
  'tokenization.operation.failed',
] as const satisfies readonly WebhookEventType[];

const publicId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const hint = z.object({
  id: z.string().min(1).max(200),
  type: z.enum(workforceEventTypes),
  version: z.string().min(1).max(80),
  created_at: z.iso.datetime(),
  environment: z.literal('sandbox').optional(),
  resource_type: z.string().min(1).max(80),
  resource_id: publicId,
  actor: z.object({ type: z.string().min(1) }),
  data: z.record(z.string(), z.unknown()),
});
type Hint = z.infer<typeof hint>;
type Observation = {
  expiresAt: number;
  resourceId: string;
  resourceKind: 'treasury_transfer' | 'tokenization_operation';
  customerTokenId: string | null;
  status: string;
  transactionHash: string | null;
  observedAt: string;
};

/**
 * Proposed independently copyable starter implementation, not an active QA sidecar.
 * Signed events are delivery hints. Every processed hint makes an authoritative
 * SDK read; no event-supplied status, balance, principal or resource URL is applied.
 */
export class WorkforceEvents {
  private readonly client: XKOVAClient;
  private readonly inbox: WebhookInbox;
  private readonly observations: WebhookObservations<Observation>;
  private current: Promise<void> | undefined;

  constructor(
    private readonly settings: WorkforceRuntimeSettings,
    private readonly pool: Pool,
    fetchImpl?: typeof fetch,
  ) {
    const configuration = settings.provider.webhook;
    if (!configuration || !configuration.observerApiKey.startsWith('xkv_test_'))
      throw new Error(
        'Dedicated sandbox webhook observer configuration required',
      );
    if (configuration.observerApiKey === settings.provider.apiKey)
      throw new Error(
        'Webhook observer must use its separately scoped read-only principal',
      );
    this.client = XKOVAClient.forTenant({
      baseUrl: settings.apiUrl,
      apiKey: configuration.observerApiKey,
      timeoutMs: 5000,
      fetchImpl,
    });
    const cipher = new RecordCipher(
      'current',
      new Map([['current', settings.encryptionKey]]),
    );
    this.inbox = new WebhookInbox(
      pool,
      cipher,
      `${settings.starter}:${settings.provider.workspaceId}`,
      configuration.secret,
    );
    this.observations = new WebhookObservations<Observation>(
      pool,
      `${settings.starter}:webhook-observations:${settings.provider.workspaceId}`,
      cipher,
    );
  }

  /** A missing/wrong workspace or non-sandbox key fails before the listener starts. */
  async initialize(): Promise<void> {
    await this.pool.query('SELECT scope FROM webhook_inbox LIMIT 0');
    await this.pool.query('SELECT scope FROM webhook_receipts LIMIT 0');
    await this.pool.query('SELECT scope FROM webhook_observations LIMIT 0');
    const workspace = await this.client.workspaces.retrieve(
      this.settings.provider.workspaceId,
    );
    if (
      workspace.id !== this.settings.provider.workspaceId ||
      workspace.tenant_id !== this.settings.provider.tenantId ||
      workspace.type !== 'sandbox'
    )
      throw new Error('Webhook observer workspace binding rejected');
  }

  private parse(text: string): Hint {
    const event = hint.parse(JSON.parse(text));
    if (event.data.workspace_id !== this.settings.provider.workspaceId)
      throw new Error('Webhook workspace binding rejected');
    if (
      this.settings.starter === 'treasury' &&
      !event.type.startsWith('treasury.')
    )
      throw new Error('Webhook product binding rejected');
    if (event.type.startsWith('treasury.')) {
      if (
        !event.resource_id.startsWith('trf_') ||
        event.data.resource_id !== event.resource_id ||
        !publicId.safeParse(event.data.treasury_wallet_id).success
      )
        throw new Error('Treasury webhook resource binding rejected');
    } else if (
      !event.resource_id.startsWith('tkop_') ||
      event.data.operation_id !== event.resource_id
    ) {
      throw new Error('Token webhook operation binding rejected');
    }
    return event;
  }

  /** Verify exact raw bytes before parsing; durable insert completes before HTTP acknowledgment. */
  async receive(
    raw: Buffer,
    signature: string,
    headers: OriginalWebhookRequest['headers'],
  ): Promise<void> {
    if (!Buffer.isBuffer(raw) || raw.length > 64 * 1024)
      throw new Error('Bounded raw webhook bytes required');
    const text = raw.toString('utf8');
    if (
      !verifyWebhookSignature({
        rawBody: text,
        header: signature,
        secret: this.settings.provider.webhook!.secret,
      }).valid
    )
      throw new Error('Webhook signature rejected');
    const event = this.parse(text);
    await this.inbox.receive(raw, signature, event.id, headers);
  }

  /** One bounded worker owns one original hint; overlapping ticks share that work. */
  tick(): Promise<void> {
    if (this.current) return this.current;
    this.current = this.process().finally(() => {
      this.current = undefined;
    });
    return this.current;
  }

  /** Drain the current read before shutting down the application's database pool. */
  async close(): Promise<void> {
    await this.current;
  }

  private async process(): Promise<void> {
    await this.inbox.processOne(async (text) => {
      // Authenticated encrypted inbox bytes remain usable after the HMAC timestamp window.
      const event = this.parse(text);
      const key = `${event.type.startsWith('treasury.') ? 'treasury_transfer' : 'tokenization_operation'}:${event.resource_id}`;
      // Serialize the authoritative read too, so reordered workers cannot overwrite a newer observation.
      await this.observations.reconcile(key, async () => {
        let observation: Observation;
        if (event.type.startsWith('treasury.')) {
          const transfer = await this.client.treasury.getTransfer(
            event.resource_id,
          );
          if (
            transfer.id !== event.resource_id ||
            transfer.treasury_wallet_id !== event.data.treasury_wallet_id ||
            !this.settings.provider.allowedChainRefs.includes(
              transfer.chain.ref,
            )
          )
            throw new Error('Authoritative treasury resource binding rejected');
          observation = {
            resourceId: transfer.id,
            resourceKind: 'treasury_transfer',
            customerTokenId: null,
            status: transfer.state,
            transactionHash: transfer.execute_tx_hash,
            observedAt: new Date().toISOString(),
            expiresAt: Date.now() + 7 * 86400000,
          };
        } else {
          // SDK15 makes this locator optional in the event type but getOperation requires it.
          // Missing locators stay durable/quarantined; no invented lookup or raw HTTP fallback.
          const tokenId = publicId.parse(event.data.customer_token_id);
          if (!tokenId.startsWith('ctk_'))
            throw new Error('TOKEN_EVENT_MISSING_LOCATOR');
          const operation = await this.client.tokenization.getOperation(
            tokenId,
            event.resource_id,
          );
          if (
            operation.id !== event.resource_id ||
            operation.customer_token_id !== tokenId ||
            !this.settings.provider.allowedChainRefs.includes(
              operation.chain.ref,
            )
          )
            throw new Error('Authoritative token operation binding rejected');
          observation = {
            resourceId: operation.id,
            resourceKind: 'tokenization_operation',
            customerTokenId: tokenId,
            status: operation.status,
            transactionHash: operation.tx_hash,
            observedAt: new Date().toISOString(),
            expiresAt: Date.now() + 7 * 86400000,
          };
        }

        return observation;
      });
    });
  }
}

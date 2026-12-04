import { z } from 'zod';
/** Synthetic identities only; this server-owned fixture mapping grants no live authority. */
export const actorProfiles = {
  proposer: {
    label: 'Proposer',
    role: 'proposer',
    scope: 'operations',
  },
  owner1: {
    label: 'Owner One',
    role: 'signer',
    scope: 'operations',
  },
  owner2: {
    label: 'Owner Two',
    role: 'signer',
    scope: 'operations',
  },
  owner3: {
    label: 'Owner Three',
    role: 'signer',
    scope: 'operations',
  },
  admin: {
    label: 'Vault Admin',
    role: 'admin',
    scope: 'operations',
  },
  viewer: {
    label: 'Viewer',
    role: 'viewer',
    scope: 'operations',
  },
  outsider: {
    label: 'Other vault viewer',
    role: 'viewer',
    scope: 'restricted',
  },
} as const;
export const actorSchema = z.enum([
  'proposer',
  'owner1',
  'owner2',
  'owner3',
  'admin',
  'viewer',
  'outsider',
]);
export type Actor = z.infer<typeof actorSchema>;
export const loginSchema = z.object({ actor: actorSchema }).strict();
export const amountSchema = z
  .string()
  .regex(/^(0|[1-9]\d{0,12})(\.\d{1,18})?$/);
export const scenarioSchema = z.enum(['confirmed', 'failed', 'unknown']);
export const sessionSchema = z.discriminatedUnion('signedIn', [
  z.object({ signedIn: z.literal(false) }),
  z.object({
    signedIn: z.literal(true),
    actor: actorSchema,
    displayName: z.string(),
    role: z.string(),
    csrf: z.string(),
    expiresAt: z.string(),
    mode: z.literal('preview'),
  }),
]);
export type Session = z.infer<typeof sessionSchema>;
export const errorSchema = z.object({
  code: z.string(),
  message: z.string(),
  requestId: z.string(),
});
export const okSchema = z.object({ ok: z.literal(true) });
export const intentSchema = z
  .object({ digest: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict();
export const proposalInputSchema = z
  .object({
    amount: amountSchema,
    counterparty: z.literal('acme'),
    scenario: scenarioSchema,
  })
  .strict();
export const proposalSchema = z.object({
  id: z.uuid(),
  vaultId: z.string(),
  amount: z.string(),
  recipient: z.string(),
  asset: z.literal('DEMO_USDC'),
  network: z.literal('Preview network'),
  safe: z.string(),
  nonce: z.number(),
  ownerVersion: z.number(),
  digest: z.string(),
  expiresAt: z.number(),
  simulatedApprovals: z.array(actorSchema),
  threshold: z.literal(2),
  state: z.enum([
    'awaiting_quorum',
    'ready',
    'pending',
    'confirmed',
    'failed',
    'unknown',
    'stale',
  ]),
  scenario: scenarioSchema,
});
export type Proposal = z.infer<typeof proposalSchema>;
export const vaultSchema = z.object({
  id: z.string(),
  name: z.string(),
  safe: z.string(),
  network: z.literal('Preview network'),
  asset: z.literal('DEMO_USDC'),
  balance: z.string(),
  nonce: z.number(),
  owners: z.array(actorSchema),
  threshold: z.literal(2),
  ownerVersion: z.number(),
  readiness: z.literal('synthetic_ready'),
});
export const snapshotSchema = z.object({
  actor: actorSchema,
  pending: z.boolean(),
  vault: vaultSchema,
  proposals: z.array(proposalSchema),
});
export type Snapshot = z.infer<typeof snapshotSchema>;

export * from './workforce.js';

export * from './ledger.js';

import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { workforceProviderIdSchema } from '@starter/contracts';
import { resolveXKOVAOrigins } from './origins.js';

const https = z.url().refine((v) => new URL(v).protocol === 'https:');
const schema = z
  .object({
    /** `auth0`, `cognito`, or `oidc` for any other OpenID Connect provider. */
    provider: workforceProviderIdSchema,
    /** Auth0 only: the schema refuses it for `cognito` and `oidc`. */
    actionConnection: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,128}$/)
      .optional(),
    /** Shared uses the fixed /api/auth/{provider}/callback for both workforce purposes. */
    callbackMode: z.enum(['dedicated', 'shared']).optional(),
    issuer: https,
    clientId: z.string().min(1),
    clientSecret: z.string().min(1),
    jwksUri: https,
    apiKey: z.string().startsWith('xkv_test_'),
    workforceKey: z.string().regex(/^xkova_wf_[A-Za-z0-9_-]{43}$/),
    applicationId: z.uuid(),
    tenantId: z.uuid(),
    workspaceId: z.uuid(),
    providerNamespace: z.string().min(1),
    allowedChainRefs: z
      .array(z.string().regex(/^[1-9][0-9]*$/))
      .min(1)
      .max(8),
    creationChains: z
      .array(
        z
          .object({
            id: z.uuid(),
            ref: z.literal('43113'),
            name: z.string().min(1).max(120),
          })
          .strict(),
      )
      .max(8)
      .optional(),
    actionPolicy: z
      .object({
        requiredAcrValues: z.array(z.string().min(1).max(512)).max(20),
        requiredAmrValues: z.array(z.string().min(1).max(128)).max(20),
        maxAuthAgeSeconds: z.number().int().min(1).max(300),
        qualificationReference: z.string().min(1).max(512),
      })
      .strict()
      .refine(
        (p) => p.requiredAcrValues.length + p.requiredAmrValues.length > 0,
      )
      .optional(),
    /** Server-only signed ingress and a separately scoped read-only observer key. */
    webhook: z
      .object({
        secret: z.string().min(16).max(512),
        observerApiKey: z.string().startsWith('xkv_test_'),
      })
      .strict()
      .optional(),
    issuerAdminSafeAddress: z
      .string()
      .regex(/^0x[0-9a-fA-F]{40}$/)
      .optional(),
    walletOrigins: z
      .array(https.refine((v) => new URL(v).origin === v))
      .max(8)
      .optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.provider === 'auth0' || value.actionConnection === undefined,
  );
export type WorkforceProviderSettings = z.infer<typeof schema>;
export interface WorkforceRuntimeSettings {
  /** Exact XKOVA API origin: the built-in sandbox or one listed in XKOVA_ALLOWED_API_ORIGINS. */
  apiUrl: string;
  /** Exact XKOVA-hosted signing page origin (XKOVA_SIGNING_ORIGIN, default https://sign.xkova.com). */
  signingOrigin: string;
  origin: string;
  starter: string;
  databaseUrl: string;
  encryptionKey: Buffer;
  csrfSecret: Buffer;
  provider: WorkforceProviderSettings;
}
/** Explicit server-only sandbox configuration; no .env, preview fallback, Console session or production key. */
export async function loadWorkforceSettings(
  env: NodeJS.ProcessEnv,
  origin: string,
  starter: string,
): Promise<WorkforceRuntimeSettings> {
  const base = z
    .object({
      APP_MODE: z.literal('sandbox'),
      XKOVA_API_URL: z.string().min(1),
      WORKFORCE_CONFIG_FILE: z.string().min(1),
      DATABASE_URL: z.string().min(1),
      RECORD_ENCRYPTION_KEY: z.string().regex(/^[a-f0-9]{64}$/),
      CSRF_SECRET: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .safeParse(env);
  if (!base.success)
    throw new Error('Incomplete sandbox workforce configuration');
  const origins = resolveXKOVAOrigins(env);
  const parsed = new URL(origin);
  if (parsed.protocol !== 'https:' || parsed.origin !== origin)
    throw new Error('Use the exact HTTPS application origin');
  let provider: WorkforceProviderSettings;
  try {
    provider = schema.parse(
      JSON.parse(await readFile(base.data.WORKFORCE_CONFIG_FILE, 'utf8')),
    );
  } catch {
    throw new Error('Invalid private workforce registration file');
  }
  return {
    origin,
    starter,
    apiUrl: origins.apiUrl,
    signingOrigin: origins.signingOrigin,
    databaseUrl: base.data.DATABASE_URL,
    encryptionKey: Buffer.from(base.data.RECORD_ENCRYPTION_KEY, 'hex'),
    csrfSecret: Buffer.from(base.data.CSRF_SECRET, 'hex'),
    provider,
  };
}

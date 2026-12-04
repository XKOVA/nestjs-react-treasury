import { z } from 'zod';

export const evmAddress = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
export const hexData = z
  .string()
  .regex(/^0x(?:[0-9a-fA-F]{2})*$/)
  .max(131074);
export const operationReference = z.string().uuid();
/**
 * Staff identity provider ID. `auth0` and `cognito` are the tested providers; `oidc` is one ID for any other
 * OpenID Connect provider that meets the same checks (see docs/providers/oidc.md). It is tested only with a
 * simulated provider. The ID sets the shared callback path and the sign-in label, nothing else.
 */
export const workforceProviderIdSchema = z.enum(['auth0', 'cognito', 'oidc']);
export type WorkforceProviderId = z.infer<typeof workforceProviderIdSchema>;
/** JSON-safe exact typed data. Integer fields are decoded only from their declared EIP-712 types. */
export const walletTypedData = z
  .object({
    domain: z
      .object({
        name: z.string().max(128).optional(),
        version: z.string().max(32).optional(),
        chainId: z.number().int().positive().safe().optional(),
        verifyingContract: evmAddress,
      })
      .strict(),
    primaryType: z.enum(['SafeTx', 'StaffMpcEnrollment']),
    types: z.record(
      z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/),
      z
        .array(
          z
            .object({
              name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/),
              type: z.string().max(80),
            })
            .strict(),
        )
        .max(32),
    ),
    message: z.record(z.string(), z.unknown()),
  })
  .strict();
export type WalletTypedData = z.infer<typeof walletTypedData>;
/** Short-lived, purpose-bound browser admission, never a provider identity/session proof. */
export const walletAdmission = z
  .object({
    strategy: z.literal('auth_endpoint'),
    payload: z.string().min(1).max(65536),
    client_id: z.string().min(1).max(512),
    project_id: z.string().uuid(),
    external_user_id: z.string().min(1).max(512),
    expires_at: z.string().datetime(),
    expected_address: evmAddress.optional(),
  })
  .strict();
/** Immutable signing work prepared and owned by the current server-resolved staff session. */
export const signingReview = z
  .object({
    reference: operationReference,
    resourceId: z.string().min(1).max(128),
    resourceType: z.enum(['treasury_transfer', 'tokenization_operation']),
    digest: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
    nonce: z.string().regex(/^(0|[1-9][0-9]*)$/),
    walletAddress: evmAddress,
    typedData: walletTypedData,
    expiresAt: z.string().datetime(),
  })
  .strict();
export type SigningReview = z.infer<typeof signingReview>;

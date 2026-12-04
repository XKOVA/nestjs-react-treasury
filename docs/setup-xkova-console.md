# XKOVA Console Setup

The preview needs **no Console account or keys**. This guide is for the workforce sandbox (`npm run start:sandbox`). Use your own developer-owned sandbox workspace and test identities.

1. Sign in to the [XKOVA Console](https://console.xkova.com) with your own operator identity and select a **sandbox workspace**. Complete the Console's security and recovery setup. Keep Console operator, staff, member and Safe owner identities separate.
   - **Register a staff approval passkey.** Every Console staff member who creates API keys, approves governance holds or enables a gateway needs an XKOVA-held approval passkey. Console refuses protected staff actions, other than the person's own credential setup, until one exists. This Console passkey is separate from the starter's workforce provider login and from Safe owner signing.
2. **Settings → API keys:** create a dedicated, named, expiring sandbox principal (`xkv_test_` prefix). Capture the one-time secret privately and complete any fresh authorization or governance approval Console requires. Grant only `workforce_auth` plus the product permissions you use; no wildcards.
3. Prepare a confidential [Auth0](providers/auth0.md) or [Cognito](providers/cognito.md) application and test identities. Use the default local origin `https://localhost:5445`.
4. **Settings → Staff Applications:** register the exact issuer, audience, JWKS, origin and selected callback URIs, and bind each immutable provider subject to an active staff membership with narrowed roles and vault grants. A runtime key cannot register or admit itself. Registration is immutable: to change it, create a replacement and revoke the old one.
5. Prepare the Safe and owners: each owner is a separately admitted staff identity whose wallet is set up through XKOVA-hosted wallet setup. Fund a Safe with a normal supported on-chain deposit on the selected test chain and verify the indexed balance before a transfer.
6. Optional webhooks: see [workforce webhooks](workforce-webhooks.md).
7. Copy the values into the private workforce file and environment described in [workforce integration](workforce-integration.md), then start the sandbox and follow [optional live testing](optional-live-testing.md).

## Value Map

| Console or provider value        | Starter setting                                                                 | Classification                            |
| -------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------- |
| Sandbox API origin               | `XKOVA_API_URL`                                                                 | Public; exact sandbox origin              |
| Dedicated API key                | `apiKey` in `WORKFORCE_CONFIG_FILE`                                             | Server secret                             |
| Staff application registration   | `workforceKey`, `applicationId`, `tenantId`, `workspaceId`, `providerNamespace` | Server configuration; never browser input |
| Provider issuer, client ID, JWKS | `issuer`, `clientId`, `jwksUri`                                                 | Public identifiers                        |
| Provider client secret           | `clientSecret`                                                                  | Server secret                             |
| Database, encryption, CSRF       | `DATABASE_URL`, `RECORD_ENCRYPTION_KEY`, `CSRF_SECRET`                          | Server secrets                            |

The [workforce field map](workforce-integration.md#registration-file-field-map) is the source of truth for runtime names. Never paste keys or tokens into logs or support requests. See [troubleshooting](troubleshooting.md).

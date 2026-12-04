# XKOVA Console Setup

This guide prepares an XKOVA sandbox workspace for the workforce sandbox (`npm run start:sandbox`). The synthetic preview needs no Console account or keys. Use your own sandbox workspace and test identities.

## Steps

1. Sign in to the [XKOVA Console](https://console.xkova.com) with your own operator account, select a sandbox workspace and complete the Console's security and recovery setup. Keep Console operators, staff and Safe owners as separate identities.
2. Register a staff approval passkey. Every Console staff member who creates API keys, approves governance holds or enables a gateway needs one. The Console refuses those actions until it exists. This passkey is separate from the starter's provider sign-in and from Safe owner signing.
3. In **Settings → API keys**, create a dedicated, named, expiring sandbox key (`xkv_test_`). Store the one-time secret privately and complete any approval the Console asks for. Grant `workforce_auth` and only the product permissions you use, without wildcards.
4. Set up a confidential application with [Auth0](providers/auth0.md), [Amazon Cognito](providers/cognito.md) or [another OIDC provider](providers/oidc.md), plus test identities. The default local origin is `https://localhost:5445`.
5. In **Settings → Staff Applications**, register the provider issuer, client ID (audience), JWKS URL, authorization endpoint, origin and callback URLs. Bind each provider subject to an active staff member with narrowed roles and vault grants. The runtime API key cannot register or admit itself. A registration cannot be edited: to change it, create a replacement and revoke the old one.
6. Prepare the Safe and its owners. Each owner is a separately admitted staff identity whose wallet is set up on the XKOVA-hosted signing page. Fund the Safe with a normal on-chain deposit on the selected test chain and check the indexed balance before drafting a transfer.
7. Optional: set up [webhooks](workforce-webhooks.md).
8. Copy the values into the private configuration file and environment described in [workforce integration](workforce-integration.md), start the sandbox and follow [optional live testing](optional-live-testing.md).

## Value Map

| Console or provider value        | Starter setting                                                                 | Kind                 |
| -------------------------------- | ------------------------------------------------------------------------------- | -------------------- |
| Sandbox API origin               | `XKOVA_API_URL`                                                                 | Public               |
| Dedicated API key                | `apiKey` in `WORKFORCE_CONFIG_FILE`                                             | Secret               |
| Staff application registration   | `workforceKey`, `applicationId`, `tenantId`, `workspaceId`, `providerNamespace` | Server configuration |
| Provider issuer, client ID, JWKS | `issuer`, `clientId`, `jwksUri`                                                 | Public identifiers   |
| Provider client secret           | `clientSecret`                                                                  | Secret               |
| Database, encryption, CSRF       | `DATABASE_URL`, `RECORD_ENCRYPTION_KEY`, `CSRF_SECRET`                          | Secret               |

The [registration file field map](workforce-integration.md#registration-file-field-map) lists every setting. Never paste keys or tokens into logs or support requests. See [troubleshooting](troubleshooting.md).

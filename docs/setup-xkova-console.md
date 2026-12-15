# XKOVA Console Setup

This guide prepares an XKOVA sandbox workspace for the workforce sandbox (`npm run start:sandbox`). The synthetic preview needs no Console account or keys. Use your own sandbox workspace and test identities.

For the local application, use Node.js 26.14.0 and its bundled npm 11.21.3.

## Steps

1. Sign in to the [XKOVA Console](https://console.xkova.com) with your own operator account and select a sandbox workspace. Keep Console operators, staff and Safe owners as separate identities.
2. Under **Settings → Account Security**, register your sign-in passkey, save the recovery codes privately, and acknowledge them. When the Console asks you to approve a protected action, use the same passkey.
3. Open **Team → Roles** and create a custom role with the exact permissions required for this integration. Use the operation-level authorizations in the [customer API reference](https://docs.xkova.com/reference.html) to check the required permission for each SDK call.
4. In **Settings → API Keys**, choose **New API Key** and create a dedicated, named, expiring sandbox key (`xkv_test_`). Select **Staff Applications** (`workforce_auth`) and **Treasury** (`treasury`), and grant only the permissions the staff application uses, without wildcards. XKOVA refuses to register a staff application whose key lacks one of the application's product scopes. Store the one-time secret privately and complete any approval the Console asks for. Select the custom role and required resource scopes, then review the effective permissions in the key preview before creating it. Roles grant permissions and scopes narrow them. Keep keys on the server.
5. Set up a confidential application with [Auth0](providers/auth0.md), [Amazon Cognito](providers/cognito.md) or [another OIDC provider](providers/oidc.md), plus test identities. The default local origin is `https://localhost:5445`.
6. In **Settings → Staff Applications**, choose **Configure Identity Provider**, then **Register Application**. Register the provider issuer, client ID (audience), JWKS URL, authorization endpoint, origin and callback URLs, and select the `treasury` product scope. Bind each provider subject to an active staff member with narrowed roles and vault grants. The runtime API key cannot register or admit itself. To change a registration, create a replacement and revoke the old one.
7. Prepare the Safe and its owners. Each owner is a separately admitted staff identity whose wallet is set up on the XKOVA-hosted signing page. Fund the Safe with a normal on-chain deposit on the selected test chain and check the indexed balance before drafting a transfer.
8. Optional: set up [webhooks](workforce-webhooks.md).
9. Copy the values into the private configuration file and environment described in [workforce integration](workforce-integration.md), start the sandbox, and verify the staff key through sign-in before following [optional live testing](optional-live-testing.md).

### Staff Application and Session Roles

The staff application key uses the `workforce_auth` protocol scope for `getApplicationStatus()`, login, exchange, and sign-out. It must also carry the `treasury` product scope: a staff session receives only the product scopes that both the application and its key carry, and staff signing checks the scope on the key. Assign business roles and exact resource grants to the signed-in staff identities. The key preview should show the grants for the key you are creating. A signed staff session supplies the roles required by named-role gates.

- Use `treasury_viewer` for the role-gated `getTransfer` and `listTransfers` reads. Use `treasury_proposer` for drafting only and `treasury_signer` for the full transfer journey. Use `treasury_admin` for vault administration. The reference lists each permitted role at its operation.
- The Safe queue read accepts `treasury.read` in the `treasury` scope or `token.read` in the `token` scope. A dedicated queue reader can use a custom role with just `treasury.read`.
- Optional treasury transfer and token operation webhook reads are named-role gates. Review those read and observer grants before enabling that feature.

### Verify the Staff Key

Use the registered staff application’s server-side `workforce_auth` key and exact `X-XKOVA-Workforce-Key` selector. At startup the SDK calls `getApplicationStatus()` (`GET /v1/workforce-auth/status`) and verifies the configured sandbox workspace and application. After startup, complete a real staff sign-in and check that the signed-in workspace shows your assigned resources. Use your passkey for protected Console setup.

If your integration also provisions a separate product key without `workforce_auth`, check its scopes with `GET /v1/me/scopes` before using it.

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

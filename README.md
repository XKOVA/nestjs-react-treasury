# XKOVA Team Treasury Starter

This starter shows how institution staff sign in with your own identity provider and govern a multi-owner treasury Safe through XKOVA. Staff draft a transfer, each Safe owner signs it on the XKOVA-hosted signing page, and the app shows the outcome XKOVA reports. It is a standalone NestJS and React (Vite) application in strict TypeScript.

Status: Preview. Not for production use.

## Contents

- [Bring Your Own Sign-On](#bring-your-own-sign-on)
- [Explore Without an Account](#explore-without-an-account)
- [Run With Your Own Accounts](#run-with-your-own-accounts)
- [Tested Versions](#tested-versions)
- [Commands](#commands)
- [Documentation](#documentation)
- [XKOVA Boundary](#xkova-boundary)
- [License and Support](#license-and-support)

## Bring Your Own Sign-On

The starter is an XKOVA integration behind your own identity provider: Auth0, Amazon Cognito or another OIDC provider. Your staff keep the sign-in they already use, and XKOVA provides the staff session, wallets, signing and treasury records.

Treasury has one sign-on path: staff (workforce) sign-on. It has no member sign-on.

1. A staff member chooses **Continue With Auth0**, **Continue With Cognito** or, for any other OIDC provider, **Continue With Single Sign-On**. Your provider signs them in.
2. Your provider returns an authorization code to this starter's server. The server exchanges it, verifies the signed ID token and exchanges that proof for an XKOVA staff session. XKOVA checks that the provider subject is admitted to your staff application and returns its roles and resource grants.
3. Wallet setup and Safe transaction signing happen on the XKOVA-hosted signing page. Before these actions, the server asks your provider for a fresh sign-in that meets the action policy registered in XKOVA.
4. The server reads verified results, such as signatures, execution and balances, through the XKOVA API.

```mermaid
flowchart LR
  Staff[Staff browser] -->|1. Sign in| IdP[Your identity provider]
  IdP -->|2. Authorization code| BFF[Starter server]
  BFF -->|3. Verified ID token| XKOVA[XKOVA API]
  XKOVA -->|Staff session, roles, grants| BFF
  Staff -->|4. Wallet setup and signing| Hosted[XKOVA-hosted signing page]
  BFF -->|5. Read verified results| XKOVA
```

Status: Tested with Auth0 and Amazon Cognito. The `oidc` provider ID is covered by automated tests with a simulated provider only. Okta, Microsoft Entra ID and other real providers are not tested.

### What You Configure in Your Provider

| Setting                   | Value                                                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Application type          | Confidential web application with a client secret (Auth0: Regular Web Application)                               |
| Grant                     | Authorization code with S256 PKCE                                                                                |
| Scopes                    | `openid email profile`                                                                                           |
| ID token signing          | RS256                                                                                                            |
| Token endpoint auth       | Client secret sent in the request body (`client_secret_post`)                                                    |
| Callback URLs, default    | `https://localhost:5445/api/workforce/login/callback` and `https://localhost:5445/api/workforce/action/callback` |
| Callback URL, shared mode | `https://localhost:5445/api/auth/PROVIDER/callback`                                                              |

`PROVIDER` is the configured `provider` value: `auth0`, `cognito`, or `oidc` for any other OIDC provider. Replace `https://localhost:5445` with your own `APP_ORIGIN`. The starter does not redirect to the provider's logout endpoint, so no logout URL is required.

### What You Configure in the XKOVA Console

| Console area                  | What to set                                                                                                                                                                                                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Settings → API keys           | A dedicated sandbox API key (`xkv_test_`) with the **Staff Applications** (`workforce_auth`) and **Treasury** (`treasury`) scopes                                                                                                                                                     |
| Settings → Staff Applications | A staff application with the `treasury` product scope and the exact issuer, client ID (audience), JWKS URL, authorization endpoint, origin and the callback URLs you chose. Its readback gives the workforce key (`xkova_wf_`), application, tenant, workspace and provider namespace |
| Staff admission               | Each provider subject bound to an active staff member, with narrowed roles and grants on the vaults it will use                                                                                                                                                                       |

The [Console setup guide](docs/setup-xkova-console.md) gives the full order. The [workforce integration guide](docs/workforce-integration.md) maps each value to the starter's private configuration file.

Provider guides:

- [Auth0](docs/providers/auth0.md)
- [Amazon Cognito](docs/providers/cognito.md)
- [Other OIDC providers](docs/providers/oidc.md)

## Explore Without an Account

The synthetic preview runs with no accounts, keys or network calls.

Use Node 26.14.0, npm 11.21.3 and an OpenSSL version that supports `-addext`.

```sh
npm ci --ignore-scripts
npm run preview
```

Open [https://localhost:3445](https://localhost:3445). The starter generates a self-signed localhost certificate. Accept the browser warning, or place your own trusted certificate at `.local/tls/cert.pem` and `.local/tls/key.pem`. Your system trust store is not changed. Port 3445 must be free.

1. As Proposer, prepare a transfer from the pre-funded synthetic 2-of-3 vault.
2. Choose **Continue as Owner One** and approve. The guide explains why one approval is not enough.
3. Continue as Owner Two and approve, then return as Proposer to submit.
4. Review the confirmed, failed or unknown outcome. Admin can invalidate outstanding reviews with fixture nonce and owner-set changes.

All addresses, balances, approvals and outcomes in the preview are fixtures. There are no keys, real signatures or XKOVA calls, and state resets on restart. The preview refuses to start if provider or XKOVA settings are present in the environment, and it does not load any `.env` file.

**Start Guided Tour** highlights each task and hands control back to you before every action. **Switch Demo Role** changes the fixture role and keeps saved records. See the [preview walkthrough](docs/experience.md).

## Run With Your Own Accounts

`npm run start:sandbox` runs the workforce application against your own XKOVA sandbox workspace and identity provider. It needs PostgreSQL, a private configuration file and server environment variables.

1. Set up your provider using the guide for [Auth0](docs/providers/auth0.md), [Amazon Cognito](docs/providers/cognito.md) or [another OIDC provider](docs/providers/oidc.md).
2. Register the staff application and admit staff in the [XKOVA Console](docs/setup-xkova-console.md).
3. Create the configuration file and environment, migrate the database and start the sandbox as described in [workforce integration](docs/workforce-integration.md).

Status: The transfer journey (draft, two owner signatures with fresh authorization, execution and settlement) is tested with Auth0 and Amazon Cognito staff against an XKOVA sandbox environment on Avalanche Fuji.

Not tested: Safe creation and the other resource requests, signer and threshold changes, webhooks, other OIDC providers and other chains. See [compatibility](docs/compatibility.md).

## Tested Versions

Node 26.14.0, npm 11.21.3 and `@xkova/sdk@0.1.0-alpha.19` (server only). No workspace depends on `@xkova/browser`. Full versions are in [compatibility](docs/compatibility.md).

## Commands

| Command                             | Purpose                                                             |
| ----------------------------------- | ------------------------------------------------------------------- |
| `npm run preview`                   | Build and run the synthetic preview at `https://localhost:3445`     |
| `npm run start:sandbox`             | Run the built workforce application with your private configuration |
| `npm run dev`                       | Watch contract, API and UI builds; refresh the browser manually     |
| `npm run build`                     | Build all workspaces and browser notices                            |
| `npm run check`                     | Build, type, formatting, source, link and license checks            |
| `npm test`                          | Unit, signed OIDC and local HTTP tests                              |
| `npm run test:db`                   | PostgreSQL tests in a temporary Docker container                    |
| `npx playwright install chromium`   | Install the bundled test browser                                    |
| `npm run test:e2e`                  | Chromium journeys, keyboard, narrow layout and accessibility checks |
| `npm run test:standalone`           | Install, check, build and test a copied folder                      |
| `npm run test:live`                 | Print where to find the optional live checks; exits 2               |
| `npm run format`                    | Format code and docs                                                |
| `npm run licenses` / `npm run sbom` | Check locked licenses / generate a CycloneDX inventory              |

Build before running browser tests. If the preview is already using port 3445, run `E2E_PORT=4445 npm run test:e2e`. Ordinary tests need no accounts or credentials. See [testing](docs/testing.md).

## Documentation

- [Architecture](docs/architecture.md)
- [Configuration](docs/configuration.md)
- [XKOVA Console setup](docs/setup-xkova-console.md)
- [Workforce integration](docs/workforce-integration.md)
- [Resource requests](docs/request-receipts.md)
- [Signer boundaries](docs/signers.md)
- [Webhooks](docs/workforce-webhooks.md)
- [SDK usage](docs/sdk-usage.md)
- [Testing](docs/testing.md)
- [Optional live testing](docs/optional-live-testing.md)
- [Compatibility](docs/compatibility.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Contributing](CONTRIBUTING.md), [agent guide](AGENTS.md), [security](SECURITY.md), [changelog](CHANGELOG.md)

The running app publishes its request schema at `https://localhost:3445/api/openapi.json`. `/health/live` and `/health/ready` report the mode and persistence.

## XKOVA Boundary

The starter is an XKOVA API customer. The server calls XKOVA only through the published SDK. The browser talks only to this starter's server and opens the XKOVA-hosted signing page.

By default the sandbox accepts the XKOVA sandbox API at `https://sandbox-api.xkova.com` and opens signing at `https://sign.xkova.com`. To use another XKOVA installation, set `XKOVA_ALLOWED_API_ORIGINS` and `XKOVA_SIGNING_ORIGIN` as described in [configuration](docs/configuration.md).

## License and Support

License: [Apache-2.0](LICENSE), the same license shipped with `@xkova/sdk@0.1.0-alpha.19`. Dependency attribution is in [NOTICE](NOTICE.md), [dependency licenses](docs/dependency-licenses.md) and [dependency advisories](docs/dependency-advisories.md).

Maintainer: XKOVA Developer Experience (developers@xkova.com).

Security reports: security@xkova.com. See [SECURITY](SECURITY.md).

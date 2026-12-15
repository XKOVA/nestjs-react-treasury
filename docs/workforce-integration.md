# Workforce Integration

The workforce sandbox is the part of this starter that runs against your own XKOVA sandbox workspace and identity provider. It is a NestJS server (the BFF) and a React page that use the public `@xkova/sdk@0.1.0-alpha.19`. Wallet setup and signing happen on the XKOVA-hosted signing page. The synthetic preview does not load any of this code.

Status: Staff sign-in, fresh authorization and the transfer journey are tested with Auth0 and Amazon Cognito against an XKOVA sandbox environment on Avalanche Fuji. Local tests use controlled provider and API responses. See [optional live testing](optional-live-testing.md) to check your own environment.

## Contents

- [Run Modes](#run-modes)
- [Console Setup](#console-setup)
- [Callback URLs](#callback-urls)
- [Configuration File and Environment](#configuration-file-and-environment)
- [Registration File Field Map](#registration-file-field-map)
- [Code and HTTP Boundary](#code-and-http-boundary)
- [Waiting for Staff Wallet Provisioning](#waiting-for-staff-wallet-provisioning)
- [Financial and Signing Rules](#financial-and-signing-rules)
- [Existing Resources and Creation](#existing-resources-and-creation)
- [Tests](#tests)

## Run Modes

`npm run preview` builds and runs the synthetic application with no credentials. `npm run start:sandbox` runs the built workforce application and needs the private configuration below. Neither mode falls back to the other. The sandbox refuses production API URLs and keys, and resources on chains outside `allowedChainRefs`.

## Console Setup

Complete the [Console setup guide](setup-xkova-console.md) first. In **Settings → Staff Applications**, register:

- the provider issuer, client ID (audience), JWKS URL and authorization endpoint, with RS256 ID tokens;
- the application origin and the callback URLs for your `callbackMode`;
- the `treasury` product scope;
- a dedicated sandbox API key with both the `workforce_auth` and `treasury` scopes, without wildcards. XKOVA refuses a registration whose key lacks a product scope the application uses.

Then bind each provider subject to an active staff member with narrowed roles and vault grants. The runtime API key cannot register or admit itself, and the starter never infers access from email or group claims. A registration cannot be edited: to change it, create a replacement and revoke the old one.

## Callback URLs

Choose `callbackMode` in the configuration file before anyone signs in. The examples use `APP_ORIGIN=https://localhost:5445`.

| `callbackMode`        | Sign-in callback                                      | Fresh authorization callback                           |
| --------------------- | ----------------------------------------------------- | ------------------------------------------------------ |
| `dedicated` (default) | `https://localhost:5445/api/workforce/login/callback` | `https://localhost:5445/api/workforce/action/callback` |
| `shared`              | `https://localhost:5445/api/auth/PROVIDER/callback`   | `https://localhost:5445/api/auth/PROVIDER/callback`    |

`PROVIDER` is the configured `provider` value: `auth0`, `cognito`, or `oidc` for any other OIDC provider. Shared mode lets you reuse one callback URL that is already registered with your provider. No other callback URL can be configured.

Register the exact URLs with your provider client and with the XKOVA staff application, then check that the registration readback contains them. A provider client shared with another app does not share that app's sessions, staff bindings or grants.

In shared mode the server records the purpose (sign-in or fresh authorization) of each flow it starts, in an encrypted record and a per-flow cookie. A callback with a missing, conflicting or wrong-provider record is refused before the code is exchanged. Both modes then check the exact callback URL, state, nonce, PKCE, signed ID token, subject, session and action. A fresh authorization never creates a staff sign-in. Let pending flows finish or expire before you change modes.

Provider guides: [Auth0](providers/auth0.md), [Amazon Cognito](providers/cognito.md), [other OIDC providers](providers/oidc.md).

## Configuration File and Environment

1. Copy `config/workforce.example.json` to `.local/workforce.json` (ignored by Git), replace every placeholder with values from the registration readback, and make the file readable only by you.
2. Start your own PostgreSQL and run `DATABASE_URL=... npm run db:migrate`.
3. Run `npm run cert && npm run build` to create a localhost certificate and build the app. No `.env` file is loaded.
4. Set the variables below in your shell or secret manager, then run `npm run start:sandbox`.

| Variable                               | Value                                                                                                                                                        | Kind    |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| `APP_MODE`                             | `sandbox`                                                                                                                                                    | Public  |
| `APP_ORIGIN`, `PORT`                   | Matching HTTPS origin and free port, for example `https://localhost:5445` and `5445`                                                                         | Public  |
| `XKOVA_API_URL`                        | XKOVA API origin, normally `https://sandbox-api.xkova.com`                                                                                                   | Public  |
| `XKOVA_ALLOWED_API_ORIGINS` (optional) | For another XKOVA installation: comma-separated `https://` origins, with no path, trailing slash, wildcard or IP address, that `XKOVA_API_URL` may also name | Public  |
| `XKOVA_SIGNING_ORIGIN` (optional)      | For another XKOVA installation: the `https://` origin of the hosted signing page; default `https://sign.xkova.com`                                           | Public  |
| `WORKFORCE_CONFIG_FILE`                | Path to the private configuration file, for example `.local/workforce.json`                                                                                  | Private |
| `DATABASE_URL`                         | Connection string for your migrated PostgreSQL database                                                                                                      | Secret  |
| `RECORD_ENCRYPTION_KEY`, `CSRF_SECRET` | Two independent random 32-byte keys, each as 64 lowercase hex characters                                                                                     | Secret  |
| `TLS_KEY_FILE`, `TLS_CERT_FILE`        | Local TLS files, for example `.local/tls/key.pem` and `.local/tls/cert.pem`                                                                                  | Private |

The app listens on `127.0.0.1` and exits if the port is taken. Use a different port from the preview. At startup it validates the configuration, database and provider discovery. `/health/ready` reports that the configuration was validated; it does not test a live journey.

Startup rejects `http://` origins, paths, trailing slashes, wildcards, IP addresses, empty list items and the production API origin. `GET /api/workforce/runtime` returns the validated `apiOrigin` and `signingOrigin`, and the browser opens hosted signing only at that origin.

## Registration File Field Map

| JSON field                                                      | Source and handling                                                                                                                  |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `provider`                                                      | `auth0`, `cognito`, or `oidc` for any other OIDC provider; one registration per configuration file                                   |
| `callbackMode` (optional)                                       | `dedicated` (default) or `shared`; selects the callback URLs above                                                                   |
| `issuer`, `clientId`, `jwksUri`                                 | Exact provider values, including the issuer's trailing slash where the provider uses one                                             |
| `clientSecret`                                                  | Provider client secret; server only                                                                                                  |
| `apiKey`                                                        | Dedicated sandbox API key beginning `xkv_test_`; secret                                                                              |
| `workforceKey`                                                  | Staff application key beginning `xkova_wf_`; identifies the registration, grants no authority by itself                              |
| `applicationId`, `tenantId`, `workspaceId`, `providerNamespace` | Exact registration readback; never taken from the browser                                                                            |
| `allowedChainRefs`                                              | Decimal EVM test chain IDs, such as `43113`; XKOVA must also report the chain as a testnet                                           |
| `actionPolicy` (optional)                                       | `requiredAcrValues`, `requiredAmrValues`, `maxAuthAgeSeconds` (1 to 300) and `qualificationReference`; at least one ACR or AMR value |
| `actionConnection` (optional, Auth0 only)                       | Auth0 connection name sent with fresh authorization requests                                                                         |
| `creationChains` (optional)                                     | Exact Fuji chain UUID, reference `43113` and name; an empty array disables creation                                                  |
| `webhook` (optional)                                            | Webhook signing secret and a separate read-only observer key; see [webhooks](workforce-webhooks.md)                                  |

The example file leaves out `actionPolicy`, so fresh authorization is refused until you add a policy that matches the XKOVA registration. The staff application must also have no required login ACR values: the starter refuses to start a sign-in when XKOVA returns one. Do not weaken a policy in XKOVA to make the example run.

Resource descriptors must match the configured chain reference exactly. See [resource requests](request-receipts.md) for creation.

## Code and HTTP Boundary

| File                                                  | Responsibility                                                                                                                         |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/src/sandbox/main.ts`, `config.ts`, `app.ts` | HTTPS startup, configuration validation, `/api/workforce` routes, Origin checks, rate limits, safe errors, CSP and shutdown            |
| `apps/api/src/auth/oidc.ts`, `workforce.ts`           | Provider discovery and keys, callback, state, PKCE, nonce and age checks, subject and registration binding, session, resources, logout |
| `apps/api/src/sandbox/service.ts`                     | Encrypted saved work, one-use callbacks, fresh authorization grants, wallet enrollment, signing reviews and resource fences            |
| `apps/api/src/sandbox/product.ts`                     | Grant-scoped reads and product operations, with Safe typed-data hash, nonce, chain and wallet checks                                   |
| `apps/api/src/persistence/`                           | Encrypted record stores, PostgreSQL advisory locks and checkpoints                                                                     |
| `packages/contracts/src/workforce.ts`                 | Shared schemas for reviews and admission                                                                                               |
| `apps/web/src/sandbox/`                               | Workforce UI: forms, saved work, hosted signing window, notifications, result dialogs and tour                                         |

The routes cover runtime, session, sign-in, callbacks, sign-in retry, logout, workspace reads, saved work (prepare, read, perform, authorize), wallet enrollment and registration, signing reviews, hosted status and signatures. Cookies carry only opaque references. Writes need the exact Origin and a session-bound CSRF token. Callback cookies tie each callback to the browser that started it.

A provider code is never redeemed twice. If the XKOVA response to a sign-in is lost, **Retry Saved Sign-In** resumes the same staged callback, including after a restart. If a transfer review expires, open the saved request and choose **Continue Saved Request** for a fresh authorization; the work reference and idempotency key stay the same.

## Waiting for Staff Wallet Provisioning

The first authorized provisioning request can reserve the staff wallet while XKOVA's wallet provider is still preparing it. The server then returns HTTP 503 `STAFF_MPC_PROVISIONING_PENDING` with `Retry-After: 1`. The saved request keeps the wallet ID with a `pending_provider` result. The reservation is done; enrollment is still pending.

While waiting, read the saved request and wallet state. Do not repeat the provisioning request. When the wallet is `pending_provisioning` with provider resolution `resolved`, choose **Finish Wallet Setup**, which starts a new request with fresh authorization. The public address can stay empty until proof-of-possession registration. Missing, foreign, multiple or unverified wallet readbacks stop the flow, and any other 503 is treated as unknown.

## Financial and Signing Rules

- Wallet setup and transaction signing happen in the XKOVA signing window, opened from a user click. Return to the app and choose **Check Hosted Status**. Closing the window does not cancel the action or allow a retry.
- `stf_`, `vlt_` and `ctk_` IDs are opaque. The enrollment `staffId` in the signed typed data is a separate UUID returned by XKOVA and signed unchanged.
- Amounts are integer strings in the asset's smallest unit, converted exactly from its verified precision. Signing chain IDs come from `chain.ref`.
- Each product request has a saved reference and idempotency key. An ambiguous response stays unknown across restarts and blocks further requests on that vault until XKOVA reports its state. Governance holds also keep the vault blocked. Nothing is retried automatically.
- The one explicit recovery is **Recover Saved Draft** for an unresolved transfer draft. It resends the same body with the same `Idempotency-Key`, and XKOVA returns the existing draft. A 409 `idempotency_conflict` stops the work as `conflict`. Execution, signing and wallet requests have no recovery replay.
- Only verified signatures from separate owners over the unchanged Safe transaction count toward quorum. A signature, grant, threshold or relay acknowledgment is not settlement. After quorum, a staff member executes the transfer explicitly, and confirmation comes only from XKOVA reads.

## Existing Resources and Creation

Existing vaults need explicit grants from the Console administrator. Creating new resources uses the separate request flow in [resource requests](request-receipts.md). A creator does not get access to what they create: a Console administrator must assign it, and the staff member must sign in again.

## Tests

`npm test` covers canonical IDs, signed OIDC tokens and SDK helpers. `npm run test:db` runs the workforce server against controlled provider and XKOVA responses with real PostgreSQL, including hosted signing, authority, quorum outcomes and restart recovery.

To run the callback tests:

```sh
npm test -- tests/unit/workforce-config.test.ts
npm run test:db -- tests/integration/workforce-runtime.test.ts -t 'shared callback|dedicated callback'
```

Filtered-out cases are skipped, not passed. These tests never contact a real provider.

`npm run test:e2e` includes workforce UI tests with every network request intercepted. Their screenshots are labeled synthetic and contain no real sign-in or signing data.

The Vite build writes `BROWSER_DEPENDENCY_INVENTORY.json` and `THIRD_PARTY_NOTICES.txt`. See [dependency licenses](dependency-licenses.md) and [NOTICE](../NOTICE.md).

# Workforce Sandbox Integration

This starter includes a mounted NestJS workforce BFF and React/Vite sandbox entry on public `@xkova/sdk@0.1.0-alpha.19`, with XKOVA-hosted wallet setup and signing. The preview stays synthetic and does not import this code. Local tests use controlled provider and API doubles; verify real Console registration, staff authority, signing and outcomes in your own sandbox with [optional live testing](optional-live-testing.md).

## Run Modes and Setup

`npm run preview` builds and runs the credential-free synthetic application. `npm run start:sandbox` runs the built workforce application only with explicit private configuration. Neither mode falls back to the other. Sandbox rejects production API URLs/keys and resources outside configured test chains.

Before starting the sandbox, complete normal Console administrator setup ([guide](setup-xkova-console.md)). In **Settings → Staff Applications**, register exact issuer/audience/JWKS/RS256, authorization endpoint, origin, the selected callback URI(s), and a dedicated principal; explicitly bind each immutable provider subject to an active canonical staff/person membership with narrowed roles and vault/token IDs. A runtime key cannot register or admit itself, infer authority from email/groups, or reuse a Console/member session. Registration is immutable: create a replacement key/application, then revoke the old one. Use `workforce_auth` plus required product permissions without wildcards.

Select the server-only `callbackMode` before starting new flows:

| Mode                                 | Login URI                                             | Fresh-Action URI                                       |
| ------------------------------------ | ----------------------------------------------------- | ------------------------------------------------------ |
| `dedicated` (also used when omitted) | `https://localhost:5445/api/workforce/login/callback` | `https://localhost:5445/api/workforce/action/callback` |
| `shared`                             | `https://localhost:5443/api/auth/auth0/callback`      | The same exact URI                                     |

These examples use different unused ports deliberately. Shared mode uses the fixed `/api/auth/{provider}/callback` path on your configured origin, with the configured provider name. It can reuse an already registered provider callback in a separate treasury process. Set matching `APP_ORIGIN=https://localhost:5443` and `PORT=5443` when using that example. Each port must be free; never stop another application or reuse its sessions. No arbitrary callback URL override is accepted.

Register the selected exact URI(s) at both the confidential provider client and the **separate workforce application** before login. Reusing a path or approved confidential provider client does not reuse a member application, session, tenant, staff/person binding or resource grant. Keep the dedicated workforce key, exact audience/issuer/namespace, narrowed roles and independently admitted owner wallets. Verify the registration readback contains the exact URI. An absent registration must fail normally, not be replaced with a fabricated response.

In shared mode, the BFF saves a bounded encrypted login-purpose record when initiating login; fresh actions keep their existing encrypted action records. Callback routing requires exactly one purpose record and its own Secure/HttpOnly/Lax per-state cookie. Missing, conflicting, cross-provider or wrong-path bindings fail before provider exchange. Normal workforce login and action completion still enforce the exact saved URI, state, nonce, PKCE, signed proof, subject, session and resource/action guards. An action never creates a staff login. Choose the mode before initiating flows, finish or expire existing flows under their original configuration, and preserve all financial/unknown fences. Do not rewrite, migrate or replay pending callbacks to change modes.

Use those values only when that is your exact configured origin. Configure the confidential Auth0/Cognito application for authorization code + PKCE with `openid` and the matching logout/origin settings. Keep provider secrets on the BFF. Signed standard ACR/AMR and authentication age must satisfy the registered policy; adding requested scopes does not manufacture assurance. The action policy must be qualified against the actual provider configuration before enabling it.

Copy `config/workforce.example.json` to ignored `.local/workforce.json`, replace every placeholder using verified registration readback, and restrict its permissions to the owner. Start your own PostgreSQL instance and migrate it with `DATABASE_URL=... npm run db:migrate`. Build and create/use your own localhost certificate with `npm run cert && npm run build`. No `.env` is automatically loaded.

Supply these server environment variables through your local secret manager or shell environment, then run `npm run start:sandbox`:

| Variable                               | Value / classification                                                                                                                                                                                                                              |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_MODE`                             | Exactly `sandbox`; public mode selector                                                                                                                                                                                                             |
| `APP_ORIGIN`, `PORT`                   | Matching exact HTTPS origin and unused loopback port; example `https://localhost:5445` / `5445`                                                                                                                                                     |
| `XKOVA_API_URL`                        | Exact API origin, normally `https://sandbox-api.xkova.com`; public server URL                                                                                                                                                                       |
| `XKOVA_ALLOWED_API_ORIGINS` (optional) | Only for another XKOVA installation your XKOVA contact gives you: comma-separated exact `https://` origins (no path, trailing slash, wildcard or IP) that `XKOVA_API_URL` may name in addition to the built-in sandbox origin; validated at startup |
| `XKOVA_SIGNING_ORIGIN` (optional)      | Only for another XKOVA installation your XKOVA contact gives you: exact `https://` origin of the hosted signing page; default `https://sign.xkova.com`                                                                                              |
| `WORKFORCE_CONFIG_FILE`                | `.local/workforce.json`; private file, never browser configuration                                                                                                                                                                                  |
| `DATABASE_URL`                         | Dedicated migrated PostgreSQL connection; secret                                                                                                                                                                                                    |
| `RECORD_ENCRYPTION_KEY`, `CSRF_SECRET` | Two independent random 32-byte keys encoded as 64 lowercase hex characters; secrets                                                                                                                                                                 |
| `TLS_KEY_FILE`, `TLS_CERT_FILE`        | Owner-only local TLS files, e.g. `.local/tls/key.pem` and `.local/tls/cert.pem`                                                                                                                                                                     |

The app binds `127.0.0.1` and fails if its listener is unavailable. Use a separate port from your preview; never stop another application. Startup validates configuration, database and pinned provider discovery. `/health/ready` says **configuration-validated**, not live qualified.

By default the server accepts only the XKOVA sandbox API origin and opens hosted signing at `https://sign.xkova.com`. To use another XKOVA installation your XKOVA contact gives you, set `XKOVA_ALLOWED_API_ORIGINS` and `XKOVA_SIGNING_ORIGIN` explicitly; startup rejects `http://` origins, paths, trailing slashes, wildcards, IP addresses, empty list items and the production API origin. `GET /api/workforce/runtime` returns the validated `apiOrigin` and `signingOrigin`, and the browser opens hosted signing only at that signing origin.

## Registration File Field Map

| JSON field                                                      | Source and boundary                                                                                                                                                           |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider`                                                      | `auth0` or `cognito`; each configuration selects one exact registration                                                                                                       |
| `callbackMode` (optional)                                       | Nonsecret server routing choice: `dedicated` (omitted default) or `shared`; exact fixed paths above, no browser override                                                      |
| `issuer`, `clientId`, `jwksUri`                                 | Exact provider/Console pins, including issuer trailing slash where applicable                                                                                                 |
| `clientSecret`                                                  | Confidential application secret; server only                                                                                                                                  |
| `apiKey`                                                        | Dedicated workspace sandbox principal beginning `xkv_test_`; secret                                                                                                           |
| `workforceKey`                                                  | Registered `xkova_wf_` selector; server configured, not human authority                                                                                                       |
| `applicationId`, `tenantId`, `workspaceId`, `providerNamespace` | Exact registration readback; never browser-selected or inferred from email                                                                                                    |
| `allowedChainRefs`                                              | Exact allowed decimal EVM test-chain references, such as `43113`; returned `is_testnet` must also be true                                                                     |
| `issuerAdminSafeAddress`                                        | Issuer only: verified same-chain preprovisioned admin Safe; must match returned signing domain                                                                                |
| `actionPolicy` (optional)                                       | Exact qualified `requiredAcrValues`, `requiredAmrValues`, `maxAuthAgeSeconds` (1–300), and real `qualificationReference`. At least one native ACR/AMR requirement is required |

Configure optional `creationChains` only from verified setup: exact Fuji UUID, decimal `43113` reference and name. The example uses an empty array, so creation stays disabled. Public resource descriptors must match the configured reference exactly; no prefix normalization occurs. See [resource requests](request-receipts.md) for the nine-operation journal, normal assignment/new login and lifecycle.

The example intentionally omits `actionPolicy`; fresh actions fail closed until configured. Login supports empty login ACR requirements only; a nonempty returned login ACR requirement is rejected rather than silently omitted. Do not weaken an upstream policy to run this example.

## Code and HTTP Boundary

- `apps/api/src/sandbox/{main,config,app}.ts`: explicit HTTPS startup, validation, mounted `/api/workforce` routes, exact Origin, bounded JSON/rate limits, safe errors, no-store, CSP and graceful owned-pool shutdown.
- `apps/api/src/auth/{oidc,workforce}.ts`: pinned discovery/JWKS and RS256, full RFC 9207 callback/state/PKCE/nonce/age validation, exact subject/application/tenant/workspace binding, actual remote session/roles/resource resolution and logout.
- `apps/api/src/sandbox/service.ts`: encrypted immutable work records, one-use callbacks, exact-action grants, wallet enrollment/reviews and durable unresolved-resource fences.
- `apps/api/src/sandbox/product.ts`: narrow grant-scoped reads and explicit product operations; returned Safe typed-data hash, nonce, chain and wallet checks. No arbitrary SDK proxy or machine-only fallback.
- `apps/api/src/persistence/`: separate encrypted helper namespaces and PostgreSQL advisory locks/checkpoints. `packages/contracts/src/workforce.ts` defines JSON-safe reviews/admission validation.
- `apps/web/src/sandbox/{App,ProductWorkspace,Sidebar,EnrollmentReview,tour}.tsx` (tour is `.ts`): controlled forms, saved request continuation below the workspace, useful explanations, visible toasts and read-only result dialogs. Tours only explain and focus real controls.
- `apps/web/src/sandbox/App.tsx`: opens the one-use XKOVA signing window from a user gesture and reads hosted status using the saved work reference. Registration or signature submission requires its own exact fresh authorization.

Routes provide runtime/session/login/callback/retry/logout, bounded workspace reads, prepare/read/perform/authorize saved work, action callback, enrollment/registration, exact signing reviews, hosted launch and status, and signature preparation. Cookies carry only opaque references. Writes require exact Origin and session-bound CSRF; callback Lax cookies bind the genuine initiating flow, including returns where the Strict application cookie is absent. The action locator and returned nonce are retained as named fields. The public server helper explicitly requires their equality; a mismatched challenge is rejected before any provider redirect. Unknown codes/proofs are never redeemed a second time. Login recovery resumes the same staged callback after an API response loss, including after restart. For an expired transfer review, open the existing saved request and select **Continue Saved Request** to obtain fresh authorization. Its work reference and idempotency key stay the same.

## Waiting For Staff Wallet Provisioning

The first fresh, explicitly authorized provisioning request can reserve the canonical wallet while the provider is still preparing it. The BFF recognizes only the exact documented native pending response after an empty pre-dispatch own-wallet list and a matching singleton pending row from the same staff-bound list. The saved request retains that wallet ID and a `pending_provider` result; its original grant and authorization review are discarded. The safe response is HTTP 503 `STAFF_MPC_PROVISIONING_PENDING` with `Retry-After: 1`. This is a completed reservation step, with enrollment still pending.

Read the saved request and current wallet state while waiting. Do not repeat the provisioning POST, reuse its grant or create another reservation. When the same wallet is `pending_provisioning` with provider resolution `resolved`, use **Finish Wallet Setup** for a new exact request and fresh authorization. The public address can remain null until the separate proof-of-possession registration. The BFF pins the current wallet ID and nullable address for Finish and rechecks them before opening hosted wallet setup. Missing, foreign, multiple, review-required or unverified readbacks fail closed; a generic 503 is still unknown.

## Financial and Signing Invariants

Wallet setup and transaction signing take place in the XKOVA signing window. From a user gesture, open the one-use launch URL returned by the BFF. The BFF retains the hosted action ID and reads status from XKOVA. Return to the app and choose **Check Hosted Status**. A signed result can continue through the exact fresh authorization and submission. Closing the window does not authorize a retry or prove cancellation.

Canonical `stf_`, `vlt_` and `ctk_` IDs are opaque 22-base62 IDs. Enrollment `typed_data.message.staffId` is a **different canonical UUID** returned by the API and signed unchanged; public session/wallet staff IDs compare directly. No conversion or email linking is performed. Amounts sent to treasury draft/ERC20 mint are integer decimal strings in smallest units, converted exactly from verified precision. Numeric signing chain IDs come from `chain.ref`, not the deprecated internal UUID `chain_id`.

Each product mutation has a durable immutable reference/idempotency key. An ambiguous response keeps it unknown across restart and fences the affected vault/token against replacement mutations, including another provider registration in the same starter workspace. The owner may restore their original opaque work reference; other humans do not receive it. Governance-held acknowledgments also retain the resource fence: approval is pending, no final product resource is inferred, and no replacement mutation is allowed. Unknown/held outcomes require supported authoritative reconciliation; nothing is retried automatically. The one exception is explicit: an unresolved transfer draft offers **Recover Saved Draft**, which replays the identical body with the same `Idempotency-Key` (XKOVA returns the existing draft) and verifies the returned draft. A 409 `idempotency_conflict` stops the work as `conflict`. Execution, signing, wallet and token work have no recovery replay. A lost action-grant response is also unknown and cannot be redeemed/replayed. Read-only polling is bounded and does not mutate.

Only independently verified owner signatures over the unchanged Safe intent may contribute to quorum. A signed request, action grant, wallet admission, threshold or relay acknowledgment is not settlement. Confirmation and policy/supply changes must come from authoritative reads. The existing-vault flow drafts a transfer, collects independent signatures and requires an explicit execute action after quorum.

## Existing Resources and Creation

Existing-resource flows require exact administrator-assigned grants. New-resource creation uses the separately delegated request journal described in [resource requests](request-receipts.md). Acceptance never grants the creator access: normal Console assignment and a new login are required. No tenant-key-only creation fallback, self-admission or broader visibility is added.

## Tests

`npm test` covers canonical IDs, signed OIDC and SDK helpers. `npm run test:db` uses isolated PostgreSQL and the mounted HTTP/SDK composition against controlled provider and API responses, including hosted action references, authority, quorum outcomes and restart recovery. Real provider signing and chain confirmation need [live checks](optional-live-testing.md).

Run focused callback controls with `npm test -- tests/unit/workforce-config.test.ts`, then `npm run test:db -- tests/integration/workforce-runtime.test.ts -t 'shared callback|dedicated callback'`. The existing runner owns its temporary PostgreSQL container and forwards the filter without a shell. Record filtered cases as skipped, not passed. The shared fixture permits only its one exact callback and supplies standard signed assurance claims; it never contacts a real provider or proves actual registration, staff authority, wallet signatures or chain/indexer results.

`npm run test:e2e` includes preview and all-intercepted workforce UI tests. Workforce screenshots are visibly labeled synthetic and contain no real login/signing data. They verify input preservation, hover/focus/contrast, desktop/mobile toasts and modals, explanatory tours without mutation, exact amount conversion, no retry of saved unknown work and authoritative outcome feedback.

The Vite build emits `BROWSER_DEPENDENCY_INVENTORY.json` and `THIRD_PARTY_NOTICES.txt`. See [dependency licenses](dependency-licenses.md) and [NOTICE](../NOTICE.md).

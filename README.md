# XKOVA team treasury starter

A developer example showing how institution staff sign in with their own identity provider and govern a multi-owner treasury Safe through XKOVA: frozen transfer proposals, independent owner signatures on the XKOVA-hosted signing page, and authoritative outcomes.

Standalone NestJS + React/Vite, strict TypeScript, JSDoc, shared runtime schemas and public credential-free tests.

**Status: preview.** The synthetic preview runs with no accounts or keys. The workforce sandbox (`npm run start:sandbox`) uses the public XKOVA SDK with your own Console registration, Auth0 or Cognito application and sandbox workspace; see [workforce integration](docs/workforce-integration.md) and [request receipts](docs/request-receipts.md). Deterministic tests use controlled doubles; check real environments with [optional live testing](docs/optional-live-testing.md). Production use is not supported.

## Tested Versions

Node 22.23.4, npm 10.9.9, exact public `@xkova/sdk@0.1.0-alpha.19` (server only; no `@xkova/browser` dependency). See [compatibility](docs/compatibility.md).

## Run locally

Use Node **22.23.4**, npm **10.9.9** and OpenSSL with `-addext`. Docker is needed only for database tests.

```sh
npm ci --ignore-scripts
npm run preview
```

Open [https://localhost:3445](https://localhost:3445). The generated localhost certificate is self-signed; accept its local warning or use your own trusted certificate at `.local/tls/cert.pem` and `.local/tls/key.pem`. No trust store is changed. This app has its own cookie name and port; it can coexist with the other starters. Port 3445 must be free; never stop someone else's application.

1. Proposer prepares a transfer from the pre-funded synthetic 2-of-3 vault.
2. Follow **Continue as Owner One** and approve. The guide explains why one approval is insufficient.
3. Continue as Owner Two and approve independently; return as Proposer to submit.
4. Observe confirmed, failed or unknown outcomes. Admin can invalidate outstanding reviews with fixture nonce/owner-set changes.

Frozen proposal → one simulated owner stays pending → second distinct owner → pending submission → fixture outcome. All addresses, balances, approvals, state transitions and receipts are fixtures. No keys, real signatures or upstream calls exist in preview. State is in memory and resets on restart. Preview refuses inherited provider/XKOVA configuration; use a clean environment. No `.env` (including a parent's) is automatically loaded.

**Start Guided Tour** spotlights each task, then returns control to you before an action; it continues through the saved outcome and role handoffs. You can pause, resume or end it. The guided walkthrough explains the next role and action, validates amount precision, and distinguishes pending, unresolved and confirmed outcomes. **Switch Demo Role** preserves saved records; advanced roles/scenarios and technical IDs are available on demand. Actions and outcomes show viewport toasts; errors offer modal details without requiring a scroll to the top. See the [interactive walkthrough and UI maintenance guide](docs/experience.md).

## Commands

| Command                             | Purpose                                                                     |
| ----------------------------------- | --------------------------------------------------------------------------- |
| `npm run dev`                       | Watch contract/API/UI builds; refresh browser manually                      |
| `npm run build`                     | Build all local workspaces and browser notices                              |
| `npm run check`                     | Build, source/test types, formatting, source/bundle/link and license checks |
| `npm test`                          | Domain, signed OIDC-double and actual local HTTP tests                      |
| `npm run test:db`                   | Real isolated PostgreSQL tests, never a shared DB                           |
| `npx playwright install chromium`   | Install bundled test browser                                                |
| `npm run test:e2e`                  | Own HTTPS server, Chromium journeys, keyboard/narrow layout and axe         |
| `npm run test:standalone`           | Independent copied-folder install/check/build/test                          |
| `npm run test:live`                 | Print the optional live-testing pointer; exits 2                            |
| `npm run format`                    | Format code/docs                                                            |
| `npm run licenses` / `npm run sbom` | Check locked licenses / generate ignored CycloneDX inventory                |

Build before browser tests. Browser tests also own a fresh tour server on `E2E_TOUR_PORT` (default `E2E_PORT + 100`); both ports must be free. If the preview is already running, use `E2E_PORT=4445 npm run test:e2e` for a separate test server; occupied ports are never stopped or reused. Ordinary tests require no accounts, AWS credentials or service secrets. This folder owns its manifests, lockfile, CI, migrations, source, tests and documentation.

## Code and setup

- [Architecture and code paths](docs/architecture.md), [configuration](docs/configuration.md), [testing/evidence](docs/testing.md)
- [Console setup](docs/setup-xkova-console.md), [workforce integration](docs/workforce-integration.md), [resource requests](docs/request-receipts.md)
- [Auth0 recipe](docs/providers/auth0.md), [Cognito recipe](docs/providers/cognito.md), [signer boundaries](docs/signers.md)
- [Troubleshooting](docs/troubleshooting.md), [AGENTS](AGENTS.md), [contributing](CONTRIBUTING.md), [security](SECURITY.md)
- [Compatibility](docs/compatibility.md), [SDK usage](docs/sdk-usage.md), [optional live testing](docs/optional-live-testing.md), [changelog](CHANGELOG.md)

Requests are documented at [local OpenAPI](https://localhost:3445/api/openapi.json); strict shared schemas define browser projections. `/health/live` and `/health/ready` identify preview and ephemeral persistence.

License: [Apache-2.0](LICENSE), matching the license file shipped in public `@xkova/sdk@0.1.0-alpha.19`. [Dependency attribution](NOTICE.md). Maintainer: XKOVA Developer Experience (developers@xkova.com). Report vulnerabilities to security@xkova.com.

## XKOVA Boundary

The starter is an XKOVA API customer only. The server calls XKOVA through the published SDK; the browser talks only to this starter's backend and opens the XKOVA-hosted signing page. The sandbox accepts the XKOVA sandbox API origin `https://sandbox-api.xkova.com` and signing origin `https://sign.xkova.com` by default. To use another XKOVA installation your XKOVA contact gives you, set `XKOVA_ALLOWED_API_ORIGINS` and `XKOVA_SIGNING_ORIGIN` ([configuration](docs/configuration.md)).

See [dependency advisories](docs/dependency-advisories.md) and [dependency licenses](docs/dependency-licenses.md). Feedback uses exact-pinned Sonner; see [UI maintenance](docs/experience.md#notifications-and-information-dialogs).

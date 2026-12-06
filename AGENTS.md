# Contributor Guide for Agents and Humans

Read [README](README.md), [architecture](docs/architecture.md), [workforce integration](docs/workforce-integration.md) and [SDK usage](docs/sdk-usage.md) before changing code. Provider setup is in [Auth0](docs/providers/auth0.md), [Amazon Cognito](docs/providers/cognito.md) and [other OIDC providers](docs/providers/oidc.md). Treasury has staff (workforce) sign-on only; there is no member sign-on. See [CONTRIBUTING](CONTRIBUTING.md) for the change workflow.

## Commands

Node 26.14.0 and npm 11.21.3.

| Command                             | Purpose                                                               |
| ----------------------------------- | --------------------------------------------------------------------- |
| `npm ci --ignore-scripts`           | Install exact locked dependencies                                     |
| `npm run preview`                   | Synthetic preview at `https://localhost:3445`                         |
| `npm run check`                     | Build, source/test types, formatting, hygiene/link and license checks |
| `npm test`                          | Unit and local HTTP tests                                             |
| `npm run test:db`                   | Real PostgreSQL in an owned temporary Docker container                |
| `npm run build && npm run test:e2e` | Bundled Chromium journeys (`E2E_PORT=4445` if the preview is running) |
| `npm run test:standalone`           | Copied-folder install/check/build/test                                |
| `npm run start:sandbox`             | Built workforce sandbox; needs explicit private configuration         |
| `npm run format`                    | Fix formatting                                                        |

## File Map

- `packages/contracts/src/`: strict shared Zod schemas (`index.ts` preview, `workforce.ts`, `ledger.ts`).
- `apps/api/src/vaults/`, `preview/`: synthetic preview domain and thin routes. Preview creates no upstream client.
- `apps/api/src/auth/`: preview cookies, OIDC adapter and workforce BFF composition.
- `apps/api/src/sandbox/`: workforce sandbox: configuration and origins, HTTP routes, encrypted work, product calls, request journal, webhooks.
- `apps/api/src/persistence/`, `webhooks/`: encrypted PostgreSQL stores, locks and inbox.
- `apps/web/src/app/`, `components/`: preview UI, notifications and tour. `apps/web/src/sandbox/`: workforce UI.
- `tests/unit`, `tests/integration`, `tests/e2e`, `tests/support`: Vitest, PostgreSQL and Playwright suites with synthetic fixtures.
- `migrations/`, `scripts/`: versioned schema and local tooling.

## Invariants

- This starter is an XKOVA API customer only. Use published `@xkova/sdk` methods; do not invent SDK methods, call private Console routes, or add wallet, signing, custody, RPC, indexer or relayer vendor SDKs.
- No local signing and no private keys. Wallet setup and signing happen on the XKOVA-hosted signing page, opened from a user gesture at the server-validated `signingOrigin`. Retain the saved work reference and read the result from XKOVA.
- Credentials stay server-side: API keys, provider secrets, session material and encryption keys never reach `VITE_*`, the browser, errors, logs or JSON responses. Cookies carry only opaque references.
- Derive identity, roles and resource scope on the server from the verified session. A browser ID, email, role claim or preview approval is never authority. Never link identities by email.
- Never auto-retry a mutation. An ambiguous response stays `unknown` and fences the resource until authoritative reconciliation.
- Transfer drafts persist one `Idempotency-Key` per saved work before the call. Only an unresolved draft may be recovered, explicitly, with the same key and identical body. `idempotency_conflict` stops the work; `SAFE_NONCE_BLOCKED` is never retried.
- Amounts are integer base units and decimal strings; no floating point.
- Show confirmation only from authoritative state. A signed request, grant, quorum or submission is not settlement.
- `XKOVA_API_URL` must be the sandbox origin or listed in `XKOVA_ALLOWED_API_ORIGINS`; the production API origin is refused. Never derive origins from browser input.
- Keep every dependency inside this folder. Commit no `.env`, keys, auth state, logs or live recordings. Ordinary tests must need no credentials.

## Frontend

Use Title Case for application-owned headings and buttons, sentence case for help text. Give every button variant readable normal, hover, pressed, disabled and focus states. Use `NotificationsProvider` for request, error and outcome feedback; keep inline field guidance and controlled inputs. Tours explain and focus real controls and never call mutation handlers. See [experience](docs/experience.md).

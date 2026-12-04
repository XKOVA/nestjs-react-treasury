# Testing

Ordinary tests need no accounts, provider credentials or network services.

```sh
npm run check                     # build, types, formatting, source, link and license checks
npm test                          # unit and local HTTP tests (Vitest)
npm run test:db                   # PostgreSQL tests in a temporary Docker container
npm run build && npm run test:e2e # Chromium journeys, keyboard, narrow layout and accessibility
npm run test:standalone           # copied-folder install, check, build and test, after packaging changes
```

Public CI runs these with read-only permissions, revision-pinned Actions and no secrets. Never run fork code with live credentials.

## Test Layers

| Layer      | Coverage                                                                                                                                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit       | Product authority, frozen reviews, exact precision, state changes, retry identity, configuration and XKOVA origin parsing, canonical IDs                                                                         |
| OIDC       | Locally signed tokens and controlled HTTPS responses; a wrong signature, issuer, audience, nonce or expiry is refused                                                                                            |
| HTTP       | Cookie names, Origin and CSRF checks, strict input, response redaction, resource scope, duplicate retries and access after logout                                                                                |
| PostgreSQL | Migrations, encrypted reads after restart, cross-instance locks, checkpoints after failure, cleanup and key rotation; the workforce server against controlled provider and XKOVA responses; pool and lock limits |
| Browser    | Headless Chromium, desktop and 390px layouts, keyboard use, axe, notifications, the guided tour and workforce UI tests with all requests intercepted                                                             |

The PostgreSQL runner uses a temporary data directory with WAL, `fsync` and synchronous commits on, and stops only its own container. Pass a Vitest filter, for example `npm run test:db -- tests/integration/workforce-runtime.test.ts -t RS15`. Filtered-out cases are skipped, not passed. `WORKFORCE_TEST_DIAGNOSTICS=1` adds synthetic route, status and timing output without callback queries, tokens or bodies.

## Browser Ports

Browser tests start their own HTTPS server on `E2E_PORT` (default 3445) and a guided-tour server on `E2E_TOUR_PORT` (default `E2E_PORT + 100`). Both ports must be free; the tests fail rather than stop or reuse another server. If the preview is running on 3445, use `E2E_PORT=4445 npm run test:e2e`.

Main journeys save named synthetic screenshots under the ignored `test-results/` folder. Never commit provider sign-in pages, tokens, cookies or real signing images.

## What Tests Do Not Cover

Deterministic tests do not cover a real staff sign-in, Console registration, owner signatures, devices, funding or chain settlement. `npm run test:live` prints a message and exits 2. To check a real environment, follow [optional live testing](optional-live-testing.md). If Docker or a browser is unavailable, report the suite as not run.

Related guides: [preview walkthrough](experience.md), [workforce integration](workforce-integration.md), [resource requests](request-receipts.md).

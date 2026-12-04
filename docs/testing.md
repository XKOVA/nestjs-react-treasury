# Testing

Ordinary tests need no accounts, provider credentials or network services. Run them before every change:

```sh
npm run check   # build, source/test types, formatting, hygiene/link and license checks
npm test        # unit and local HTTP tests (Vitest)
npm run test:db # real PostgreSQL in an owned temporary Docker container
npm run build && npm run test:e2e   # bundled Chromium journeys, keyboard, narrow layout and axe
npm run test:standalone             # copied-folder install/check/build/test, after packaging changes
```

Public CI runs these with read-only permissions, revision-pinned Actions and no secrets. Never run fork code with live credentials.

## Layers

- **Unit:** product authority, frozen reviews, exact precision, state transitions, retry identity, configuration validation (including XKOVA origin parsing) and canonical ID handling.
- **OIDC:** genuinely signed local fixture tokens and controlled HTTPS fetch doubles reject a wrong signature, issuer, audience, nonce or expiry.
- **HTTP:** ephemeral ports verify cookie uniqueness, Origin/CSRF/strict input, response redaction, resource scope, duplicate retries and logout denial.
- **PostgreSQL:** migrations, encrypted restart reads, cross-instance locks, durable checkpoints after failure, cleanup and key rotation. The mounted workforce composition runs against controlled provider and XKOVA API doubles, covering hosted action references, authority, quorum outcomes, request receipts and restart recovery. `tests/integration/workforce-pool.test.ts` covers pool and lock capacity, including 503 `LOCAL_STATE_BUSY`.
- **Browser:** bundled headless Chromium, desktop and 390px layouts, keyboard activation, axe, notifications, the guided tour and all-intercepted workforce UI tests. External browser requests are rejected.

The PostgreSQL runner uses a bounded tmpfs data directory with WAL, `fsync` and synchronous commits enabled; it stops only its own container. Forward a focused Vitest filter, for example `npm run test:db -- tests/integration/workforce-runtime.test.ts -t RS15`. Filtered-out cases are skipped, not passed. `WORKFORCE_TEST_DIAGNOSTICS=1` adds synthetic route/status/timing diagnostics without callback queries, tokens or bodies.

## Browser Ports

Browser tests start their own HTTPS server on `E2E_PORT` (default 3445) and a separate guided-tour server on `E2E_TOUR_PORT` (default `E2E_PORT + 100`). Both ports must be free; an occupied port fails rather than being stopped or reused. If the preview is running on 3445, use `E2E_PORT=4445 npm run test:e2e`.

Main journeys save named synthetic screenshots under `test-results/.../steps/`. That folder is ignored. Never commit provider logins, tokens, cookies or real signing images.

## What Tests Do Not Prove

No deterministic test proves a real staff login, Console registration, owner signatures, device behavior, funding or chain settlement. `npm run test:live` prints a status message and exits 2. To check a real environment, follow [optional live testing](optional-live-testing.md). If a required engine or database is unavailable, report the suite as not run, never as passed.

Feature-specific notes: [experience](experience.md), [workforce integration](workforce-integration.md), [resource requests](request-receipts.md).

# Compatibility

This page lists the versions this starter is built and tested with, and which capabilities are verified by its deterministic tests.

| Component                   | Selected version                              |
| --------------------------- | --------------------------------------------- |
| Node / npm                  | 22.23.4 / 10.9.9                              |
| TypeScript                  | 5.9.3, strict                                 |
| NestJS / Swagger            | 12.3.3 / 12.1.0                               |
| React / Vite / React plugin | 19.3.1 / 8.3.5 / 6.2.1                        |
| XKOVA SDK / openid-client   | `@xkova/sdk` 0.1.0-alpha.19 / 6.8.9           |
| Zod / pg / Vitest           | 4.6.7 / 8.23.1 / 5.1.0                        |
| Playwright / Chromium / axe | 1.64.1 / 156.0.8078.4 / 4.14.0                |
| PostgreSQL                  | 17.11; digest-pinned multi-architecture image |

The API pins `@xkova/sdk@0.1.0-alpha.19` exactly. No workspace depends on `@xkova/browser`; wallet setup and signing use XKOVA-hosted pages. See [SDK usage](sdk-usage.md) for the integration map and the SDK behaviors this starter relies on.

## SDK Behaviors Used

- Treasury transfer drafts send the durable per-work `Idempotency-Key`. Only an unresolved draft can be recovered, explicitly, by replaying the identical body with the same key. `idempotency_conflict` stops the work as `conflict`.
- Safe nonce refusals (`tokenization_safe_nonce_blocked`, `treasury_transfer_nonce_blocked`) map to `SAFE_NONCE_BLOCKED` and are never retried automatically.
- Workforce sessions use the SDK defaults: session inspection outside the store lock with single-flight, and a persisted `refreshCeilingExpiresAt`.
- The preview uses only the cookie and CSRF helpers from `@xkova/sdk/member-bff`; it creates no XKOVA member session.

## What The Tests Verify

Deterministic tests cover domain authority, exact amounts, frozen reviews, idempotent retries, signed OIDC doubles, HTTP cookie/CSRF/Origin guards, real local PostgreSQL persistence and recovery, and browser journeys against synthetic fixtures. They need no accounts or credentials. See [testing](testing.md).

They do not prove a real Auth0 or Cognito staff login, Console workforce registration, provider-backed wallet signing, an independent owner quorum, or chain settlement. Verify those against your own XKOVA sandbox using [optional live testing](optional-live-testing.md) before relying on them.

## Limitations

- The preview is synthetic. Preview addresses, balances, Safe owners, approvals and confirmations are fixtures, state is in memory, and no upstream client is created.
- The workforce sandbox accepts only `xkv_test_` keys and the XKOVA sandbox API origin, unless another installation is explicitly configured (see [workforce integration](workforce-integration.md)). The production API origin is refused.
- `npm run test:live` prints a status message and exits 2; it is not a live test driver.
- Contract-wallet, hardware wallet, phone and password-manager signing behavior are untested.

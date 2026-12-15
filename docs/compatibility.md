# Compatibility

Starter version: 0.1.0-preview.2

This page lists the versions the starter is built with and what has been tested.

## Contents

- [Versions](#versions)
- [Tested With Real Accounts](#tested-with-real-accounts)
- [Covered by Deterministic Tests](#covered-by-deterministic-tests)
- [SDK Behaviors Used](#sdk-behaviors-used)
- [Limitations](#limitations)

## Versions

The API pins `viem@2.58.10` for local Safe typed-data hashing. The lockfile resolves `ws@8.23.1`.

| Component                   | Version                                       |
| --------------------------- | --------------------------------------------- |
| Node / npm                  | 26.14.0 / 11.21.3                             |
| TypeScript                  | 5.9.3, strict                                 |
| NestJS / Swagger            | 12.6.3 / 12.1.3                               |
| React / Vite / React plugin | 19.3.1 / 8.4.1 / 6.3.1                        |
| XKOVA SDK / openid-client   | `@xkova/sdk` 0.1.0-alpha.24 / 6.9.1           |
| Zod / pg / Vitest           | 4.6.7 / 8.23.1 / 5.1.2                        |
| Playwright / Chromium / axe | 1.65.2 / 159.0.8154.6 / 4.14.1                |
| PostgreSQL                  | 17.11, digest-pinned multi-architecture image |

TypeScript stays on 5.9.3 because [NestJS Swagger 12.1.3](https://github.com/nestjs/swagger/blob/12.1.3/package.json) declares a TypeScript peer range of `^5.5.0 || ^6.0.0`.

The API pins `@xkova/sdk@0.1.0-alpha.24` exactly. No workspace depends on `@xkova/browser`; wallet setup and signing use XKOVA-hosted pages. See [SDK usage](sdk-usage.md).

## Tested With Real Accounts

Tested against an XKOVA sandbox environment on Avalanche Fuji, with Auth0 staff and with Amazon Cognito staff:

- staff sign-in, session binding and sign-out, with replay of the old session refused;
- drafting a Safe transfer;
- two owner signatures, each with a fresh provider sign-in and XKOVA hosted signing;
- execution refused with one signature, and confirmed on Fuji after quorum.

Not tested with real accounts:

- other OIDC providers, such as Okta or Microsoft Entra ID;
- Safe creation and the other [resource requests](request-receipts.md), signer and threshold changes, and revenue designation;
- [webhooks](workforce-webhooks.md);
- chains other than Avalanche Fuji, including Base and Base Sepolia;
- contract wallets, hardware wallets, phones and password managers as signers.

## Covered by Deterministic Tests

The ordinary tests cover domain authority, exact amounts, frozen reviews, idempotent retries, signed OIDC tokens, cookie, CSRF and Origin checks, PostgreSQL persistence and recovery, and browser journeys against synthetic fixtures. They need no accounts or credentials. See [testing](testing.md).

## SDK Behaviors Used

- Treasury transfer drafts send the saved per-work `Idempotency-Key`. Only an unresolved draft can be recovered, explicitly, by resending the same body with the same key. `idempotency_conflict` stops the work as `conflict`.
- Safe nonce refusals (`tokenization_safe_nonce_blocked`, `treasury_transfer_nonce_blocked`) map to `SAFE_NONCE_BLOCKED` and are never retried automatically.
- Workforce sessions use the SDK defaults: session inspection outside the store lock with single-flight, and a stored `refreshCeilingExpiresAt`.
- The preview uses only the cookie and CSRF helpers from `@xkova/sdk/member-bff`; it creates no XKOVA member session.

## Limitations

- The preview is synthetic. Its addresses, balances, Safe owners, approvals and confirmations are fixtures, its state is in memory, and it creates no XKOVA client.
- The workforce sandbox accepts only `xkv_test_` keys and the XKOVA sandbox API origin, unless another installation is configured (see [workforce integration](workforce-integration.md)). The production API origin is refused.
- `npm run test:live` prints a message and exits 2; it does not run live tests.
- Production use is not supported.

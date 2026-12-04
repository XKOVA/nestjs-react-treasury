# SDK Usage

All runtime XKOVA business operations use public SDK methods. The reviewed source contains no direct platform API fetch and no generic SDK HTTP request escape hatch.

## Versions and Released Changes

The API pins `@xkova/sdk@0.1.0-alpha.19`. No workspace depends on `@xkova/browser`. SDK behaviors this starter relies on:

- **Draft idempotency.** `treasury.draftTransfer(walletId, body, { idempotencyKey })` now honors the key: the same key and body return the existing draft, a different body is 409 `idempotency_conflict`, and a call without a key drafts a new transfer and reserves another Safe nonce. The key is the saved work reference, persisted before the call. After an ambiguous response the work stays `unknown`; **Recover Saved Draft** (`POST /api/workforce/work/{reference}/recover-draft`) replays the identical body with the same key and checks the returned draft matches. `idempotency_conflict` moves the work to `conflict`, which is never sent again.
- **Safe nonce blocking.** Tokenization builds can be refused with 409 `tokenization_safe_nonce_blocked` while a lower nonce on the same Safe is held by an unsigned operation or an unexecuted treasury transfer; transfer submission can be refused with `treasury_transfer_nonce_blocked`. Both map to `SAFE_NONCE_BLOCKED` with bounded blocker IDs and `unreservedSafeNonces`, and nothing is retried. This starter builds no tokenization operations (the shared adapter rejects token commands in treasury mode), so it neither deploys an access registry nor signs a `set_policy` follow-up; the Token Issuer starter owns that rule. `tokenization_symbol_reserved` applies to deploys, which treasury mode refuses.
- **Workforce sessions.** `XKOVAWorkforceBffClient` inspects the session outside the store lock with single-flight by default (`exclusiveValidation` false, kept here) and writes `refreshCeilingExpiresAt` on the stored record after a refresh that does not move expiry later. The encrypted helper store persists the whole record, so no column or migration is needed. The session cookie is capped at the XKOVA `expiresAt` reported at login.
- **Member BFF.** The preview uses only the cookie and CSRF helpers from `@xkova/sdk/member-bff`; it creates no XKOVA member session, so `isXKOVAMemberSessionTerminalError` and member refresh ceilings do not apply.
- **Not adopted.** Opt-in member presentations (`presentation: 'embedded' | 'in_page'`) and step plans (`include: ['step_plan']`, the optional fourth `getOperation` argument) are not used; existing calls keep their shape. Token contract reads (`abi_name`) are not used.

## Code Paths

| Server File                                                                    | SDK Integration                                                                                   |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| [`auth/workforce.ts`](../apps/api/src/auth/workforce.ts)                       | Confidential workforce login, exact action proof, immutable subject binding and session lifecycle |
| [`sandbox/service.ts`](../apps/api/src/sandbox/service.ts)                     | Canonical wallet provisioning/registration, hosted signing status and signature completion        |
| [`sandbox/product.ts`](../apps/api/src/sandbox/product.ts)                     | Grant-scoped vault/assets/balances, proposals, quorum and explicit execution                      |
| [`sandbox/ledger.ts`](../apps/api/src/sandbox/ledger.ts)                       | Typed creation and signer/governance mutations within the nine-operation ledger                   |
| [`sandbox/request-transport.ts`](../apps/api/src/sandbox/request-transport.ts) | Typed request reservation and exact receipt reads                                                 |
| [`sandbox/request-journal.ts`](../apps/api/src/sandbox/request-journal.ts)     | Current request context, held/unknown recovery and authoritative resource correlation             |

Vault and token mutation fences use the SDK's `isTerminal()` with `TreasuryTransferState` and `TokenizationOperationStatus`. Unknown statuses retain the fence before mutation. The same shared adapter exists in both workforce starters, and the configured starter still selects its permitted product.

The SDK's tenant workflows do not replace member fresh-action authorization or independent staff signing. These starters retain durable application work across user interactions and use the supported request-scoped resource clients for each step. Financial retry keys and authority bindings remain persisted.

## Transport Boundaries

Browser `fetch('/api/...')` calls reach this starter's own BFF. Confidential OIDC discovery, JWKS and token exchanges reach the selected Auth0/Cognito provider through `openid-client` and `jose`. Test-injected transports supply synthetic responses only.

XKOVA-hosted signing opens in the browser using a launch returned by the SDK or a saved hosted action ID. The workforce flow uses `wallets.provision()`, `signingBootstrap()`, `hostedStatus()` and `completeHostedSignature()`. Their saved action references bind the hosted completion to the current person and reviewed work.

## Transfer List Types

The SDK types `TreasuryTransferList` and `treasury.listTransfers()` with a required `TreasuryTransfer[]` alongside the existing cursor and `has_more` fields. Direct `find` and `map` callbacks now receive the public transfer type. Runtime state validation, ownership checks and the SDK lifecycle mutation fence remain in place. `walletTransactions()` uses the same public list schema.

## Verification

Focused tests cover unresolved work, SDK status handling and authority boundaries; see [testing](testing.md). Real provider, signing and settlement checks are [optional and change-based](optional-live-testing.md).

Before an SDK upgrade, compare the installed public declarations, resource implementations and lockfile with the intended published release. Recheck this map and the relevant local tests. [SDK overview](https://docs.xkova.com/sdk-overview.html), [SDK workflows](https://docs.xkova.com/sdk-workflows.html)

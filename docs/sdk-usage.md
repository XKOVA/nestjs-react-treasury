# SDK Usage

All XKOVA business operations go through public `@xkova/sdk` methods. The source makes no direct XKOVA API requests and uses no generic SDK request method.

## Contents

- [Version](#version)
- [SDK Behaviors Used](#sdk-behaviors-used)
- [Code Paths](#code-paths)
- [Network Boundaries](#network-boundaries)
- [Upgrading the SDK](#upgrading-the-sdk)

## Version

The API pins `@xkova/sdk@0.1.0-alpha.19`. No workspace depends on `@xkova/browser`.

## SDK Behaviors Used

- **Draft idempotency.** `treasury.draftTransfer(walletId, body, { idempotencyKey })` returns the existing draft for the same key and body, and 409 `idempotency_conflict` for a different body. Without a key it drafts a new transfer and reserves another Safe nonce. The key is the saved work reference, stored before the call. After an ambiguous response the work stays `unknown`. **Recover Saved Draft** (`POST /api/workforce/work/{reference}/recover-draft`) resends the same body with the same key and checks that the returned draft matches. `idempotency_conflict` moves the work to `conflict`, which is never sent again.
- **Safe nonce blocking.** Transfer submission can be refused with `treasury_transfer_nonce_blocked`, and tokenization builds with `tokenization_safe_nonce_blocked`, while a lower nonce on the same Safe is held. Both map to `SAFE_NONCE_BLOCKED` with the blocking IDs and `unreservedSafeNonces`, and nothing is retried. Treasury mode refuses token commands, so this starter builds no tokenization operations.
- **Workforce sessions.** `XKOVAWorkforceBffClient` checks the session outside the store lock with single-flight by default (`exclusiveValidation` false, kept here). After a refresh that does not extend the expiry, it stores `refreshCeilingExpiresAt` on the session record. The encrypted store saves the whole record, so no migration is needed. The session cookie never outlives the XKOVA expiry reported at sign-in.
- **Member BFF helpers.** The preview uses only the cookie and CSRF helpers from `@xkova/sdk/member-bff`. It creates no XKOVA member session.
- **Not used.** Member presentations (`presentation: 'embedded' | 'in_page'`), step plans (`include: ['step_plan']`) and token contract reads (`abi_name`).

## Code Paths

| Server file                                                                    | SDK use                                                                                    |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| [`auth/workforce.ts`](../apps/api/src/auth/workforce.ts)                       | Staff sign-in, fresh authorization proof, subject binding and session lifecycle            |
| [`sandbox/service.ts`](../apps/api/src/sandbox/service.ts)                     | Staff wallet provisioning and registration, hosted signing status and signature completion |
| [`sandbox/product.ts`](../apps/api/src/sandbox/product.ts)                     | Grant-scoped vault, asset and balance reads, proposals, quorum and execution               |
| [`sandbox/ledger.ts`](../apps/api/src/sandbox/ledger.ts)                       | Creation, signer and governance requests                                                   |
| [`sandbox/request-transport.ts`](../apps/api/src/sandbox/request-transport.ts) | Request reservation and receipt reads                                                      |
| [`sandbox/request-journal.ts`](../apps/api/src/sandbox/request-journal.ts)     | Request context, held and unknown recovery, and result correlation                         |

Vault and token fences use the SDK's `isTerminal()` with `TreasuryTransferState` and `TokenizationOperationStatus`. An unknown status keeps the fence in place. The same adapter is shared with the Token Issuer starter, and each starter allows only its own product.

`treasury.listTransfers()` and `walletTransactions()` return the public `TreasuryTransferList` type. The starter still validates each state at runtime and checks ownership.

## Network Boundaries

- Browser `fetch('/api/...')` calls reach only this starter's server.
- OIDC discovery, key and token requests go to your identity provider through `openid-client` and `jose`.
- The XKOVA-hosted signing page opens in the browser from a launch URL returned by the SDK or a saved hosted action ID. The workforce flow uses `wallets.provision()`, `signingBootstrap()`, `hostedStatus()` and `completeHostedSignature()`, and binds each completion to the current person and reviewed work.
- Tests inject transports that return synthetic responses only.

## Upgrading the SDK

An SDK upgrade is a compatibility change. Compare the installed declarations, resource implementations and lockfile with the published release, update this page and [compatibility](compatibility.md), and rerun the affected tests. Consider the [optional live checks](optional-live-testing.md) for changes to sign-in, signing or product flows.

References: [SDK overview](https://docs.xkova.com/sdk-overview.html), [SDK workflows](https://docs.xkova.com/sdk-workflows.html)

# Workforce Resource Requests

The mounted workforce sandbox uses the public server SDK to reserve, authorize and read creation and governance requests. The synthetic preview does not use it. Local tests use controlled doubles; verify real setup, provider assurance, signing and outcomes with [optional live testing](optional-live-testing.md).

## Supported Request Scope

The public ledger covers nine operations. Treasury exposes Safe creation, signer addition/removal, threshold changes and revenue designation. Token issuer exposes Control Safe creation and ERC20/ERC721/ERC1155 deployment. ERC721/ERC1155 are deployment examples; the existing amount-based mint demonstration is ERC20 only.

Transfer draft/execute, mint/access/pause and wallet enrollment/signing keep their existing SDK contracts and durable fences. The ledger does not authorize replays of those operations or substitute for human signatures.

## Setup and Journey

1. Complete normal Console staff-application registration and bind each immutable provider subject to the exact staff membership. Creation is default-off: an administrator must explicitly assign the corresponding `creation_operations` delegation. Read it back in a new normal login.
2. Configure `creationChains` in the private workforce registration file with the exact UUID, decimal `43113` reference and name obtained through verified setup. Empty configuration disables creation. Workforce credentials cannot read `/chains/available`; this app never falls back to an ordinary service key. Existing-resource operations use current explicit grants.
3. Choose **Load Setup and Permissions**. Save the exact request material. Safe owners use distinct canonical `stf_` IDs. The normal creation rule requires at least two owners above the threshold: 1-of-3 and 2-of-4 qualify; a smaller buffer requires deliberate unsafe acknowledgment. Threshold cannot exceed owner count, even with acknowledgment. Token deployment requires an explicitly granted active admin Safe on the selected chain.
4. Review the saved material and choose **Reserve This Request**. The backend retains one idempotency key before the first request, then the API request UUID, reserved resource and operation IDs. Recover a lost reservation only with **Recover the Same Reservation**, which reuses the identical body/key. It does not replay a business operation.
5. Request fresh authorization, review the immutable API action, complete the actual configured provider ceremony, then deliberately continue the exact request. The SDK binds `requestId` and the new action grant; the app writes no custom authority headers.
6. If governance holds the request, read its exact receipt. `held/no_effect` means no product draft, while governance/audit records can exist. Console quorum is separate. Refresh and deliberately review its ready version before obtaining a NEW fresh grant and continuing the same method/path/body/query/key/request UUID. Approval ID/fingerprint/requirement version cannot change; approval version can advance. No worker executes automatically.
7. Local acceptance is not assignment, deployment, signing or settlement. Have the Console administrator assign the exact new `vlt_` or `ctk_` resource to this staff application, then sign out and sign in again. The creator cannot self-grant and the old session cannot acquire new claims.
8. Read the assigned resource’s own lifecycle. A Control Safe receipt has a `tka_` authority result but reserves its underlying `vlt_` wallet; those IDs remain distinct. Assign/read the underlying wallet, and use its verified active same-chain address for token deployment. The app labels this wallet lifecycle separately from token-authority activation.
9. Signer/threshold changes produce an exact `trf_` proposal. Its kind, parent Safe and chain must match the saved request. Independently enrolled owners review/sign through the existing signing workflow, then explicitly submit with the required quorum. Only this exact proposal can continue through its parent resource fence. Unrelated drafts stay blocked until authoritative confirmation is read; one continuation cannot clear another request’s fence.

Funding is separate setup: an eligible Safe receives a normal supported on-chain deposit. This starter has no test-only treasury faucet and never impersonates a member or installs an owner key. Verify the selected asset, successful receipt/event and indexed balance before a transfer.

## Local API and Code Map

| Application Route                                     | Effect                                                                     |
| ----------------------------------------------------- | -------------------------------------------------------------------------- |
| `GET /api/workforce/requests/setup`                   | Read selected chain configuration and current API-issued delegation/grants |
| `POST /api/workforce/requests`                        | Save immutable validated intent under the current staff session            |
| `POST /api/workforce/work/:reference/reserve`         | Explicit reservation or identical-key reservation recovery                 |
| `GET /api/workforce/work/:reference/receipt`          | Read and validate this person’s exact request, no business mutation        |
| `POST /api/workforce/work/:reference/approval-review` | Deliberately pin the current ready governance version                      |
| `POST /api/workforce/work/:reference/perform`         | Existing explicit work continuation with exact SDK request context         |
| `POST /api/workforce/work/:reference/authorize`       | Existing confidential provider fresh-action ceremony                       |
| `GET /api/workforce/work/:reference/lifecycle`        | Read the exact explicitly granted result lifecycle                         |

These are local BFF routes, not invented XKOVA endpoints. Writes require the opaque application cookie, same origin and CSRF. Public XKOVA calls use the published SDK methods, including `treasury.deleteSigner` with no JSON body and the frozen optional query.

- `packages/contracts/src/ledger.ts`: strict shared command, setup and safe view schemas.
- `apps/api/src/sandbox/ledger.ts`: current authority checks, supported methods and exact receipt/reply validation.
- `sandbox/request-journal.ts`: focused encrypted request checkpoints, locks, fences and explicit continuation; `service.ts` composes it with the existing session/signing boundary; no enclosing transaction discards a staged recovery checkpoint.
- `sandbox/request-receipt.ts`, `request-transport.ts`: pure public receipt validation and narrow supported reserve/read helpers.
- `apps/web/src/sandbox/LedgerWorkspace.tsx`: controlled inputs, exact review and downward continuation, visible toasts and read-only receipt dialog.
- `sandbox/tour.ts`: presentation-only reservation, governance, provider, assignment and lifecycle chapters. Next/Back never mutate.

Separate provider instances use different application-scoped cookies even on localhost. Reuse the same durable database/encryption configuration for intentionally cooperating instances. A saved return reference conveys no authority; only its normally authenticated owner can resume it after login.

## Outcome and Recovery Boundaries

If a saved authorization review expires or you sign in again, reopen the same
saved request and select **Request Fresh Authorization**. The starter retains
the original reservation and asks XKOVA to review it under the current session.
This step requires a new provider proof before the request can execute.

| Receipt                 | Meaning                                              | Next Step                                                                                                             |
| ----------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `reserved / unresolved` | Exact request exists; effect unresolved              | Complete its first explicit fresh-action request, or read after an unknown response; never replace an ambiguous write |
| `held / no_effect`      | No product draft; governance/audit records can exist | Wait for exact Console quorum, review its ready version, obtain a new grant                                           |
| `committed / accepted`  | Local exact result accepted                          | Normal assignment/new login for creation, then the result’s own lifecycle/signing/settlement                          |

After an ambiguous business/grant response, automatic replay and replacement remain blocked. Read the same receipt. A corrupt/cross-resource receipt, changed immutable approval, mismatching result or missing fresh-grant checkpoint cannot clear the fence. Keep unresolved state for investigation rather than manufacture a successful result.

## Regression Evidence

RS01–RS07 cover public schema/context/SDK transport. RS08–RS14 in `tests/integration/workforce-runtime.test.ts` exercise the actual mounted HTTP/SDK path with signed controlled providers and real PostgreSQL: default-off authority, exact serialization, held approval progression/new grants, unknown responses, restart, current grants and normal new-login continuation. Treasury adds RS15 independent configuration signatures/quorum and exact fence ownership. RS16 checks that an explicitly allowed installation origin and signing origin propagate exactly; every login asserts an application-scoped cookie. Controlled Chromium tests cover forms, downward continuation, pure tour handoff, persistent feedback/dialog focus, unknown/approval states, mobile keyboard access and saved-state reload. They deny all real providers/wallet vendors and label synthetic screenshots.

These tests do not prove Console or provider setup, a real approval, a hosted signing ceremony or chain settlement.

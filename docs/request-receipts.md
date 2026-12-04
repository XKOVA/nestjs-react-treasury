# Resource Requests

The workforce sandbox uses the SDK to reserve, authorize and read creation and governance requests. The synthetic preview does not use this flow.

Status: Covered by local tests with controlled provider and XKOVA responses. Not tested with real accounts.

## Contents

- [Supported Requests](#supported-requests)
- [Setup and Journey](#setup-and-journey)
- [Local Routes and Code](#local-routes-and-code)
- [Outcomes and Recovery](#outcomes-and-recovery)
- [Tests](#tests)

## Supported Requests

The SDK request ledger covers nine operations. Treasury uses five of them: Safe creation, signer addition, signer removal, threshold changes and revenue designation. The Token Issuer starter uses the others.

Transfer draft and execution, wallet enrollment and signing keep their own SDK calls and fences. The ledger does not replay those operations or replace human signatures.

## Setup and Journey

1. Register the staff application in the Console and bind each provider subject to its staff member. Creation is off by default: an administrator must assign the `creation_operations` delegation. Sign in again to pick it up.
2. Set `creationChains` in the private configuration file to the exact chain UUID, reference `43113` and name from your setup. An empty array disables creation. Staff credentials cannot read `/chains/available`, and the app never falls back to another key. Requests on existing resources use the current grants.
3. Choose **Load Setup and Permissions** and fill in the request. Safe owners must be distinct `stf_` IDs. The normal rule needs at least two more owners than the threshold, for example 1-of-3 or 2-of-4; a smaller margin needs an explicit unsafe acknowledgment. The threshold can never exceed the owner count.
4. Review the saved request and choose **Reserve This Request**. The server stores one idempotency key before the first call, then the XKOVA request UUID and the reserved resource and operation IDs. If the reservation response is lost, **Recover the Same Reservation** resends the same body and key. It does not replay a business operation.
5. Choose **Request Fresh Authorization**, review the action, complete the provider sign-in, then continue the request. The SDK binds the `requestId` and the new action grant.
6. If governance holds the request, read its receipt. `held / no_effect` means no product draft exists yet, though governance and audit records may. When the Console quorum is reached, refresh, review the ready version and obtain a new fresh authorization to continue the same request. The approval ID, fingerprint and requirement version cannot change; the approval version can advance. Nothing runs automatically.
7. An accepted request is not assignment, deployment, signing or settlement. A Console administrator must assign the new `vlt_` resource to the staff application, and the staff member must sign out and sign in again. The creator cannot grant themselves access.
8. Read the assigned resource's lifecycle.
9. Signer and threshold changes produce a `trf_` proposal whose kind, parent Safe and chain must match the saved request. Owners review and sign it through the normal signing flow, then a staff member submits it with the required quorum. Only that proposal can pass its parent Safe's fence. Other drafts stay blocked until XKOVA reports the confirmed result.

Funding is separate: send a normal on-chain deposit to the Safe and check the receipt and indexed balance before a transfer. The starter has no test faucet and never installs an owner key.

## Local Routes and Code

| Route                                                 | Effect                                                       |
| ----------------------------------------------------- | ------------------------------------------------------------ |
| `GET /api/workforce/requests/setup`                   | Read the configured chain and current delegations and grants |
| `POST /api/workforce/requests`                        | Save a validated request under the current staff session     |
| `POST /api/workforce/work/:reference/reserve`         | Reserve, or recover a reservation with the same key          |
| `GET /api/workforce/work/:reference/receipt`          | Read and validate the request receipt; no business change    |
| `POST /api/workforce/work/:reference/approval-review` | Pin the current ready governance version                     |
| `POST /api/workforce/work/:reference/perform`         | Continue the saved work with the exact SDK request context   |
| `POST /api/workforce/work/:reference/authorize`       | Start the fresh provider authorization                       |
| `GET /api/workforce/work/:reference/lifecycle`        | Read the lifecycle of the granted result                     |

These are this starter's routes, not XKOVA endpoints. Writes need the application cookie, the same origin and a CSRF token. XKOVA calls use published SDK methods, including `treasury.deleteSigner` with no JSON body.

| File                                                              | Responsibility                                                    |
| ----------------------------------------------------------------- | ----------------------------------------------------------------- |
| `packages/contracts/src/ledger.ts`                                | Shared request, setup and view schemas                            |
| `apps/api/src/sandbox/ledger.ts`                                  | Authority checks, supported methods, receipt and reply validation |
| `apps/api/src/sandbox/request-journal.ts`                         | Encrypted request checkpoints, locks, fences and continuation     |
| `apps/api/src/sandbox/request-receipt.ts`, `request-transport.ts` | Receipt validation and the reserve and read helpers               |
| `apps/web/src/sandbox/LedgerWorkspace.tsx`                        | Request forms, review, notifications and the receipt dialog       |
| `apps/web/src/sandbox/tour.ts`                                    | Tour chapters; Next and Back never change data                    |

Each provider configuration uses its own application-scoped cookie, even on localhost. A saved return reference grants nothing; only its signed-in owner can resume it.

## Outcomes and Recovery

If a saved authorization review expires, or you sign in again, open the saved request and choose **Request Fresh Authorization**. The reservation stays the same, and a new provider sign-in is needed before it runs.

| Receipt                 | Meaning                                                 | Next step                                                                                  |
| ----------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `reserved / unresolved` | The request exists; its effect is not yet known         | Complete its first fresh authorization, or read it again after an unknown response         |
| `held / no_effect`      | No product draft; governance or audit records can exist | Wait for the Console quorum, review the ready version and obtain a new fresh authorization |
| `committed / accepted`  | The request was accepted                                | For creation, Console assignment and a new sign-in; then the result's own lifecycle        |

After an ambiguous response, automatic replays and replacement requests stay blocked; read the same receipt. A corrupt or mismatched receipt, a changed approval or a missing authorization checkpoint cannot clear the fence. The unresolved state is kept for investigation.

## Tests

RS01 to RS07 cover the schemas, request context and SDK transport. RS08 to RS14 in `tests/integration/workforce-runtime.test.ts` run the mounted HTTP and SDK path with signed controlled providers and PostgreSQL: creation off by default, exact serialization, held approvals and new grants, unknown responses, restart and continuation after a new sign-in. RS15 covers independent configuration signatures, quorum and fence ownership. RS16 checks that a configured installation origin and signing origin are used exactly. Browser tests cover the forms, tour, notifications, dialogs, mobile keyboard use and reload.

These tests do not cover Console or provider setup, a real approval, hosted signing or chain settlement.

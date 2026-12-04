# Architecture

The starter owns separate synthetic-preview and explicitly configured workforce-sandbox compositions. The following section describes the preview; the mounted workforce runtime is described below. One NestJS process serves built React and `/api` over loopback HTTPS. The browser validates snapshots with the same strict Zod contracts used for request boundaries. Frozen proposal → one simulated owner stays pending → second distinct owner → pending submission → fixture outcome.

`apps/api/src/vaults/treasury.service.ts` owns fixture state, integer amounts, permission checks and immutable intents. `preview/preview.controller.ts` validates request bodies and derives actor authority from `SessionService`, never client fields. `PreviewAttempts` rejects changed-input idempotency reuse. Resource reads recheck scope; snapshots omit unrelated resources. No SDK business client is instantiated by the preview composition.

The unique `__Host-treasury-preview` cookie is Secure/HttpOnly/Strict and opaque. The public SDK's cookie/CSRF helpers are used as utilities; this does not issue an XKOVA member or staff session. Exact Origin, CSRF, body limits, bounded local rate limits, no-store responses, security headers and safe errors apply. Preview rate limits are per process and preview sessions are in memory.

React's `useWorkspace` retains retry identity within a browser run and polls only while synthetic work is pending, with deadlines, cancellation and generation/actor checks. Timeout never becomes failure. Unknown operations remain unresolved; restart resets every fixture. Signed provider doubles validate adapter code, not provider or staff authority.

PostgreSQL foundations are independently exercised: AES-256-GCM envelopes bind namespace/reference, external key IDs support rotation, session advisory locks serialize replicas, and each recovery checkpoint commits independently. An enclosing rollback must not discard a staged one-time proof after transport failure. Auth records use application-session expiry; unresolved sandbox financial work uses separate durable retention/fences. Preview domain state and cookies remain **in memory**; foundation tests do not establish restart recovery for live product operations.

The verified inbox foundation checks raw-body signatures with the published SDK, durably inserts/deduplicates, claims with `FOR UPDATE SKIP LOCKED`, and rolls back failed idempotent reconciliation reads. It is not wired to an HTTP route, running worker, released event scope/parser or retry/dead-letter service. Actual chain/XKOVA state must remain authoritative when those are implemented; never apply notification balance/supply deltas.

The workforce sandbox uses published SDK calls. A synthetic approval, request acceptance, quorum, submission or mined-but-failed transaction is not authoritative settlement. See [compatibility](compatibility.md) and [signers](signers.md).

## Product-specific invariants

The preview selects a preconfigured synthetic 2-of-3 Safe and pre-funded balance, rather than pretending to create or fund a real vault. Proposer/admin prepares transfers to a single approved fixture counterparty. Each simulated owner can count once over the exact Safe/network/nonce/owner-version/digest. Signers cannot submit by role alone. Proposer/admin submission requires quorum and no competing in-flight operation. Confirmation consumes the fixture nonce and invalidates competing reviews; unknown locks further submissions. Admin nonce/owner-version controls are explicitly fixture-only. The preview implements no actual typed-data recovery, EIP-1271 validation, governance attestation or signature; sandbox consumers are separate.

The [preview experience guide](experience.md) documents the presentation boundary and file map. The React guide derives next steps from validated server projections; role handoffs call the existing fixture login route. It cannot confer live authority or treat a UI click as confirmation.

## Explicit Workforce Sandbox

The independently configured workforce entry is separate from preview. Its cookie/CSRF, provider, exact-action, encrypted work/fence, hosted signing and product boundaries are documented in [workforce integration](workforce-integration.md). The [resource request journal](request-receipts.md) adds bounded creation/governance requests with durable recovery; normal Console assignment and a new login are required before a created resource can be used.

`sandbox/request-journal.ts` owns bounded resource-request recovery behind `RequestJournalPorts`; `work-state.ts` owns encrypted work/fence contracts and shared safe error classes. The main service composes these with existing auth/signing, keeping creation orchestration separate from older financial workflows.

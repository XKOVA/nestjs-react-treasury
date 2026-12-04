# Architecture

The starter has two separate server compositions: the synthetic preview and the workforce sandbox. One NestJS process serves the built React app and `/api` over loopback HTTPS. The browser validates responses with the same strict Zod schemas the server uses for requests.

## Contents

- [Preview](#preview)
- [Preview Treasury Rules](#preview-treasury-rules)
- [Persistence and Webhook Foundations](#persistence-and-webhook-foundations)
- [Workforce Sandbox](#workforce-sandbox)

## Preview

The preview flow is: frozen proposal, one simulated owner approval (still pending), a second distinct owner, pending submission, fixture outcome.

- `apps/api/src/vaults/treasury.service.ts` owns fixture state, integer amounts, permission checks and immutable intents.
- `apps/api/src/preview/preview.controller.ts` validates request bodies and takes the actor from `SessionService`, never from client fields. `PreviewAttempts` rejects reuse of an idempotency key with changed input.
- Resource reads recheck scope, and responses leave out unrelated resources. The preview creates no XKOVA client.

The `__Host-treasury-preview` cookie is Secure, HttpOnly, SameSite Strict and opaque. The SDK's cookie and CSRF helpers are used as utilities; the preview issues no XKOVA member or staff session. Exact Origin, CSRF, body limits, local rate limits, no-store responses, security headers and safe errors apply. Rate limits and sessions are per process and in memory.

In the browser, `useWorkspace` keeps the retry identity for the session and polls only while synthetic work is pending, with deadlines, cancellation and actor checks. A timeout is never shown as a failure, and unknown operations stay unresolved. A restart resets every fixture.

## Preview Treasury Rules

The preview uses a preconfigured synthetic 2-of-3 Safe with a pre-funded balance. It does not pretend to create or fund a real vault. The proposer or admin prepares transfers to one approved fixture counterparty. Each simulated owner counts once for the exact Safe, network, nonce, owner-set version and digest. Signers cannot submit by role alone. Submission requires quorum and no competing operation in flight. Confirmation consumes the fixture nonce and invalidates competing reviews; an unknown result blocks further submissions. The admin nonce and owner-set controls exist only in the preview. The preview performs no typed-data recovery, EIP-1271 validation or real signature.

The [preview walkthrough](experience.md) describes the UI. The guide derives next steps from validated server responses, and role changes call the fixture login route. A UI click is never treated as confirmation.

## Persistence and Webhook Foundations

The PostgreSQL layer encrypts records with AES-256-GCM, binding each envelope to its namespace and reference. Key IDs support rotation. Session advisory locks serialize replicas, and each recovery checkpoint commits on its own, so a rollback cannot discard a staged one-time proof after a transport failure. Authentication records expire with the application session; unresolved financial work has its own retention and fences. Preview state and cookies stay in memory.

The webhook inbox verifies raw-body signatures with the SDK, inserts and deduplicates events durably, claims them with `FOR UPDATE SKIP LOCKED` and rolls back failed reconciliation reads. The workforce sandbox mounts it as described in [webhooks](workforce-webhooks.md). Event payloads never change balances or supply directly; XKOVA reads stay authoritative.

## Workforce Sandbox

The workforce sandbox is a separate composition that uses published SDK calls. Its cookies, CSRF, provider sign-in, fresh authorization, encrypted work, fences, hosted signing and product boundaries are described in [workforce integration](workforce-integration.md). The [resource request](request-receipts.md) flow adds creation and governance requests with durable recovery; a Console administrator must assign a created resource, and the staff member must sign in again, before it can be used.

- `apps/api/src/sandbox/request-journal.ts` handles resource-request recovery behind `RequestJournalPorts`.
- `apps/api/src/sandbox/work-state.ts` defines encrypted work and fence records and shared error classes.
- `apps/api/src/sandbox/service.ts` combines these with sign-in and signing, keeping creation separate from the transfer flow.

A synthetic approval, an accepted request, quorum, submission or mined-but-failed transaction is not settlement. See [compatibility](compatibility.md) and [signer boundaries](signers.md).

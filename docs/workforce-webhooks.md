# Workforce Webhook Reconciliation

The optional sandbox ingress accepts real sandbox delivery hints and reconciles the resource through the public SDK. It does not authorize a staff action or infer settlement from an event. PostgreSQL tests cover the local path; genuine delivery needs a [live check](optional-live-testing.md).

## Configuration and Setup

Server-only `provider.webhook.secret` is the dedicated endpoint signing secret. `provider.webhook.observerApiKey` is a separate sandbox read-only tenant credential, different from the workforce mutation credential. Configure the exact tenant and raw workspace UUID in the existing provider settings. A startup SDK workspace read must match both and report sandbox. Verify the returned identifier representation; do not add a private ID codec to resolve a mismatch.

Use your Console's supported endpoint setup with a dedicated reachable HTTPS destination forwarding original bytes and the `XKOVA-Webhook-Signature` header unchanged to `POST /api/webhooks/xkova`. Do not send browser cookies or staff proofs. Localhost alone is unreachable by the platform. Configure only the exact event names listed in `apps/api/src/sandbox/events.ts` for the product being demonstrated. Check public documentation and actual Console controls for your deployed version; support-assisted setup must be documented if required. This guide does not assume an unverified menu location or grant name.

The event filters use published treasury transfer cancelled, drafted, executed, ready_to_execute, signed, confirmed and failed events, plus tokenization operation confirmed and failed events where applicable. The worker needs public SDK `workspaces.retrieve`, `treasury.getTransfer` and `tokenization.getOperation` reads. Establish the minimum supported permissions before provisioning the observer; do not substitute an unrestricted management credential.

## Delivery, Persistence and Recovery

The exact raw HMAC is verified before parsing and before the durable original-event-ID insert. Only committed inserts return 202. Browser Origin/CSRF guards remain in place for browser routes; they do not authenticate server webhooks. An inbox row encrypts original body and signature together, with namespace/event ID as authenticated associated data. These bytes and headers are sensitive server records and must never enter browser responses, screenshots or logs.

A worker locks each resource across its authoritative SDK read and encrypted observation update. It does not apply event balance deltas or event-supplied authority. Delayed/reordered hints therefore request a fresh read rather than writing an old event status. It drains on shutdown. Failed processing is rolled back, counted durably and quarantined after five attempts; investigate without automatic financial retries. Observations use the dedicated `webhook_observations` table, independent of single-use authentication stores. Each accepted delivery has its own encrypted `webhook_receipts` record and seven-day expiry, independent of inbox cleanup. The existing manual `npm run db:cleanup` removes expired observations/receipts and processed inbox entries older than seven days. Deployments must review bounded scheduled cleanup and access/retention policy; no scheduler is added. See [original receipts](webhook-original-receipts.md).

Token events declare `customer_token_id` optional, while the supported operation read requires both token and operation IDs. Missing token locators remain durable and unprocessed; no guessed lookup is used. Verify the deployed event guarantee or use a documented exact local resource binding before claiming this branch works.

## Verification Required Before Use

Run existing public static/build checks and meaningful tests against real local PostgreSQL: current-time signature rejection, exact scope binding, commit-before-202, duplicate IDs, worker rollback, retry quarantine, restart and reordered hints. Then optionally exercise genuine platform deliveries and normal Console replay through the actual app. Preserve sanitized endpoint/delivery/replay screenshots; never record body/header/secret values. A sidecar receiver or manually signed fixture is not live starter evidence.

The published delivery API exposes parsed payload and delivery metadata, not original bytes/signatures. An audit may verify the encrypted original request at its recorded receipt time and compare its parsed payload with the Console observation. This is historical audit only: it must never relax the live ingress timestamp window or reconstruct/re-sign a missing header. Replay can update the same delivery ID, so identify attempts with delivery ID, attempt count and delivered time.

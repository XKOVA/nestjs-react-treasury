# Workforce Webhooks

The workforce sandbox can accept XKOVA webhook deliveries and use each one as a prompt to read the affected resource through the SDK. An event never authorizes a staff action or counts as settlement.

Status: Covered by local PostgreSQL tests. Not tested with real XKOVA deliveries.

## Contents

- [Configuration](#configuration)
- [Endpoint Setup](#endpoint-setup)
- [Delivery and Processing](#delivery-and-processing)
- [Retention](#retention)
- [Known Gaps](#known-gaps)

## Configuration

Add `webhook` to the private workforce configuration file:

- `secret`: the endpoint signing secret from XKOVA.
- `observerApiKey`: a separate read-only sandbox key, different from the workforce key in `apiKey`.

At startup the server reads the workspace through the SDK. It must match the configured tenant and workspace and report sandbox. If the identifiers do not match, check the values returned by XKOVA; do not convert between ID formats.

The observer key needs the SDK reads `workspaces.retrieve`, `treasury.getTransfer` and `tokenization.getOperation`. For token operations, assign the key a role containing `token.read` and select the `token` scope. Verify those grants along with the Treasury read grants in the Console key preview. Live read-only token operation access requires the corresponding XKOVA deployment.

## Endpoint Setup

Set up the endpoint with your Console's supported webhook settings. It needs a reachable HTTPS address that forwards the original body and the `XKOVA-Webhook-Signature` header unchanged to `POST /api/webhooks/xkova`. XKOVA cannot reach `localhost` directly. Do not forward browser cookies or staff tokens.

Subscribe only to the event names listed in `apps/api/src/sandbox/events.ts`: the treasury transfer events (cancelled, drafted, executed, ready_to_execute, signed, confirmed and failed), and tokenization operation confirmed and failed where they apply.

Needs verification: the Console menu location and permission names for webhook endpoints in your XKOVA version.

## Delivery and Processing

- The server checks the HMAC over the raw bytes before parsing, then stores the event by its original ID. It returns 202 only after the insert commits.
- Each inbox row encrypts the body and signature together, bound to the namespace and event ID. These are sensitive server records and never appear in browser responses, screenshots or logs.
- A worker locks each resource while it reads the current state from XKOVA and updates its cached observation. Delayed or reordered events trigger a fresh read; the server never writes an old event's status or applies its amounts.
- Failed processing rolls back, is counted, and is set aside after five attempts. Nothing is retried financially. The worker drains on shutdown.
- Browser Origin and CSRF checks apply to browser routes only; they do not authenticate webhooks.

The inbox only accepts bounded, uncompressed UTF-8 JSON and rejects duplicate signature or Content-Type headers. Each accepted delivery also gets its own encrypted receipt, with a fresh request ID in the encryption binding. JSON property order can differ between replays, so compare event identity only after verifying each body's HMAC.

## Retention

Observations are stored in `webhook_observations`, and each delivery in `webhook_receipts` with a seven-day expiry. Apply the migrations with `npm run db:migrate` before enabling the route. `npm run db:cleanup` removes expired observations and receipts and processed inbox entries older than seven days. No scheduled cleanup is included; a deployment needs its own retention, access and cleanup policy.

An audit can verify a stored original request at its recorded receipt time. Live ingress always enforces the normal current-time window, and missing originals are never reconstructed or re-signed. The Console replays only failed or dead-letter deliveries, so a repeatable delivery test needs a real transport fault after the app commits, not a forged event.

## Known Gaps

Token events declare `customer_token_id` optional, but the operation read needs both the token and operation IDs. Events without a token ID stay stored and unprocessed. Check the event guarantees in your XKOVA version before relying on this path.

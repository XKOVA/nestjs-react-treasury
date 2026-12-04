# Troubleshooting

Only share sanitized status codes, error codes and request IDs in reports. Never include keys, tokens, cookies or request bodies.

## Contents

- [Local Setup](#local-setup)
- [Sign-In and Sessions](#sign-in-and-sessions)
- [Requests and Outcomes](#requests-and-outcomes)
- [Server Errors](#server-errors)

## Local Setup

- **Certificate warning:** the localhost certificate is self-signed. Accept it locally or supply your own trusted files. The system trust store is not changed.
- **Port 3445 in use:** do not stop the other process. Stop your own starter, or set matching `PORT` and `APP_ORIGIN`. Tests refuse to reuse an existing server.
- **Preview refuses provider or XKOVA settings:** start it from a clean environment. No `.env` file is needed.
- **Sandbox fails at startup:** check the settings in [workforce integration](workforce-integration.md), including `XKOVA_API_URL` against the allowlist, the migrated database and a free HTTPS port. There is no fallback to the preview.
- **Docker unavailable:** the database tests did not run. The tools never manage your Docker app or other databases.

## Sign-In and Sessions

- **Sign-in works but nothing else does:** a provider sign-in alone grants no staff, wallet or signing access. The provider subject must be admitted to the staff application in the Console with roles and grants. See [Console setup](setup-xkova-console.md). Do not weaken the action policy to get further.
- **401 or 403:** in the preview, select the fixture role again. Refresh the page for a new CSRF token, use the exact origin and check the role and resource. A browser role or ID never grants access.
- **401 `SESSION_ENDED`:** XKOVA rejected the staff session (`workforce_auth_*`). The server marks the local session as ending, clears the cookie, and the UI returns to sign-in. Other upstream 401 responses pass through unchanged.
- **Session ended at its absolute limit:** after a refresh that does not extend the expiry, the SDK stores `refreshCeilingExpiresAt` and stops refreshing. When the session expires, the staff member signs in again. The session cookie never outlives the XKOVA expiry reported at sign-in.
- **Concurrent staff reads:** read-only requests for one staff session share a single in-flight SDK session check. Nothing is cached after it completes. Writes, fresh authorization grants and callbacks always run their own check. Lock waiters queue for up to 20 seconds.

## Requests and Outcomes

- **409 `IDEMPOTENCY_CONFLICT`:** XKOVA already holds the saved request key for different input. The saved request is stopped as `conflict` and never sent again. Review the vault proposals, then prepare a new request.
- **Unknown transfer draft:** after a lost response or timeout, **Recover Saved Draft** resends the same body with the same `Idempotency-Key`. XKOVA returns the existing draft instead of creating a second one and reserving another Safe nonce. Recovery is never automatic and applies only to drafts.
- **409 `SAFE_NONCE_BLOCKED`:** a lower Safe nonce is held by an unsigned tokenization operation or an unexecuted treasury transfer. Nothing was reserved. The response lists the blocking IDs and `unreservedSafeNonces`. Sign, execute or cancel them in nonce order, then start again.
- **Stale review:** the nonce, owner set or expiry changed. Collect a new review and new approvals; old signatures are never reused.
- **Unknown or pending:** refresh the existing operation. A timeout is not a failure. A preview restart clears fixtures but cannot resolve a real chain operation.
- **Missing receipt or balance:** approval or submission is not confirmation, and a failed, held or unknown operation cannot produce success.
- **"The connection ended before the result arrived":** the browser waits 60 seconds for a write and 20 seconds for a read; the SDK deadline is 55 seconds. After a lost write response, the UI rereads the saved request and workspace and shows the real state. It never resends the write.

## Server Errors

- **429:** wait for `Retry-After`. Rate limits are per process.
- **503 `LOCAL_STATE_BUSY`:** the starter's own database pool, record lock or statement limit timed out (`Retry-After: 2`). It says nothing about an XKOVA operation. Wait, refresh, then retry. The UI keeps rereading staff wallet readiness with backoff.
- **503 `UPSTREAM_UNAVAILABLE`:** XKOVA reported `service_unavailable`. A valid `Retry-After` is passed on, and status refresh waits for it. A vault balance outage alone shows as temporarily unavailable; proposals stay usable.
- **502:** another unverified error. Each failed request writes one JSON line to stderr (`request_failed`, or `callback_failed` for callbacks) with the method, route pattern, status, failure class, error class, safe code, upstream status and correlation ID, and request ID. Cookies, tokens, bodies and messages are not logged.

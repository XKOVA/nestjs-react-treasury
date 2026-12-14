# Changelog

## 0.1.0-preview.2 (December 13, 2026)

### Release Highlights

- Pin the server SDK to `0.1.0-alpha.24`. The alpha.24 change affects only member enrollment, which this starter does not use.
- Give the staff application key both the Staff Applications (`workforce_auth`) and Treasury (`treasury`) scopes, and register the staff application with the `treasury` product scope. XKOVA now refuses to register a staff application whose key lacks one of its product scopes, and a staff session receives only the product scopes that both the application and its key carry. The README, Console setup guide and workforce integration guide name each scope.

## 0.1.0-preview.1 (December 6, 2026)

### Release Highlights

- Pin the server SDK to `0.1.0-alpha.23`.
- Check the workforce application at startup and use the SDK’s typed Safe nonce details and queue read.
- Verify Auth0 workforce sign-in and the staff wallet and workspace reads in the public sandbox.

### Earlier Preview Changes

- Use Node.js 26.14.0 with its bundled npm 11.21.3 and Node.js 26 type definitions.
- Update `viem` to 2.58.10 for Safe typed-data digest checks. Override `ws` to 8.23.1 (GHSA-37g9-w4hg-h9qr, reached through `viem`); `npm audit` reports 0 vulnerabilities.
- Add a Bring Your Own Sign-On section to the README, a guide for other OIDC providers, and exact callback URLs in every provider guide. Rewrite the public docs in plain language.
- Add an `oidc` provider ID for staff sign-in with any other OpenID Connect provider, alongside `auth0` and `cognito`. The `oidc` ID is tested only with a simulated provider.

- Update dependencies to the latest release in their current major version, including NestJS 12.6.3, Vite 8.4.1, Playwright 1.65.2, openid-client 6.9.1 and jose 6.2.19. TypeScript stays on 5.9.3.
- Update the CI actions to `actions/checkout` 7.0.1 and `actions/setup-node` 7.1.0, pinned by commit.
- Pin public server SDK `0.1.0-alpha.19`. Treasury transfer drafts reuse their durable per-work `Idempotency-Key`; an explicit **Recover Saved Draft** replays an unresolved draft with the same key so XKOVA returns the existing draft instead of reserving another Safe nonce. `idempotency_conflict` stops the saved request with a clear `conflict` state.
- Map `tokenization_safe_nonce_blocked` and `treasury_transfer_nonce_blocked` to 409 `SAFE_NONCE_BLOCKED` with a bounded blocker list (operations, transfers, `unreservedSafeNonces`); no automatic retry. Unexecuted proposals now say they hold a Safe nonce and block tokenization builds on that Safe.
- Workforce sessions follow the alpha.19 defaults: inspection outside the store lock with single-flight and a persisted `refreshCeilingExpiresAt`; tests cover the ceiling, terminal refresh refusal and encrypted-store persistence.
- Console setup documents the required staff approval passkey. Opt-in presentations and step plans are not adopted.
- Replace em dashes in docs and UI strings with plain punctuation.
- Add explicit `XKOVA_ALLOWED_API_ORIGINS` and `XKOVA_SIGNING_ORIGIN` server settings for another XKOVA installation; the browser reads the validated signing origin from the runtime endpoint.
- Move internal planning records out of the public starter.

- Pin public server SDK alpha.8 and add an unmounted workforce BFF composition with verified subject/registration binding, encrypted stores, explicit resource reads and real PostgreSQL recovery tests. Live setup/signing remain incomplete.
- Preserve complete OIDC callbacks including RFC 9207 issuer/state validation; retain only verified standard assurance metadata.

- Add exact-pinned TourKit React 0.2.0 full-process guides with state-aware chapters, explicit action handoffs, pause/resume/end, native-modal focus and complete guided browser journeys.

- Add viewport toasts for requests, errors, refreshes and result changes, including inside modals; add safe detail dialogs and keep input/role scope intact.

- Pin server SDK alpha.7 in the API workspace and lockfile.

- Move continuation after the workspace/review, keep progress above it, and explain the demo/roles/key concepts in a sidebar guide that collapses on phones.

- Use Title Case for headings/actions; fix saved-record and recommended-role hover colors, add pressed/disabled/focus palettes, clearer field borders and semantic confirmation/status colors, with rendered contrast regressions.

- Add a guided preview, explanatory role cards and role switching, exact-amount feedback, status explanations, optional technical/scenario details and keyboard-friendly dialogs; expand browser regressions.

- Add standalone team treasury preview: Frozen proposal → one simulated owner stays pending → second distinct owner → pending submission → fixture outcome.
- Add scoped roles/cookies, strict schemas, immutable intents, exact amounts, idempotency and explicit unresolved states.
- Add encrypted PostgreSQL/inbox foundations, signed OIDC doubles, HTTP tests, Chromium/axe journeys, no-secret CI and independent extraction checks.
- Document SDK limitations, Console, provider and signer prerequisites, and the checks still to run against live services. Production use is not supported.

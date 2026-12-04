# Optional Live Testing

Public contributor and fork tests are credential-free. Live checks against a real XKOVA sandbox and identity provider are optional, change-based checks you run with your own accounts. They are not part of CI. Run the affected checks when a change may touch provider setup, SDK/API contracts, sessions, authority, persistence, signing or product behavior.

## What To Verify

1. **Sign-in:** real Auth0 or Cognito login and callback, exact issuer, subject, tenant and application binding, session refresh and expiry, logout and protected denial afterward. Provider login alone is not enough.
2. **Refusals:** wrong identity, role, resource and replayed callbacks or grants are refused.
3. **Happy path:** workforce sign-in with exact roles and vault scope, then create or select an authorized Safe (creation needs normal Console assignment and a new login), verified funding, a frozen transfer, an independent owner quorum, submission, a successful chain receipt and the indexed balance and transfer state.
4. **Other capabilities:** creation and request receipts, signer and threshold changes, revenue designation and configuration proposals each need their own targeted check. Selecting an existing vault does not prove creation. One staff identity cannot supply two owner signatures.
5. **Outcomes:** assert authoritative API state, genuine signatures, a successful transaction receipt and indexed state. A pending acknowledgment or a synthetic preview screenshot is not a result.

## Procedure

1. Record the commit, lockfile, runtime and SDK versions.
2. Use a dedicated sandbox workspace and test identities. Keep real customer and personal accounts out of it.
3. Follow [Console setup](setup-xkova-console.md), the [Auth0](providers/auth0.md) or [Cognito](providers/cognito.md) recipe, [workforce integration](workforce-integration.md) and [configuration](configuration.md).
4. Run the ordinary tests first, then start the sandbox with `npm run start:sandbox`.
5. Use isolated browser contexts and genuine hosted login. Exercise other-actor denial, refresh, reload and logout.
6. Complete the happy path and the targeted checks. Reconcile any unknown operation before another mutation. Never fill a live failure with preview fixtures.
7. Repeat with the other provider using its own registration and configuration. Never copy sessions, proofs or operations between environments.

## Evidence

Keep credentials, screenshots and logs from live runs outside this repository with owner-only permissions. Mask inputs and identifying text, omit one-time codes, recovery codes and passkey enrollment screens, and disable traces and video around authentication. Record pass, fail, blocked or not run for each capability separately: login, wallet access, fresh authorization, signing and settlement are distinct. Virtual WebAuthn does not certify physical-device behavior.

XKOVA Hosted Auth, other bank identity providers and embedded banking-platform integrations are out of scope for this starter.

# Optional Live Testing

Contributor and fork tests need no credentials. Live checks against a real XKOVA sandbox and identity provider are optional, and you run them with your own accounts. They are not part of CI. Run the affected checks when a change touches provider setup, SDK or API contracts, sessions, authority, persistence, signing or product behavior.

## What to Check

1. **Sign-in:** real Auth0, Cognito or other OIDC sign-in and callback; exact issuer, subject, tenant and application binding; session refresh and expiry; sign-out, and access refused afterward. A provider sign-in alone is not enough.
2. **Refusals:** the wrong identity, role or resource is refused, and replayed callbacks or grants are refused.
3. **Transfer journey:** staff sign-in with the expected roles and vaults, a funded Safe, a transfer draft, signatures from separate owners, execution, a successful chain receipt and the indexed balance and transfer state.
4. **Other features:** creation and resource requests, signer and threshold changes, revenue designation and configuration proposals each need their own check. Selecting an existing vault does not test creation. One staff identity cannot supply two owner signatures.
5. **Outcomes:** check XKOVA's reported state, real signatures, a successful transaction receipt and indexed state. A pending acknowledgment or a preview screenshot is not a result.

## Procedure

1. Record the commit, lockfile, runtime and SDK versions.
2. Use a dedicated sandbox workspace and test identities. Keep real customer and personal accounts out of it.
3. Follow [Console setup](setup-xkova-console.md), the [Auth0](providers/auth0.md), [Amazon Cognito](providers/cognito.md) or [other OIDC](providers/oidc.md) guide, [workforce integration](workforce-integration.md) and [configuration](configuration.md).
4. Run the ordinary tests, then start the sandbox with `npm run start:sandbox`.
5. Use separate browser profiles and the provider's real sign-in pages. Check other-staff denial, refresh, reload and sign-out.
6. Complete the transfer journey and the feature checks. Resolve any unknown operation before another request. Never fill a failed live step with preview data.
7. Repeat with each other provider, using its own registration and configuration. Never copy sessions, tokens or operations between environments.

## Records

Keep credentials, screenshots and logs from live runs outside this repository, readable only by you. Mask inputs and identifying text, leave out one-time codes, recovery codes and passkey enrollment screens, and turn off traces and video around sign-in. Record pass, fail, blocked or not run separately for sign-in, wallet access, fresh authorization, signing and settlement. A virtual passkey does not show how a physical device behaves.

XKOVA Hosted Auth, bank identity providers and embedded banking-platform integrations are out of scope for this starter.

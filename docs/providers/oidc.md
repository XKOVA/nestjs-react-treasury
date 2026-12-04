# Other OIDC Providers for Treasury Staff

This guide lists what the Treasury workforce sandbox requires from an OpenID Connect provider other than Auth0 or Amazon Cognito, for example Okta or Microsoft Entra ID. Each requirement below is enforced by the starter code in `apps/api/src/auth/oidc.ts`, `apps/api/src/auth/workforce.ts` and `apps/api/src/sandbox/`.

Status: Tested with Auth0 and Amazon Cognito. The `oidc` provider ID is covered by automated tests with a simulated provider only. Okta, Microsoft Entra ID and other real providers are not tested.

## Contents

- [Provider ID in the Configuration](#provider-id-in-the-configuration)
- [Client and Flow](#client-and-flow)
- [Issuer, Discovery and Keys](#issuer-discovery-and-keys)
- [ID Token Checks](#id-token-checks)
- [Callback URLs](#callback-urls)
- [Sign-In Requirements](#sign-in-requirements)
- [Fresh Authorization Requirements](#fresh-authorization-requirements)
- [Register in XKOVA](#register-in-xkova)

## Provider ID in the Configuration

The `provider` field in the private workforce configuration file accepts one of these IDs:

- `auth0` for Auth0.
- `cognito` for Amazon Cognito.
- `oidc` for any other OpenID Connect provider, such as Okta or Microsoft Entra ID.

Use `oidc` for your provider. The ID sets the shared callback path and the label on the sign-in button. The sign-in and token checks below are the same for every ID. The only provider-specific option is `actionConnection`, which applies to Auth0 and is refused for `oidc`.

The sign-in button for `oidc` reads **Continue With Single Sign-On**. To show your provider's name instead, change `providerLabel` in `apps/web/src/sandbox/App.tsx`.

## Client and Flow

| Requirement         | What the code does                                                                       |
| ------------------- | ---------------------------------------------------------------------------------------- |
| Client type         | Confidential web client with a client secret, kept on the starter server                 |
| Token endpoint auth | Sends the client secret in the request body (`client_secret_post`)                       |
| Grant               | Authorization code (`response_type=code`)                                                |
| PKCE                | S256 challenge on every request (`code_challenge_method=S256`)                           |
| Scopes              | `openid email profile`                                                                   |
| State and nonce     | Sends both; the callback must return the same `state`, and the ID token the same `nonce` |
| HTTPS               | Issuer and callback URLs must use HTTPS                                                  |

If the provider returns the RFC 9207 `iss` parameter on the callback, the starter validates it.

## Issuer, Discovery and Keys

- The starter loads `ISSUER/.well-known/openid-configuration`. The discovered `issuer` must equal the configured `issuer` exactly, including any trailing slash.
- The discovered `jwks_uri` must use HTTPS, be on the same origin as the issuer and equal the configured `jwksUri`. Providers that host keys on a different origin are refused.
- The authorization endpoint registered in XKOVA must match the discovered endpoint and have no query string or fragment.
- Discovery and key requests time out after 10 seconds.

## ID Token Checks

| Claim or property | Requirement                                                                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Signature         | RS256, verified with the provider's JWKS                                                                                                                       |
| `iss`             | Equals the configured issuer                                                                                                                                   |
| `aud`             | Contains the client ID                                                                                                                                         |
| `azp`             | If present, equals the client ID; required when `aud` has more than one value                                                                                  |
| `sub`             | Present, at most 255 characters; this is the subject you admit in XKOVA                                                                                        |
| `nonce`           | Equals the nonce sent with the request                                                                                                                         |
| `exp`, `iat`      | Present; the token is at most 300 seconds old at sign-in, or no older than the policy's maximum age for fresh authorization, with 5 seconds of clock tolerance |
| `token_use`       | If present, equals `id`                                                                                                                                        |
| `acr`, `amr`      | If present, `acr` is a string and `amr` is an array of strings                                                                                                 |

## Callback URLs

The server builds callback URLs from `APP_ORIGIN` and `callbackMode`. The examples use `APP_ORIGIN=https://localhost:5445`.

| `callbackMode`        | Sign-in callback                                      | Fresh authorization callback                           |
| --------------------- | ----------------------------------------------------- | ------------------------------------------------------ |
| `dedicated` (default) | `https://localhost:5445/api/workforce/login/callback` | `https://localhost:5445/api/workforce/action/callback` |
| `shared`              | `https://localhost:5445/api/auth/oidc/callback`       | `https://localhost:5445/api/auth/oidc/callback`        |

The dedicated paths are the same for every provider ID. In shared mode, the path holds the configured `provider` value; for Auth0 or Cognito it is `auth0` or `cognito` instead of `oidc`. Register the exact URLs with your provider and in XKOVA. The starter does not redirect to the provider's logout endpoint.

## Sign-In Requirements

- The starter sends `max_age=300` with every sign-in request. The ID token must include `auth_time`, no more than 300 seconds old.
- The XKOVA staff application must use a login maximum age of 300 seconds and no required login ACR values. The starter refuses to start a sign-in otherwise.

## Fresh Authorization Requirements

Saved actions that need authorization, such as wallet setup and signature submission, need a fresh provider sign-in that meets the action policy registered in XKOVA.

- The starter sends `prompt=login` and `max_age=0`, plus `acr_values` when the policy names ACR values.
- The ID token's `auth_time` must be within the policy's maximum age, between 1 and 300 seconds.
- If the policy requires ACR values, the signed `acr` claim must be one of them.
- The signed `amr` claim must contain every method the policy requires.
- The policy must require at least one ACR or AMR value, so the provider must issue a signed `acr` or `amr` claim that reflects the actual sign-in method.

Set the same values in the workforce configuration as `actionPolicy` (`requiredAcrValues`, `requiredAmrValues`, `maxAuthAgeSeconds`, `qualificationReference`). Without `actionPolicy`, fresh authorization is refused.

Needs verification: whether your provider honors `prompt=login` and `max_age=0`, and which `acr` and `amr` values it issues for each sign-in method. Check the actual ID tokens before relying on them.

## Register in XKOVA

Follow the [Console setup guide](../setup-xkova-console.md): register the issuer, client ID, JWKS URL, authorization endpoint, origin and callback URLs in **Settings → Staff Applications**, then admit each provider `sub` as a staff member with the roles and vaults it needs. The [workforce integration guide](../workforce-integration.md) covers the rest of the configuration.

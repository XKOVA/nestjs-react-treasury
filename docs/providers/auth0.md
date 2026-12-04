# Auth0 configuration for Treasury

Use your own provider application, test identities, and XKOVA sandbox.
The starter handles the confidential code exchange server-side. Wallet setup
and signing take place on XKOVA-hosted surfaces.

## Configure the provider

1. Create a **Regular Web Application** in your Auth0 tenant. Assign your
   intended database connection or identity provider to the application.
2. In the application settings, allow the exact callbacks below. Use the
   Authorization Code grant with S256 PKCE and request `openid email profile`.
   Configure token endpoint authentication as **Client Secret Post** and
   use RS256 for ID tokens. Keep the client secret on the starter server.
3. Use the exact issuer returned by OIDC discovery, including the trailing
   slash. For example, with `https://YOUR_TENANT.auth0.com/`, discovery is at
   `https://YOUR_TENANT.auth0.com/.well-known/openid-configuration`.
   Copy its `jwks_uri` and use the application client ID as the audience.

| Purpose                                       | Exact sandbox URL                                      |
| --------------------------------------------- | ------------------------------------------------------ |
| Sign-in callback                              | `https://localhost:5445/api/workforce/login/callback`  |
| Fresh authorization callback                  | `https://localhost:5445/api/workforce/action/callback` |
| Browser origin                                | `https://localhost:5445`                               |
| Return after provider sign-out, if configured | `https://localhost:5445/`                              |

In the default mode, register both callbacks. To use one callback, set
`callbackMode: "shared"` in the server-only workforce record and register
`https://localhost:5445/api/auth/auth0/callback` for both purposes.

Use the exact scheme, hostname, port and path at both the provider and
XKOVA. If you change the local origin, update the registration and server
configuration together. [Auth0 application setup](https://auth0.com/docs/get-started/auth0-overview/create-applications).

## Configure XKOVA and the starter

Create an OIDC workforce application in **Settings → Staff Applications**
in your developer-owned XKOVA sandbox. Register the exact origin and
selected callbacks. Bind each admitted provider subject to the intended
active staff identity and assign the minimum grants on the resources it
will use. Copy the exact registration into the private
`WORKFORCE_CONFIG_FILE`, including tenant, workspace, application ID,
provider namespace and workforce selector. Use the dedicated sandbox API
principal in the integration guide. The current starter requires an empty
login ACR requirement and supports a separate fresh action policy.

Use separate admitted staff identities for the proposer and each required
Safe signer. Verify each signer's wallet and on-chain Safe ownership.

Follow the [sandbox integration guide](../workforce-integration.md) for the remaining
server variables, database migration, HTTPS and the launch command. Keep
real values in ignored owner-only files or a server secret store.

## Configure fresh authorization

When the XKOVA action policy requires the `phr` authentication method,
enable **New Universal Login**, **Identifier First**, and **Passkeys** on the
app's assigned database connection. New users need a supported enrollment
path and a passkey they can access from their browser. Verify that the
actual fresh sign-in returns the signed claims your policy requires. A
password sign-in can establish the app session and still be insufficient
for signing. [Auth0 passkey prerequisites](https://auth0.com/docs/authenticate/database-connections/passkeys/configure-passkey-policy).

In the workforce configuration, set `actionPolicy` to the registered
`requiredAcrValues`, `requiredAmrValues`, `maxAuthAgeSeconds` and real
`qualificationReference`. The sample configuration omits this policy,
so it can start without granting fresh action authority.

## Verify the full journey

Using ordinary browsers and the normal hosted provider screens, sign in separately as the proposer and each Safe owner, verify resource access, review the same transfer, reach the required signature quorum through hosted signing, confirm settlement and log out.
Check that an insufficient or cancelled verification preserves the saved
work and never launches a signing session. Record results by provider and
role. A successful sign-in covers only the sign-in step.

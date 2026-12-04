# Auth0 Setup for Treasury Staff

This guide connects an Auth0 application to the Treasury workforce sandbox. Staff sign in through Auth0. The starter server exchanges the code, verifies the ID token and opens an XKOVA staff session. Wallet setup and signing happen on the XKOVA-hosted signing page.

Status: Tested. Staff sign-in, fresh authorization and the transfer journey were tested with Auth0 against an XKOVA sandbox environment on Avalanche Fuji.

## Contents

- [Create the Auth0 Application](#create-the-auth0-application)
- [Callback URLs](#callback-urls)
- [Register the Staff Application in XKOVA](#register-the-staff-application-in-xkova)
- [Configure Fresh Authorization](#configure-fresh-authorization)
- [Check the Journey](#check-the-journey)

## Create the Auth0 Application

1. Create a **Regular Web Application** in your Auth0 tenant and enable the database connection or identity provider your staff use.
2. Enable the **Authorization Code** grant. The starter always sends an S256 PKCE challenge and requests `openid email profile`.
3. Set token endpoint authentication to **Client Secret Post** and keep RS256 as the ID token signing algorithm. The client secret stays on the starter server.
4. Note the issuer from OIDC discovery, including the trailing slash, for example `https://YOUR_TENANT.auth0.com/`. Discovery is at `https://YOUR_TENANT.auth0.com/.well-known/openid-configuration`. Copy its `jwks_uri`. The client ID is the ID token audience.

Reference: [Auth0 application setup](https://auth0.com/docs/get-started/auth0-overview/create-applications)

## Callback URLs

The server builds callback URLs from `APP_ORIGIN` and the `callbackMode` setting in the private workforce configuration file. The examples use `APP_ORIGIN=https://localhost:5445`.

| `callbackMode`        | Sign-in callback                                      | Fresh authorization callback                           |
| --------------------- | ----------------------------------------------------- | ------------------------------------------------------ |
| `dedicated` (default) | `https://localhost:5445/api/workforce/login/callback` | `https://localhost:5445/api/workforce/action/callback` |
| `shared`              | `https://localhost:5445/api/auth/auth0/callback`      | `https://localhost:5445/api/auth/auth0/callback`       |

Add the callback URLs for your mode to **Allowed Callback URLs**. Use the exact scheme, host, port and path, and register the same URLs in XKOVA. If you change the origin, update Auth0, XKOVA and the starter configuration together.

The starter does not redirect to Auth0's logout endpoint. Sign-out ends the starter session and the XKOVA staff session, so no logout URL is required.

## Register the Staff Application in XKOVA

In your XKOVA sandbox workspace, open **Settings → Staff Applications** and create an OIDC staff application. Register the issuer, client ID, JWKS URL, authorization endpoint, the origin `https://localhost:5445` and the callback URLs for your mode.

Bind each Auth0 user ID (`sub`) that should have access to an active staff member, and grant only the roles and vaults that person needs. Use a separate staff identity for the proposer and for each Safe owner, and confirm each owner's wallet is an owner of the Safe.

Copy the registration readback into the private workforce configuration file with `"provider": "auth0"`. The [Console setup guide](../setup-xkova-console.md) and the [workforce integration guide](../workforce-integration.md) cover the API key, database, environment and start command.

## Configure Fresh Authorization

Saved actions that need authorization, such as wallet setup and signature submission, need a fresh Auth0 sign-in that meets the action policy registered in XKOVA. For that request the starter sends `prompt=login`, `max_age=0` and, when the policy names ACR values, `acr_values`. It then checks the signed ID token:

- `auth_time` is within the policy's maximum age (1 to 300 seconds).
- `acr`, if the policy requires one, is one of the required values.
- `amr` contains every method the policy requires.
- `nonce` matches the request.

Set the policy in the workforce configuration as `actionPolicy` with `requiredAcrValues`, `requiredAmrValues`, `maxAuthAgeSeconds` and `qualificationReference`, matching the XKOVA registration exactly. The example configuration leaves out `actionPolicy`, so fresh authorization is refused until you add it.

If the policy requires the passkey method `phr`, enable **New Universal Login**, **Identifier First** and **Passkeys** on the database connection, and make sure each signer has a passkey. A password sign-in can open a session but does not satisfy a `phr` requirement.

To send fresh sign-ins to a specific Auth0 connection, set `actionConnection` to that connection name. The starter then adds `connection` to the fresh authorization request. This setting is accepted only for Auth0.

Reference: [Auth0 passkey policy](https://auth0.com/docs/authenticate/database-connections/passkeys/configure-passkey-policy)

## Check the Journey

With separate browser profiles, sign in as the proposer and each Safe owner. Confirm each person sees only their granted vaults, review the same transfer, collect the required owner signatures on the hosted signing page, execute after quorum, confirm settlement and sign out.

Also check that a cancelled or insufficient fresh sign-in keeps the saved work and does not open a signing session. Record results per provider and role: a successful sign-in shows only that sign-in works.

# Amazon Cognito Setup for Treasury Staff

This guide connects an Amazon Cognito user pool to the Treasury workforce sandbox. Staff sign in through Cognito managed login. The starter server exchanges the code, verifies the ID token and opens an XKOVA staff session. Wallet setup and signing happen on the XKOVA-hosted signing page.

Status: Tested. Staff sign-in, fresh authorization and the transfer journey were tested with Amazon Cognito against an XKOVA sandbox environment on Avalanche Fuji.

## Contents

- [Create the User Pool and App Client](#create-the-user-pool-and-app-client)
- [Callback URLs](#callback-urls)
- [Register the Staff Application in XKOVA](#register-the-staff-application-in-xkova)
- [Configure Fresh Authorization](#configure-fresh-authorization)
- [Check the Journey](#check-the-journey)

## Create the User Pool and App Client

1. Create or select a Cognito user pool. Set up its domain and **managed login**, on a feature plan that supports the sign-in and fresh authorization factors you need.
2. Create a confidential app client with a client secret. Enable the identity provider your staff use, the **Authorization code grant** and the `openid`, `email` and `profile` scopes. The starter always sends an S256 PKCE challenge and sends the client secret to the token endpoint from its server.
3. Note the user pool issuer, `https://cognito-idp.REGION.amazonaws.com/USER_POOL_ID`, and the `jwks_uri` from its discovery document. The app client ID is the ID token audience. The managed login domain hosts the sign-in pages and OAuth endpoints.

References: [Cognito managed login](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-managed-login.html), [authorization endpoint](https://docs.aws.amazon.com/cognito/latest/developerguide/authorization-endpoint.html)

## Callback URLs

The server builds callback URLs from `APP_ORIGIN` and the `callbackMode` setting in the private workforce configuration file. The examples use `APP_ORIGIN=https://localhost:5445`.

| `callbackMode`        | Sign-in callback                                      | Fresh authorization callback                           |
| --------------------- | ----------------------------------------------------- | ------------------------------------------------------ |
| `dedicated` (default) | `https://localhost:5445/api/workforce/login/callback` | `https://localhost:5445/api/workforce/action/callback` |
| `shared`              | `https://localhost:5445/api/auth/cognito/callback`    | `https://localhost:5445/api/auth/cognito/callback`     |

Add the callback URLs for your mode to the app client's allowed callback URLs. Use the exact scheme, host, port and path, and register the same URLs in XKOVA. If you change the origin, update Cognito, XKOVA and the starter configuration together.

The starter does not redirect to Cognito's logout endpoint. Sign-out ends the starter session and the XKOVA staff session, so no sign-out URL is required.

## Register the Staff Application in XKOVA

In your XKOVA sandbox workspace, open **Settings → Staff Applications** and create an OIDC staff application. Register the issuer, client ID, JWKS URL, authorization endpoint, the origin `https://localhost:5445` and the callback URLs for your mode.

Bind each Cognito user `sub` that should have access to an active staff member, and grant only the roles and vaults that person needs. Use a separate staff identity for the proposer and for each Safe owner, and confirm each owner's wallet is an owner of the Safe.

Copy the registration readback into the private workforce configuration file with `"provider": "cognito"`. The [Console setup guide](../setup-xkova-console.md) and the [workforce integration guide](../workforce-integration.md) cover the API key, database, environment and start command.

## Configure Fresh Authorization

Saved actions that need authorization, such as wallet setup and signature submission, need a fresh Cognito sign-in that meets the action policy registered in XKOVA. For that request the starter sends `prompt=login`, `max_age=0` and, when the policy names ACR values, `acr_values`. It then checks the signed ID token:

- `auth_time` is within the policy's maximum age (1 to 300 seconds).
- `acr`, if the policy requires one, is one of the required values.
- `amr` contains every method the policy requires.
- `nonce` matches the request, and `token_use`, if present, is `id`.

Set the policy in the workforce configuration as `actionPolicy` with `requiredAcrValues`, `requiredAmrValues`, `maxAuthAgeSeconds` and `qualificationReference`, matching the XKOVA registration exactly. The example configuration leaves out `actionPolicy`, so fresh authorization is refused until you add it.

Use claims your pool and client actually issue. AWS documents password plus TOTP as `urn:cognito:loa:4`. The level `urn:cognito:loa:3` can cover methods other than a passkey, so also require the method in `requiredAmrValues` when the policy needs a specific factor.

Reference: [Cognito step-up authentication](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-step-up-authentication.html)

## Check the Journey

With separate browser profiles, sign in as the proposer and each Safe owner. Confirm each person sees only their granted vaults, review the same transfer, collect the required owner signatures on the hosted signing page, execute after quorum, confirm settlement and sign out.

Also check that a cancelled or insufficient fresh sign-in keeps the saved work and does not open a signing session. Record results per provider and role: a successful sign-in shows only that sign-in works.

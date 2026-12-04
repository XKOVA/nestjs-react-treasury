# Configuration and recovery

No `.env` loading. Vite uses `envDir: false` and no `VITE_*` settings. The preview defaults to `APP_MODE=preview`, `APP_ORIGIN=https://localhost:3445`, `PORT=3445`. Origin must be exact HTTPS without path/query/fragment. Preview refuses any exported `XKOVA_*`, `OIDC_*`, `AUTH0_*` or `COGNITO_*` value. The separate `npm run start:sandbox` entry requires explicit private [workforce configuration](workforce-integration.md) and fails closed on missing settings; production modes, non-sandbox XKOVA URLs and live API keys are rejected.

## Workforce Sandbox Server Settings

The full list and field map are in [workforce integration](workforce-integration.md). The XKOVA origin settings are:

| Variable                               | Purpose                                                                                                                                                                                               |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `XKOVA_API_URL`                        | Exact XKOVA API origin. Default allowlist: `https://sandbox-api.xkova.com` only.                                                                                                                      |
| `XKOVA_ALLOWED_API_ORIGINS` (optional) | For another XKOVA installation your XKOVA contact gives you. Comma-separated exact `https://` origins (no path, trailing slash, wildcard or IP literal) added to the allowlist. Validated at startup. |
| `XKOVA_SIGNING_ORIGIN` (optional)      | For another XKOVA installation your XKOVA contact gives you. Exact `https://` origin of the hosted signing page. Default `https://sign.xkova.com`. The browser receives it from the runtime endpoint. |

Never put provisioning, management or cloud credentials in application runtime or the browser.

`npm run cert` creates owner-only `.local/tls/` files, a 30-day localhost certificate and key. Existing files are preserved and no system trust store is changed. Renew only your own generated files while your own starter is stopped, or use a developer-owned trusted localhost certificate.

Optional persistent foundation tools:

```sh
docker compose up -d postgres
DATABASE_URL=postgresql://starter:local-development-only@127.0.0.1:55435/starter npm run db:migrate
DATABASE_URL=postgresql://starter:local-development-only@127.0.0.1:55435/starter npm run db:cleanup
```

The shown password is a public development fixture, bound to loopback. Automated `test:db` instead creates a uniquely named temporary Docker container/random credential and stops only its own container. Never point tooling at unrelated infrastructure. PostgreSQL 17.11 is digest-pinned for arm64/amd64; schema migrations are versioned/serialized. Cleanup removes expired helper rows and processed events older than seven days; pending jobs remain. Cipher rotation primitives are tested, but an operational key rotation CLI, backups/restores and live deployment recovery are not implemented.

Preview product state is ephemeral and resets on restart, including any unresolved holds/operations. Browser/session expiry or restart requires selecting a synthetic actor again. A live implementation needs durable product idempotency/reviews, verified staff/member authority, genuine signatures, production request signing, key management, distributed rate limits, bounded failed jobs, monitoring, recovery/backup. No production or hosted sandbox deployment is certified.

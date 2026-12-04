# Configuration

The starter reads configuration only from the process environment and, for the workforce sandbox, one private JSON file. It does not load `.env` files, and the Vite build uses no `VITE_*` settings.

## Preview Settings

The preview defaults to `APP_MODE=preview`, `APP_ORIGIN=https://localhost:3445` and `PORT=3445`. The origin must be an exact HTTPS origin with no path, query or fragment. The preview refuses to start if any `XKOVA_*`, `OIDC_*`, `AUTH0_*` or `COGNITO_*` variable is set.

## Workforce Sandbox Settings

`npm run start:sandbox` needs the private [workforce configuration](workforce-integration.md) and stops if a setting is missing. It refuses production modes, API URLs outside the allowlist and live API keys. The XKOVA origin settings are:

| Variable                               | Purpose                                                                                                                                                                |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `XKOVA_API_URL`                        | XKOVA API origin. The default allowlist contains only `https://sandbox-api.xkova.com`.                                                                                 |
| `XKOVA_ALLOWED_API_ORIGINS` (optional) | For another XKOVA installation: comma-separated `https://` origins with no path, trailing slash, wildcard or IP address, added to the allowlist. Validated at startup. |
| `XKOVA_SIGNING_ORIGIN` (optional)      | For another XKOVA installation: the `https://` origin of the hosted signing page. Default `https://sign.xkova.com`. The browser receives it from the runtime endpoint. |

Keep provisioning, management and cloud credentials out of the application runtime and the browser.

## Local Certificate

`npm run cert` creates `.local/tls/` with a 30-day localhost certificate and key, readable only by you. Existing files are kept and the system trust store is not changed. Renew your generated files while the starter is stopped, or use your own trusted localhost certificate.

## Local Database

```sh
docker compose up -d postgres
DATABASE_URL=postgresql://starter:local-development-only@127.0.0.1:55435/starter npm run db:migrate
DATABASE_URL=postgresql://starter:local-development-only@127.0.0.1:55435/starter npm run db:cleanup
```

The password shown is a public development value, and the database listens only on loopback. `npm run test:db` creates its own temporary container with a random password and stops only that container. PostgreSQL 17.11 is pinned by digest for arm64 and amd64, and migrations are versioned.

`npm run db:cleanup` removes expired helper rows and processed events older than seven days; pending jobs remain. Key rotation is supported by the record cipher and tested, but there is no rotation command, backup or restore tooling.

## Recovery and Production

Preview state is in memory and resets on restart, including unresolved operations. After a browser session expires or the server restarts, select a synthetic role again.

Production use is not supported. A production deployment would need, among other things, durable operation records, verified staff authority, key management, distributed rate limits, monitoring, backups and recovery procedures.

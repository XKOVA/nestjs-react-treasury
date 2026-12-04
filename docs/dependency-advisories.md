# Dependency Advisories

The root `package.json` overrides `ws` to `8.23.0` for [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) (memory exhaustion through unbounded automatic pong responses, affecting 8.0.0 to 8.22.2). `ws` is reached through the exact `viem` pin and `isows`. The API uses `viem` only for local Safe typed-data hashing and opens no WebSocket transport. Remove the override once a `viem` release that depends on a fixed `ws` is adopted.

Check the current lockfile without changing dependencies:

```sh
npm audit --json --ignore-scripts --package-lock-only --registry=https://registry.npmjs.org
```

Results change as advisories are published. Record the lockfile and observation time with any finding. Passing tests does not clear an advisory review.

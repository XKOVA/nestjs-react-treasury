# Dependency Advisories

The root `package.json` overrides `ws` to `8.23.1`. This includes the fix for [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr), a memory exhaustion issue in releases through 8.22.2. The API uses `viem@2.58.10` only to hash Safe typed data locally. It opens no WebSocket transport.

Check the current lockfile without changing dependencies:

```sh
npm audit --json --ignore-scripts --package-lock-only --registry=https://registry.npmjs.org
```

Results change as advisories are published. Record the lockfile and observation time with any finding. Passing tests does not clear an advisory review.

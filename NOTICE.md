# License and dependency attribution

This starter uses Apache-2.0, matching the exact license text distributed with public `@xkova/sdk@0.1.0-alpha.19`. See [LICENSE](LICENSE). No private XKOVA implementation is copied here.

Direct dependencies include Apache-2.0 XKOVA SDK, TypeScript and Playwright, and MIT-licensed NestJS/React/Vite/Zod/pg/openid-client/Helmet and associated tooling. Exact transitive versions and declared licenses are recorded in `package-lock.json`. `npm run sbom` generates a CycloneDX inventory.

The frontend build emits `BROWSER_DEPENDENCY_INVENTORY.json` and `THIRD_PARTY_NOTICES.txt` from the compiled browser modules. The starter uses XKOVA APIs and opens XKOVA-hosted wallet and signing pages. The browser bundle contains no wallet vendor SDK.

Sonner is pinned to `2.0.8` (MIT, copyright 2023 Emil Kowalski). Its shipped license is retained in the generated browser notices. The build uses Sonner’s published external stylesheet; the local Vite helper removes only its redundant JavaScript CSS injection so the existing Content Security Policy stays intact.

`npm run licenses` checks the declared license of every locked entry; see [dependency licenses](docs/dependency-licenses.md). The generated browser notices carry the licenses for the shipped modules.

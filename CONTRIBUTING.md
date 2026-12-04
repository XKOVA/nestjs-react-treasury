# Contributing

Read [AGENTS](AGENTS.md) for commands, the file map and the invariants every change must keep. No accounts, cloud credentials or live services are needed for ordinary development.

## Workflow

1. Make a focused change with meaningful tests and JSDoc for exported functions and non-obvious invariants.
2. Run `npm run check` and `npm test`. Run `npm run test:db` for persistence, workforce or webhook changes, `npm run build && npm run test:e2e` for UI changes, and `npm run test:standalone` after packaging changes.
3. Update the affected documentation in the same change.

For a new preview display field, update `packages/contracts/src/index.ts`, the scoped projection in `apps/api/src/vaults/treasury.service.ts` and its UI in `apps/web/src/app/App.tsx`, and add a test proving the wrong actor still cannot see or change it. Never turn a fixture-only method into an undocumented SDK call.

SDK upgrades are compatibility changes: review the published types and changelog, update [SDK usage](docs/sdk-usage.md) and [compatibility](docs/compatibility.md), and rerun the affected tests. Consider the [optional live checks](docs/optional-live-testing.md) for changes to authentication, signing or product flows.

Report security issues privately as described in [SECURITY](SECURITY.md). Maintainer: XKOVA Developer Experience.

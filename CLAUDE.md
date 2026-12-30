# Trade Republic Importer Addon

Wealthfolio addon that maps Trade Republic CSV exports to Wealthfolio activities. The core logic lives entirely in `src/transform.ts`; the React pages are thin wrappers that call the SDK.

## Quick Start (Claude Code Contributors)

```bash
pnpm install              # Install dependencies
pnpm test:watch           # Run tests in watch mode while developing
pnpm type-check           # Check TypeScript types
pnpm build                # Build to dist/addon.js
pnpm bundle               # Build + create ZIP for local Wealthfolio installation testing
```

All business logic is in `src/transform.ts` — tests live in `src/transform.test.ts` with CSV fixtures in `src/__fixtures__/`. Start there to understand how transactions are mapped.

## Stack

- **Runtime / package manager**: Node 24, pnpm 11 (versions pinned in `.tool-versions`)
- **Build**: Vite 8 — outputs a single `dist/addon.js` (ES module, no zip)
- **Tests**: Vitest 5 — unit tests in `src/transform.test.ts` + CSV fixture in `src/__fixtures__/`
- **Type checking**: `tsc --noEmit`

## Key files

| File | Purpose |
|---|---|
| `src/transform.ts` | Pure CSV-row → ActivityImport mapping; all business logic |
| `src/transform.test.ts` | Full test suite for transform (unit + fixture integration) |
| `src/__fixtures__/tr-sample.csv` | 14-row fixture covering most supported transaction types (e.g. SELL is only covered by unit tests) |
| `manifest.json` | Addon metadata; `version` here drives the release tag |
| `src/addon.tsx` | Entry point — registers pages and sidebar item via addon-sdk |

## Commands

```bash
pnpm install          # install deps
pnpm type-check       # tsc --noEmit
pnpm test             # vitest run (once)
pnpm test:watch       # vitest (watch mode)
pnpm build            # vite build → dist/addon.js
pnpm bundle           # build + zip → dist/trade-republic-importer-addon.zip (for local install testing)
pnpm dev              # vite build --watch
```

## Releasing

The release workflow never bumps the version itself — it only creates a GitHub release when `manifest.json`'s version has no matching git tag yet, so a merge to `main` without a version bump runs CI but publishes nothing. This is the deliberate gate for "only release on real changes": whenever a change to this addon touches actual logic (anything under `src/`, `manifest.json` permissions/metadata, transaction-mapping behavior, etc.) rather than just docs/CI/README, **proactively propose a semver bump** (patch/minor/major, with reasoning) before merging — don't wait to be asked. Docs-only or pipeline-only changes should merge without a bump.

Once a bump is agreed, apply it by bumping the `version` field in **both** `manifest.json` and `package.json`, and add a `CHANGELOG.md` entry, then push/merge to `main`. The release workflow will:

1. Run type-check, tests, and `pnpm bundle`
2. Detect the new version tag doesn't exist yet
3. Create a GitHub release `v{version}` with the changelog section, `dist/trade-republic-importer-addon.zip` (the installable package), and `dist/addon.js` attached

This addon is registered in the wealthfolio-addons community registry as an unverified directory listing (discovery only, no in-app one-click install) — end users always install manually from the GitHub release zip, per the flow documented in `README.md`.

## Two-account model

Trade Republic uses:
- **Cash account** — deposits, withdrawals, interest, fees, card transactions
- **Portfolio account** — security positions and dividends (whose cash is then swept to the cash account)

Buying a stock moves funds Cash → Portfolio (TRANSFER_OUT / TRANSFER_IN pair) then records the BUY. Selling is the reverse. This pairing is required by Wealthfolio to keep account balances consistent.

## Internal transfers and spending

Every TRANSFER_OUT/TRANSFER_IN pair `transform.ts` generates for an internal movement (BUY funding, SELL/DIVIDEND cash sweep, or a matched Transfer Pattern with a `destinationAccountId`) is tagged with a shared `transferGroupId` (see `ActivityImportEx` in `src/types.ts`). `ImportPage.tsx` forwards that value as `sourceGroupId` on the `ActivityCreate`/`ActivityUpdate` calls it makes (the SDK's `ActivityUpdate` type lists `sourceGroupId`, but the host's update has no such field and silently drops it, so for any group with a leg written through `update()`, `transferPairsToLink()` picks the pair and `ImportPage.tsx` calls `ctx.api.activities.linkTransfer(outId, inId)` after the loop; failures are counted on the done screen) — this addon submits activities one at a time via `ctx.api.activities.create()`/`.update()`, never through Wealthfolio's bulk-import pipeline, so Wealthfolio's own transfer-pair auto-linker never runs; without an explicit `sourceGroupId` these pairs get miscounted as spending. `ActivityImport` (the type `transform()` returns) has no `sourceGroupId` field, and `ctx.api.activities.checkImport()` drops unknown fields, so `transferGroupId` can't ride through that round-trip — `ImportPage.tsx` re-derives it by `lineNumber` (which does survive `checkImport`) from the pre-check `transform()` output. Any new internal-transfer pair added to `transform.ts` must get its own `transferGroupId` or it will silently inflate spending.

Only **outbound** CASH types (`CUSTOMER_OUTBOUND_REQUEST`, `TRANSFER_OUTBOUND`/`TRANSFER_INSTANT_OUTBOUND`, `TRANSFER_DIRECT_DEBIT_INBOUND`) check `transferPatterns` — unmatched rows are `WITHDRAWAL`; any matched row is `TRANSFER_OUT`. With a `destinationAccountId` it is paired with a `TRANSFER_IN` as an internal transfer; without one it stays a lone `TRANSFER_OUT` with no `transferGroupId`, which Wealthfolio still counts as spending. **Inbound** CASH types (`CUSTOMER_INBOUND`/`CUSTOMER_INPAYMENT`, `TRANSFER_INBOUND`/`TRANSFER_INSTANT_INBOUND`) are intentionally always `DEPOSIT` with no pattern check — an unrecognised inbound transfer is treated as external income by design, not matched against your own accounts. Keep new CASH types consistent with this outbound/inbound split rather than adding pattern-matching to inbound types.

## Rows already imported with a different text

Wealthfolio's idempotency key includes the comment, and Trade Republic can change a row's `name`/`mcc_code`/`description` between exports, so `checkImport` alone misses some re-imports. `markExistingByInstant()` in `transform.ts` (pure, tested) sets `duplicateOfId` on rows that match an existing activity by account, type, currency, amount (quantity when the row has no amount) and exact time. `ImportPage.tsx` runs it after `checkImport` and before `matchBankDeposits()`, so matches follow the normal duplicate path (update, or Skip in the review). If the lookup fails the review shows a warning.

## Deposits already imported on the destination account

The destination account of a transfer pattern may get its movements from another source (a bank connection such as SimpleFIN, a bank CSV import, a custom sync) before the TR CSV is imported, and most bank feeds don't report the sender, so the money can already be there as a `DEPOSIT`. `matchBankDeposits()` in `transform.ts` (pure, tested) pairs each pattern `TRANSFER_IN` (not on the cash/portfolio account, not a `checkImport` duplicate) with an imported `DEPOSIT` (`isImportedDeposit`: any `sourceSystem` except `MANUAL`/`GENERATED`/none, so hand-entered deposits are never touched) on the same account, same amount and currency, within `BANK_MATCH_DAYS` (5 calendar days), closest dates first, each deposit once. `ImportPage.tsx` looks those deposits up with `ctx.api.activities.search` (DEPOSITs on the destination accounts) after `checkImport`, shows matches in the review table with a per-row "Keep both" toggle, and imports a match as an `ActivityUpdate` of the deposit (same path as duplicates) so the money exists once; the post-import `linkTransfer` pass links it to the TR `TRANSFER_OUT`. If the lookup fails the review shows a warning and transfers are created as new activities.

## Security mapping persistence

`AddonSettings.securityMappings` (ISIN → `SecurityMapping`) is persisted alongside the rest of the addon config via `settings.ts`. `ImportPage.tsx` pre-fills the mapping step from it on every upload and, if every ISIN in the file is already known, skips `SecurityMappingStep` entirely and goes straight to `checkImport` — so a repeat import of a previously-mapped security requires no user interaction. New mappings (including "custom") are written back to settings as soon as the user completes the mapping step. Because the skip path bypasses the per-import "Clear" button, `SettingsPage.tsx` exposes a list of saved mappings with per-entry removal so a wrong mapping can be corrected without re-importing.

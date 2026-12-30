# Changelog

## [1.4.2] - 2026-12-30

### Fixed

- Re-importing a transaction whose text changed between two Trade Republic exports (for example a card charge whose merchant name and MCC code were empty in the earlier one) no longer creates a second activity. Wealthfolio's duplicate check includes the comment, so it missed these. The import now also looks for an existing activity with the same account, type, currency, amount (quantity for trades) and exact time, and marks the row as a duplicate: it updates the existing activity, or you can skip it on the review screen. If that lookup fails, the review screen shows a warning. Duplicates created by earlier versions are not removed; delete the extra copy by hand.

### Changed

- Updated dependencies: `papaparse` 5.7.2 (bundled CSV parser), the Wealthfolio SDK family (`@wealthfolio/addon-sdk`, `@wealthfolio/ui`, `@wealthfolio/addon-dev-tools`) 3.14.1, `typescript` 7.1.2, `vite` 8.4.6, `@vitejs/plugin-react` 6.4.0, `tailwindcss` 4.3.5 and type packages. `@types/node` stays on 24.x to match the pinned Node 24 runtime. `minWealthfolioVersion` is unchanged (3.9.0).

## [1.4.1] - 2026-11-16

### Fixed

- Internal transfers whose legs were updated instead of created are now linked. Wealthfolio's activity update doesn't change an activity's transfer group, so a pattern `TRANSFER_IN` that replaced an existing deposit (see "Deposits already imported on the destination account" in the README), or a transfer re-imported over existing activities, could end up with one leg unlinked. Wealthfolio then reported it as an incomplete transfer and counted it as income and spending. After saving, the import now links each such `TRANSFER_OUT`/`TRANSFER_IN` pair explicitly, and re-importing a CSV repairs pairs left unlinked by earlier versions. Needs the `activities.linkTransfer` permission; Wealthfolio asks you to approve it when you update the addon. Pairs that can't be linked are counted on the result screen so you can link them by hand.

### Changed

- A pattern `TRANSFER_IN` now replaces a matching `DEPOSIT` from any import or sync source (a bank connection such as SimpleFIN, a bank CSV import, a custom integration), not only one source. Deposits entered by hand are still never replaced, and the review screen still lists every match with its "Keep both" toggle.

## [1.4.0] - 2026-10-28

### Added

- Transfers to a pattern's destination account now replace the deposit a bank sync already imported for the same money (activities with `sourceSystem` `ENABLE_BANKING`). A pattern `TRANSFER_IN` matches a `DEPOSIT` on the same account with the same amount and currency booked within 5 calendar days; the review screen shows each match ("Replaces bank deposit …") with a "Keep both" toggle, and the import turns that deposit into the linked `TRANSFER_IN` instead of creating a second activity. Needs the `activities.search` permission.

### Changed

- Bumped dev dependencies to latest: `typescript` (6→7), the Wealthfolio SDK family (`@wealthfolio/addon-sdk`, `@wealthfolio/ui`, `@wealthfolio/addon-dev-tools`) 3.9.0→3.11.0, `react`/`react-dom` 19.3.1, `@types/react`/`@types/react-dom` 19.3.0, `vite` 8.3.5, `vitest` 5.0.5, `@vitejs/plugin-react` 6.1.2, and `@types/node` 24.19.2 (kept on 24.x to match the pinned Node 24 runtime). `@wealthfolio/ui` 3.11's `Select`/`Progress` typings pass `null` where 3.9's passed `undefined`; the settings selects and the validation progress bar now handle both, so the addon still runs on Wealthfolio 3.9 (`minWealthfolioVersion` unchanged).

## [1.3.4] - 2026-10-01

### Changed

- Bumped the Wealthfolio host SDK family (`@wealthfolio/addon-sdk`, `@wealthfolio/ui`, `@wealthfolio/addon-dev-tools`) from 3.7.0 to 3.9.0. `manifest.json`'s `sdkVersion` and `hostDependencies` are updated to match, and `minWealthfolioVersion` is raised from 3.6.0 to 3.9.0 — **this release requires Wealthfolio 3.9 or later**. The SDK changes are additive and the addon's own behavior is unchanged.
- Bumped `vitest` (4→5) and `@vitejs/plugin-react` (6.1.0→6.1.1).

## [1.3.3] - 2026-08-24

### Changed

- Bumped `vite` (7→8), `@vitejs/plugin-react` (4→6), `typescript` (5→6), `@types/node` (20→24, matching the pinned Node 24 runtime), `papaparse` (5.6.1→5.7.0), and pnpm (10→11). Verified `dist/addon.js` still externalizes host-provided dependencies correctly under vite 8's new Rolldown-based bundler. No behavior changes — type-check, tests, and build all pass unmodified.

## [1.3.2] - 2026-08-24

### Changed

- Bumped the Wealthfolio host SDK family (`@wealthfolio/addon-sdk`, `@wealthfolio/ui`, `@wealthfolio/addon-dev-tools`) from 3.6.1 to 3.7.0, and refreshed other in-range dependencies (`papaparse`, `react`/`react-dom`, `tailwindcss`, `vitest`, and associated type packages). `manifest.json`'s `sdkVersion` and `hostDependencies` are updated to match. No behavior changes — type-check, tests, and build all pass unmodified.
- Added `.github/dependabot.yml` to check for dependency updates monthly.

## [1.3.1] - 2026-07-10

### Fixed

- Navigating between Import and Settings could silently stop working (clicking the tab did nothing) after the sandbox iframe migration in 1.2.0. Each route was creating its own React root, but the sandbox hands every route the same DOM container — the second `createRoot()` call collided with the still-live first one and its output was never shown. All routes now share a single root, as the SDK's own pattern expects.

## [1.3.0] - 2026-07-10

### Added

- Security mappings (ISIN → ticker or "custom") are now persisted across imports. Once a security is resolved, future imports of the same ISIN skip the mapping step entirely. Settings gained a "Security mappings" section to review or clear saved mappings.

### Fixed

- Uploading a non-CSV file (e.g. a zip) is now rejected before parsing, instead of producing confusing results from misread binary content.

## [1.2.0] - 2026-07-09

### Changed

- Migrated to Wealthfolio Addon SDK 3.6.1. Wealthfolio 3.6 runs addons in an isolated sandbox iframe — routes now render via `ctx.router.add({ render })` into a host-provided DOM node instead of the old `component: React.lazy(...)` pattern, and React/ReactDOM are imported directly (`react`, `react-dom/client`) instead of via SDK re-exports. The sidebar icon is now a host-drawn icon name (`bank`) instead of a custom SVG. No user-facing behavior changes.
- `manifest.json` now declares `minWealthfolioVersion` (3.6.0) and `hostDependencies`; the build externalizes `react`, `react-dom`, `@wealthfolio/addon-sdk`, and `@wealthfolio/ui` as ESM imports instead of bundling them with global-variable mapping.

## [1.1.1] - 2026-07-09

### Fixed

- Internal transfers (BUY funding, SELL/DIVIDEND cash sweeps, and matched Transfer Pattern pairs) no longer inflate Wealthfolio's spending totals. Each `TRANSFER_OUT`/`TRANSFER_IN` pair is now tagged with a shared `sourceGroupId`, which Wealthfolio's spending calculator uses to recognise the pair as an internal transfer rather than an expense.
- `CUSTOMER_OUTBOUND_REQUEST` (withdrawal requests to your linked bank account) now checks Transfer Patterns like `TRANSFER_OUTBOUND` already did — previously it was unconditionally recorded as a `WITHDRAWAL` even when a matching pattern with a destination account was configured, always counting it as spending.

## [1.1.0] - 2026-07-07

### Added

- Settings: account dropdowns now filter by type — cash selector shows only CASH accounts, securities selector shows only SECURITIES accounts
- Settings: account names in dropdowns now display their currency for easier identification
- Multi-currency support: cash account currency is captured from the selected account and used throughout the transform (symbol `$CASH-{CURRENCY}`, activity `currency` field) — no longer hardcoded to EUR

## [1.0.0] - 2026-07-07

### Added

- Import Trade Republic CSV exports (cash and portfolio activities)
- Two-account model: separate cash and portfolio accounts
- Automatic detection and mapping of internal fund transfers
- Security mapping step for unrecognised TR symbols
- Settings page for account selection and transfer pattern management
- Support for dividends, withholding tax, buy/sell, deposits, withdrawals, card transactions, interest, and Saveback

### Fixed

- All BUY, SELL, and TRANSFER_IN (broker transfer) activities imported as committed, not as drafts
- Activity deduplication: appends microsecond-precision time tag to every activity comment so that same-merchant/same-amount transactions (e.g. recurring card charges, ETF plan buys at the same price) are no longer collapsed into a single entry by Wealthfolio's idempotency key

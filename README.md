# Trade Republic Importer

A Wealthfolio addon that imports Trade Republic CSV exports into your portfolio.

## Overview

Trade Republic uses a two-account model: a **cash account** (where deposits,
withdrawals, dividends, and fees land) and a **portfolio account** (where
securities are held). This addon maps that model to two existing Wealthfolio
accounts you select in Settings.

## Setup

1. Install the addon:
   - Download the `trade-republic-importer-addon.zip` asset from the
     [latest release](https://github.com/blastik/trade-republic-importer-addon/releases/latest)
   - In Wealthfolio, go to **Settings → Add-ons**, click **Install from File**, and
     select the downloaded zip
   - This addon is registered in Wealthfolio's community addon directory for
     discovery, but that tier doesn't include in-app one-click installation —
     it must always be installed manually as described above
2. Go to **Trade Republic → Settings**
3. Select your **Cash account** and **Portfolio account**
4. Optionally add **Transfer Patterns** to categorise recurring bank transfers

## Importing

1. Export your transaction history from Trade Republic (app → Profile →
   Documents → Transaction history → Export as CSV)
2. Go to **Trade Republic → Import**
3. Drop or select the CSV file
4. Review the parsed activities — duplicates are detected automatically
5. Map any unrecognised securities to their correct ticker (Security Mapping
   step)
6. Click **Import**

## Supported Transaction Types

| TR type                                                 | Wealthfolio activity                                |
| ------------------------------------------------------- | --------------------------------------------------- |
| TRADING / BUY                                           | BUY + FEE (if any)                                  |
| TRADING / SELL                                          | SELL + FEE (if any)                                 |
| DELIVERY / FREE_RECEIPT                                 | BUY at cost zero (gifted shares)                    |
| DELIVERY / MIGRATION                                    | Skipped (technical ISIN change, no net effect)      |
| CASH / CUSTOMER_INBOUND, CUSTOMER_INPAYMENT             | DEPOSIT                                             |
| CASH / CUSTOMER_OUTBOUND_REQUEST                        | WITHDRAWAL or TRANSFER (via transfer patterns)      |
| CASH / CARD_TRANSACTION, CARD_TRANSACTION_INTERNATIONAL | WITHDRAWAL                                          |
| CASH / CARD_ORDERING_FEE                                | FEE                                                 |
| CASH / BENEFITS_SAVEBACK                                | DIVIDEND (Saveback cashback)                        |
| CASH / DIVIDEND                                         | DIVIDEND (+ tax withholding entry if present)       |
| CASH / INTEREST_PAYMENT, MANUAL_CASH_TRANSFER           | INTEREST                                            |
| CASH / TRANSFER_DIRECT_DEBIT_INBOUND                    | DEPOSIT or TRANSFER (via transfer patterns)         |
| CASH / TRANSFER_INBOUND, TRANSFER_INSTANT_INBOUND       | DEPOSIT or TRANSFER (via transfer patterns)         |
| CASH / TRANSFER_OUTBOUND, TRANSFER_INSTANT_OUTBOUND     | WITHDRAWAL or TRANSFER (via transfer patterns)      |
| CASH / STOCKPERK                                        | Skipped (the corresponding BUY is imported instead) |

## Transfer Patterns

Transfer patterns let you classify recurring bank transfers (e.g. salary, rent)
as Wealthfolio TRANSFER activities instead of plain deposits/withdrawals. Each
pattern matches by **IBAN** or **keyword** in the transaction description.

Example: an IBAN `DE89 3704 0044 0532 0130 00` with label `Investment` will mark all
inbound transfers from that IBAN as a TRANSFER linked to a destination account
of your choice.

### Deposits already imported on the destination account

The destination account may already have the money as a `DEPOSIT` before you
import the Trade Republic CSV, for example from a bank connection (SimpleFIN or
another sync) or a bank statement CSV, since most banks don't report that the
transfer came from Trade Republic. The import then replaces that deposit with
the pattern's `TRANSFER_IN` instead of adding a second activity for the same
money. A deposit matches when it is on the same account, with the same amount
and currency, booked within 5 calendar days of the Trade Republic transfer.
Only imported or synced deposits are considered; deposits you entered by hand
are left alone. The review screen marks each match as "Replaces deposit"; use
"Keep both" on a row if it is a different movement.

After saving, the importer links the deposit it replaced to the Trade Republic
`TRANSFER_OUT`, so Wealthfolio treats the pair as one internal transfer.

## Notes

- Currency is driven by the CSV. Cash activities use the corresponding currency
  symbol (e.g. `$CASH-EUR` for EUR, `$CASH-USD` for USD, etc.).
- Settings (account selection, transfer patterns) are stored securely in
  Wealthfolio's secrets store and pre-filled on every import.
- Internal money movements — BUY funding, SELL/DIVIDEND cash sweeps, and any
  Transfer Pattern with a destination account selected — are excluded from
  Wealthfolio's spending totals. Each `TRANSFER_OUT`/`TRANSFER_IN` pair the
  importer creates is tagged with a shared `sourceGroupId`, which Wealthfolio
  uses to recognise it as an internal transfer rather than an expense. A
  Transfer Pattern left without a destination account (i.e. a genuine external
  transfer) is recorded as a plain `WITHDRAWAL` and correctly counts as spending.
- Re-importing a CSV that overlaps a previous import updates the existing
  activities instead of duplicating them, even if Trade Republic changed a
  transaction's name or description in the meantime. Transfer pairs among them are linked
  again after saving, which also repairs pairs that an earlier version (before
  1.4.1) left unlinked. This needs the `activities.linkTransfer` permission.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, fixture conventions, and versioning/release notes.

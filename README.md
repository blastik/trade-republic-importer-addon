# Trade Republic Importer

A Wealthfolio addon that imports Trade Republic CSV exports into your portfolio.

## Overview

Trade Republic uses a two-account model: a **cash account** (where deposits,
withdrawals, card payments, interest, and fees land) and a **portfolio account**
(where securities are held and dividends are recorded before the money moves to
cash). This addon maps that model to two existing Wealthfolio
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
4. Optionally add **Transfer Patterns** for recurring outgoing transfers

## Importing

1. Export your transaction history from Trade Republic (app → Profile →
   Documents → Transaction history → Export as CSV)
2. Go to **Trade Republic → Import**
3. Drop or select the CSV file
4. Map any new securities to their correct ticker (this step is skipped when
   every security in the file was mapped in an earlier import)
5. Review the parsed activities — duplicates are detected automatically
6. Click **Import**

## Supported Transaction Types

| TR type                                                 | Wealthfolio activity                                                                               |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| TRADING / BUY                                           | BUY, fee and tax included (+ transfer Cash → Portfolio)                                            |
| TRADING / SELL                                          | SELL, fee and tax included (+ transfer Portfolio → Cash)                                           |
| DELIVERY / FREE_RECEIPT                                 | TRANSFER_IN of the shares (transfer from another broker)                                           |
| DELIVERY / MIGRATION                                    | Skipped (technical ISIN change, no net effect)                                                     |
| CASH / CUSTOMER_INBOUND, CUSTOMER_INPAYMENT             | DEPOSIT                                                                                            |
| CASH / CUSTOMER_OUTBOUND_REQUEST                        | WITHDRAWAL, or TRANSFER_OUT if a transfer pattern matches                                          |
| CASH / CARD_TRANSACTION, CARD_TRANSACTION_INTERNATIONAL | WITHDRAWAL (DEPOSIT for refunds)                                                                   |
| CASH / CARD_ORDERING_FEE                                | FEE                                                                                                |
| CASH / BENEFITS_SAVEBACK                                | CREDIT, subtype BONUS (net of withholding tax)                                                     |
| CASH / DIVIDEND                                         | DIVIDEND + TAX if withheld (+ transfer Portfolio → Cash)                                           |
| CASH / INTEREST_PAYMENT, MANUAL_CASH_TRANSFER           | INTEREST + TAX if withheld                                                                         |
| CASH / TRANSFER_DIRECT_DEBIT_INBOUND                    | WITHDRAWAL, or TRANSFER_OUT if a transfer pattern matches                                          |
| CASH / TRANSFER_INBOUND, TRANSFER_INSTANT_INBOUND       | DEPOSIT                                                                                            |
| CASH / TRANSFER_OUTBOUND, TRANSFER_INSTANT_OUTBOUND     | WITHDRAWAL, or TRANSFER_OUT if a transfer pattern matches                                          |
| CASH / STOCKPERK                                        | No activity of its own; the BUY it funds gets a matching CREDIT (BONUS) instead of a cash transfer |

## Transfer Patterns

Transfer patterns let you record recurring outgoing transfers and direct debits
(e.g. to your own savings account) as `TRANSFER_OUT` instead of `WITHDRAWAL`.
Each pattern matches by **IBAN** (the counterparty's, or one in the description)
or by **keyword** in the description. Incoming transfers never use patterns: they
are always recorded as deposits.

Example: a pattern with IBAN `DE89370400440532013000` (enter it without spaces),
label `Investment` and a destination account records every transfer to that IBAN as
a `TRANSFER_OUT` from your cash account, linked to a `TRANSFER_IN` on the
destination account. Without a destination account, only the `TRANSFER_OUT` is
created.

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

- Cash activities use the currency of the cash account selected in Settings (e.g.
  `$CASH-EUR` for EUR). Trades and dividends use the currency in the CSV.
- Settings (account selection, transfer patterns, security mappings) are stored
  securely in Wealthfolio's secrets store and pre-filled on every import.
- Internal money movements — BUY funding, SELL/DIVIDEND cash sweeps, and any
  Transfer Pattern with a destination account selected — are excluded from
  Wealthfolio's spending totals. Each `TRANSFER_OUT`/`TRANSFER_IN` pair the
  importer creates is tagged with a shared `sourceGroupId`, which Wealthfolio
  uses to recognise it as an internal transfer rather than an expense. A
  Transfer Pattern left without a destination account (i.e. a genuine external
  transfer) is recorded as an unlinked `TRANSFER_OUT`, which Wealthfolio counts as
  spending.
- Re-importing a CSV that overlaps a previous import updates the existing
  activities instead of duplicating them, even if Trade Republic changed a
  transaction's name or description in the meantime. Transfer pairs among them are linked
  again after saving, which also repairs pairs that an earlier version (before
  1.4.1) left unlinked. This needs the `activities.linkTransfer` permission.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, fixture conventions, and versioning/release notes.

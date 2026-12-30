import type { ActivityDetails, ActivityImport } from "@wealthfolio/addon-sdk";
import type {
  ActivityImportEx,
  AddonSettings,
  SkippedRow,
  TransformResult,
  TransferPattern,
  TrRow,
} from "./types";

function addSec(isoDate: string, seconds: number): string {
  return new Date(new Date(isoDate).getTime() + seconds * 1000).toISOString();
}

function num(s: string | undefined | null): number {
  if (!s || s.trim() === "") return 0;
  return parseFloat(s);
}

function fmtAmt(n: number): string {
  const abs = Math.abs(n);
  const str = abs.toFixed(6);
  return str.replace(/\.?0+$/, "") || "0";
}

// Try in order: IBAN exact on counterparty_iban → IBAN substring in description → keyword in description
function matchPattern(
  cpiban: string,
  desc: string,
  patterns: TransferPattern[],
): TransferPattern | undefined {
  const upper = desc.toUpperCase();
  return (
    patterns.find((p) => p.iban && p.iban === cpiban) ??
    patterns.find((p) => p.iban && upper.includes(p.iban.toUpperCase())) ??
    patterns.find((p) => p.keyword && upper.includes(p.keyword.toUpperCase()))
  );
}

// Appends the time component of a TR datetime to make activity comments unique
// per transaction. Wealthfolio's idempotencyKey does not include the date field,
// so same-merchant / same-amount charges (e.g. multiple parking swipes or ETF
// plan buys on the same day) would otherwise collapse to a single activity.
function timeTag(dt: string): string {
  const t = dt.slice(11, 26); // "HH:MM:SS.mmmmmm" from "YYYY-MM-DDTHH:MM:SS.mmmmmmZ"
  return t ? ` [${t}]` : "";
}

function makeCashAct(currency: string) {
  return function cashAct(
    accountId: string,
    activityType: string,
    date: string,
    amount: number,
    comment: string,
    subtype?: string,
    transferGroupId?: string,
  ): ActivityImportEx {
    return {
      accountId,
      activityType: activityType as ActivityImport["activityType"],
      subtype: subtype ?? undefined,
      date,
      symbol: `$CASH-${currency}`,
      quantity: "1",
      unitPrice: "1",
      amount: fmtAmt(amount),
      currency,
      comment,
      isValid: true,
      isDraft: false,
      transferGroupId,
    };
  };
}

export function transform(rows: TrRow[], config: AddonSettings): TransformResult {
  const { cashAccountId, portfolioAccountId, transferPatterns } = config;
  const cashCurrency = config.cashCurrency || "EUR";
  const cashAct = makeCashAct(cashCurrency);

  const activities: ActivityImportEx[] = [];
  const skipped: SkippedRow[] = [];

  // Pre-build set of BUY transaction_ids funded by a STOCKPERK gift
  const stockperkFundedBuyIds = new Set<string>();
  const stockperkRows = rows.filter((r) => r.type === "STOCKPERK");
  for (const s of stockperkRows) {
    for (const b of rows) {
      if (
        b.type === "BUY" &&
        b.symbol === s.symbol &&
        b.date === s.date &&
        Math.round(Math.abs(num(b.amount)) * 100) === Math.round(Math.abs(num(s.amount)) * 100)
      ) {
        stockperkFundedBuyIds.add(b.transaction_id);
        break;
      }
    }
  }

  for (const r of rows) {
    const { category, type: typ, datetime: dt, amount, fee, tax, description: desc } = r;
    const cpiban = r.counterparty_iban ?? "";
    const cpname = r.counterparty_name ?? "";

    // ── TRADING / BUY ───────────────────────────────────────────────────────
    if (category === "TRADING" && typ === "BUY") {
      const buyFee = Math.abs(num(fee));
      const buyTax = Math.abs(num(tax));
      const buyFeeTotal = buyFee + buyTax;
      const totalCash = Math.abs(num(amount)) + buyFeeTotal;
      const instrType = r.asset_class === "STOCK" ? "EQUITY" : "FUND";
      const quoteCcy = r.currency || "EUR";

      if (stockperkFundedBuyIds.has(r.transaction_id)) {
        activities.push(
          cashAct(
            portfolioAccountId,
            "CREDIT",
            addSec(dt, -1),
            totalCash,
            `Stockperk TR gift: ${r.name} (${r.symbol})${timeTag(dt)}`,
            "BONUS",
          ),
        );
        activities.push({
          accountId: portfolioAccountId,
          activityType: "BUY",
          date: dt,
          symbol: r.symbol,
          symbolName: r.name,
          instrumentType: instrType,
          quoteCcy,
          quantity: r.shares,
          unitPrice: r.price,
          fee: buyFeeTotal ? fmtAmt(buyFeeTotal) : "0",
          currency: quoteCcy,
          comment: `${r.name} - Stockperk gift buy (funded by TR, not own funds)${timeTag(dt)}`,
          isValid: true,
          isDraft: false,
        });
        continue;
      }

      // Regular BUY: fund from Efectivo via internal transfer
      const buyGroupId = `buy-${r.transaction_id}`;
      activities.push(
        cashAct(
          cashAccountId,
          "TRANSFER_OUT",
          addSec(dt, -2),
          totalCash,
          `Funds for ${r.symbol} (${r.name}) buy -> Portfolio${timeTag(dt)}`,
          undefined,
          buyGroupId,
        ),
      );
      activities.push(
        cashAct(
          portfolioAccountId,
          "TRANSFER_IN",
          addSec(dt, -1),
          totalCash,
          `Funds from Cash for ${r.symbol} buy${timeTag(dt)}`,
          undefined,
          buyGroupId,
        ),
      );
      activities.push({
        accountId: portfolioAccountId,
        activityType: "BUY",
        date: dt,
        symbol: r.symbol,
        symbolName: r.name,
        instrumentType: instrType,
        quoteCcy,
        quantity: r.shares,
        unitPrice: r.price,
        fee: buyFeeTotal ? fmtAmt(buyFeeTotal) : "0",
        currency: quoteCcy,
        comment: (desc ? `${r.name} - ${desc}` : r.name) + timeTag(dt),
        isValid: true,
        isDraft: false,
      });
      continue;
    }

    // ── TRADING / SELL ──────────────────────────────────────────────────────
    if (category === "TRADING" && typ === "SELL") {
      const sellFee = Math.abs(num(fee));
      const sellTax = Math.abs(num(tax));
      const sellFeeTotal = sellFee + sellTax;
      const proceeds = Math.abs(num(amount)) - sellFeeTotal;
      const instrType = r.asset_class === "STOCK" ? "EQUITY" : "FUND";
      const quoteCcy = r.currency || "EUR";

      activities.push({
        accountId: portfolioAccountId,
        activityType: "SELL",
        date: dt,
        symbol: r.symbol,
        symbolName: r.name,
        instrumentType: instrType,
        quoteCcy,
        quantity: r.shares,
        unitPrice: r.price,
        fee: sellFeeTotal ? fmtAmt(sellFeeTotal) : "0",
        currency: quoteCcy,
        comment: (desc ? `${r.name} - ${desc}` : r.name) + timeTag(dt),
        isValid: true,
        isDraft: false,
      });
      const sellGroupId = `sell-${r.transaction_id}`;
      activities.push(
        cashAct(
          portfolioAccountId,
          "TRANSFER_OUT",
          addSec(dt, 1),
          proceeds,
          `${r.symbol} (${r.name}) sale -> Cash${timeTag(dt)}`,
          undefined,
          sellGroupId,
        ),
      );
      activities.push(
        cashAct(
          cashAccountId,
          "TRANSFER_IN",
          addSec(dt, 2),
          proceeds,
          `${r.symbol} sale from Portfolio${timeTag(dt)}`,
          undefined,
          sellGroupId,
        ),
      );
      continue;
    }

    // ── DELIVERY / MIGRATION ────────────────────────────────────────────────
    if (category === "DELIVERY" && typ === "MIGRATION") {
      skipped.push({
        datetime: dt,
        type: typ,
        category,
        description: desc,
        reason: "MIGRATION: technical ISIN change, no net portfolio effect",
      });
      continue;
    }

    // ── DELIVERY / FREE_RECEIPT ─────────────────────────────────────────────
    if (category === "DELIVERY" && typ === "FREE_RECEIPT") {
      const instrType = r.asset_class === "STOCK" ? "EQUITY" : "FUND";
      const quoteCcy = r.currency || "EUR";
      activities.push({
        accountId: portfolioAccountId,
        activityType: "TRANSFER_IN",
        date: dt,
        symbol: r.symbol,
        symbolName: r.name,
        instrumentType: instrType,
        quoteCcy,
        quantity: r.shares,
        unitPrice: r.price || undefined,
        currency: quoteCcy,
        comment: `${r.name} transfer from another broker${timeTag(dt)}`,
        isValid: true,
        isDraft: false,
      });
      continue;
    }

    // ── CASH ────────────────────────────────────────────────────────────────
    if (category === "CASH") {
      const amt = num(amount);
      const absAmt = Math.abs(amt);

      if (typ === "STOCKPERK") {
        continue;
      }

      if (typ === "CUSTOMER_INBOUND" || typ === "CUSTOMER_INPAYMENT") {
        activities.push(
          cashAct(cashAccountId, "DEPOSIT", dt, absAmt, (cpname ? `${desc} (${cpname})` : desc) + timeTag(dt)),
        );
        continue;
      }

      if (typ === "CUSTOMER_OUTBOUND_REQUEST") {
        const match = matchPattern(cpiban, desc, transferPatterns);

        if (match) {
          const groupId = match.destinationAccountId ? `xfer-${r.transaction_id}` : undefined;
          activities.push(
            cashAct(
              cashAccountId,
              "TRANSFER_OUT",
              dt,
              absAmt,
              `-> ${match.label}: ${desc}` + (cpname ? ` (${cpname})` : "") + timeTag(dt),
              undefined,
              groupId,
            ),
          );
          if (match.destinationAccountId) {
            activities.push(
              cashAct(
                match.destinationAccountId,
                "TRANSFER_IN",
                dt,
                absAmt,
                `<- TR: ${desc}${timeTag(dt)}`,
                undefined,
                groupId,
              ),
            );
          }
        } else {
          activities.push(
            cashAct(cashAccountId, "WITHDRAWAL", dt, absAmt, (cpname ? `${desc} (${cpname})` : desc) + timeTag(dt)),
          );
        }
        continue;
      }

      if (typ === "CARD_TRANSACTION" || typ === "CARD_TRANSACTION_INTERNATIONAL") {
        const cardFee = num(fee);
        const netAmt = amt + cardFee;
        const mccPart = r.mcc_code ? ` (MCC ${r.mcc_code})` : "";
        const feePart = cardFee ? ` [+ fee ${Math.abs(cardFee).toFixed(2)}]` : "";
        const merchant = r.name || desc;
        const c = `${merchant}${mccPart}${feePart}${timeTag(dt)}`;
        activities.push(
          cashAct(
            cashAccountId,
            netAmt >= 0 ? "DEPOSIT" : "WITHDRAWAL",
            dt,
            Math.abs(netAmt),
            netAmt >= 0 ? `Card refund: ${c}` : c,
          ),
        );
        continue;
      }

      if (typ === "CARD_ORDERING_FEE") {
        const feeAmt = fee ? Math.abs(num(fee)) : absAmt;
        activities.push(cashAct(cashAccountId, "FEE", dt, feeAmt, desc + timeTag(dt)));
        continue;
      }

      if (typ === "BENEFITS_SAVEBACK") {
        const taxAmt = num(tax);
        const net = absAmt + taxAmt;
        activities.push(
          cashAct(
            cashAccountId,
            "CREDIT",
            dt,
            net,
            `Saveback - ${r.name}` +
              (taxAmt ? ` (withholding tax ${Math.abs(taxAmt).toFixed(2)} EUR)` : "") +
              timeTag(dt),
            "BONUS",
          ),
        );
        continue;
      }

      if (typ === "DIVIDEND") {
        const taxAmt = num(tax);
        const netCash = absAmt + taxAmt;
        const sharesVal = r.shares || "1";
        const quoteCcy = r.original_currency || r.currency || cashCurrency;

        const tOut = addSec(dt, 1);
        const tIn = addSec(dt, 2);

        if (r.original_currency) {
          const trFx = num(r.fx_rate);
          const wfFx = trFx !== 0 ? parseFloat((1.0 / trFx).toFixed(6)) : 1;
          activities.push({
            accountId: portfolioAccountId,
            activityType: "DIVIDEND",
            date: dt,
            symbol: r.symbol,
            symbolName: r.name,
            quoteCcy,
            quantity: sharesVal,
            currency: r.original_currency,
            amount: r.original_amount,
            fxRate: String(wfFx),
            comment: `Dividend ${r.name} (${r.original_amount} ${r.original_currency})${timeTag(dt)}`,
            isValid: true,
            isDraft: false,
          });
          if (taxAmt) {
            activities.push(cashAct(portfolioAccountId, "TAX", dt, Math.abs(taxAmt), `Withholding tax on dividend ${r.name}${timeTag(dt)}`));
          }
        } else {
          activities.push({
            accountId: portfolioAccountId,
            activityType: "DIVIDEND",
            date: dt,
            symbol: r.symbol,
            symbolName: r.name,
            quoteCcy,
            quantity: sharesVal,
            currency: r.currency || cashCurrency,
            amount: fmtAmt(absAmt),
            comment: `Dividend ${r.name}${timeTag(dt)}`,
            isValid: true,
            isDraft: false,
          });
          if (taxAmt) {
            activities.push(cashAct(portfolioAccountId, "TAX", dt, Math.abs(taxAmt), `Withholding tax on dividend ${r.name}${timeTag(dt)}`));
          }
        }

        const dividendGroupId = `div-${r.transaction_id}`;
        activities.push(
          cashAct(
            portfolioAccountId,
            "TRANSFER_OUT",
            tOut,
            netCash,
            `Dividend ${r.name} -> Cash${timeTag(dt)}`,
            undefined,
            dividendGroupId,
          ),
        );
        activities.push(
          cashAct(
            cashAccountId,
            "TRANSFER_IN",
            tIn,
            netCash,
            `Dividend ${r.name} from Portfolio${timeTag(dt)}`,
            undefined,
            dividendGroupId,
          ),
        );
        continue;
      }

      if (typ === "INTEREST_PAYMENT" || typ === "MANUAL_CASH_TRANSFER") {
        const taxAmt = num(tax);
        activities.push(cashAct(cashAccountId, "INTEREST", dt, absAmt, desc + timeTag(dt)));
        if (taxAmt) {
          activities.push(cashAct(cashAccountId, "TAX", dt, Math.abs(taxAmt), `Withholding tax on interest${timeTag(dt)}`));
        }
        continue;
      }

      if (typ === "TRANSFER_DIRECT_DEBIT_INBOUND") {
        const match = matchPattern(cpiban, desc, transferPatterns);
        if (match) {
          const groupId = match.destinationAccountId ? `xfer-${r.transaction_id}` : undefined;
          activities.push(
            cashAct(
              cashAccountId,
              "TRANSFER_OUT",
              dt,
              absAmt,
              `-> ${match.label}: ${desc}${timeTag(dt)}`,
              undefined,
              groupId,
            ),
          );
          if (match.destinationAccountId) {
            activities.push(
              cashAct(
                match.destinationAccountId,
                "TRANSFER_IN",
                dt,
                absAmt,
                `<- TR: ${desc}${timeTag(dt)}`,
                undefined,
                groupId,
              ),
            );
          }
        } else {
          activities.push(cashAct(cashAccountId, "WITHDRAWAL", dt, absAmt, desc + timeTag(dt)));
        }
        continue;
      }

      if (typ === "TRANSFER_INBOUND" || typ === "TRANSFER_INSTANT_INBOUND") {
        activities.push(
          cashAct(
            cashAccountId,
            amt >= 0 ? "DEPOSIT" : "WITHDRAWAL",
            dt,
            absAmt,
            (cpname ? `${desc} (${cpname})` : desc) + timeTag(dt),
          ),
        );
        continue;
      }

      if (typ === "TRANSFER_OUTBOUND" || typ === "TRANSFER_INSTANT_OUTBOUND") {
        const match = matchPattern(cpiban, desc, transferPatterns);

        if (match) {
          const groupId = match.destinationAccountId ? `xfer-${r.transaction_id}` : undefined;
          activities.push(
            cashAct(
              cashAccountId,
              "TRANSFER_OUT",
              dt,
              absAmt,
              `-> ${match.label}: ${desc}` + (cpname ? ` (${cpname})` : "") + timeTag(dt),
              undefined,
              groupId,
            ),
          );
          if (match.destinationAccountId) {
            activities.push(
              cashAct(
                match.destinationAccountId,
                "TRANSFER_IN",
                dt,
                absAmt,
                `<- TR: ${desc}${timeTag(dt)}`,
                undefined,
                groupId,
              ),
            );
          }
        } else {
          activities.push(
            cashAct(cashAccountId, "WITHDRAWAL", dt, absAmt, (cpname ? `${desc} (${cpname})` : desc) + timeTag(dt)),
          );
        }
        continue;
      }

      skipped.push({
        datetime: dt,
        type: typ,
        category,
        description: desc,
        reason: `Unknown CASH type: ${typ}`,
      });
      continue;
    }

    skipped.push({
      datetime: dt,
      type: typ,
      category,
      description: desc,
      reason: `Unknown category: ${category}`,
    });
  }

  // Sort by date and assign line numbers
  activities.sort((a, b) => {
    const da = new Date(a.date as string).getTime();
    const db = new Date(b.date as string).getTime();
    return da - db;
  });
  activities.forEach((a, i) => {
    a.lineNumber = i + 1;
  });

  return { activities, skipped };
}

// ─── Rows already imported with a different text ─────────────────────────────
//
// Wealthfolio's duplicate check hashes the comment, and Trade Republic can fill in or change a row's name, MCC code or
// description between two exports. The same transaction then gets a new comment, checkImport doesn't recognise it and
// it would be imported twice. TR datetimes are precise enough to identify it: an existing activity on the same account
// with the same type, currency, amount (quantity for trades, which carry no amount) and instant is the same one.
// Returns the activities with duplicateOfId set on those rows. Each existing activity is used once, and never if
// checkImport already paired it with another row.
export function markExistingByInstant(
  activities: ActivityImport[],
  existing: ActivityDetails[],
): ActivityImport[] {
  const used = new Set(activities.map((a) => a.duplicateOfId).filter(Boolean));
  const key = (a: ActivityImport | ActivityDetails) =>
    [a.accountId, a.activityType, a.currency, new Date(a.date ?? 0).getTime()].join("|");
  const byKey = new Map<string, ActivityDetails[]>();
  for (const d of existing) byKey.set(key(d), [...(byKey.get(key(d)) ?? []), d]);

  return activities.map((a) => {
    if (a.duplicateOfId) return a;
    const match = byKey.get(key(a))?.find(
      (d) =>
        !used.has(d.id) &&
        (a.amount ? cents(d.amount) === cents(a.amount) : Number(d.quantity) === Number(a.quantity)),
    );
    if (!match) return a;
    used.add(match.id);
    return { ...a, duplicateOfId: match.id };
  });
}

// ─── Deposits already imported from the destination bank ─────────────────────
//
// The destination account may get its movements from another source (a bank connection such as SimpleFIN, a bank CSV
// import, a custom sync) more often than this CSV is imported, so the credit for a matched transfer pattern can
// already be in Wealthfolio as a DEPOSIT. Most bank feeds don't say the money came from Trade Republic.
// The pattern's TRANSFER_IN then replaces that DEPOSIT (same account, amount and currency, booked within
// BANK_MATCH_DAYS) instead of creating a second activity for the same money. Only imported or synced deposits are
// candidates: ones entered by hand (sourceSystem MANUAL, or none) are left alone.
export const NON_IMPORTED_SOURCES = ["MANUAL", "GENERATED"];
export const isImportedDeposit = (d: ActivityDetails): boolean =>
  d.activityType === "DEPOSIT" &&
  !!d.sourceSystem &&
  !NON_IMPORTED_SOURCES.includes(d.sourceSystem.toUpperCase());
export const BANK_MATCH_DAYS = 5;

const cents = (v: string | number | null | undefined): number => Math.round(Math.abs(Number(v ?? 0)) * 100);
// Calendar days between two dates (bank feeds often book at noon or midnight, TR keeps the exact time)
const dayDiff = (a: Date | string | undefined, b: Date | string | undefined): number => {
  const day = (v: Date | string | undefined) => Date.parse(new Date(v ?? 0).toISOString().slice(0, 10));
  return Math.abs(day(a) - day(b)) / 86_400_000;
};

// activities: checkImport output; deposits: existing activities on the destination accounts.
// -> lineNumber of each pattern TRANSFER_IN -> the imported DEPOSIT it replaces. Closest dates pair first and each
// deposit is used once, so two equal transfers a few days apart each get their own deposit.
export function matchBankDeposits(
  activities: ActivityImport[],
  deposits: ActivityDetails[],
  config: AddonSettings,
): Map<number, ActivityDetails> {
  const transfers = activities.filter(
    (a) =>
      a.activityType === "TRANSFER_IN" &&
      a.lineNumber != null &&
      !a.duplicateOfId &&
      a.accountId !== config.cashAccountId &&
      a.accountId !== config.portfolioAccountId,
  );
  const candidates = deposits.filter(isImportedDeposit);
  const pairs = transfers
    .flatMap((a) =>
      candidates
        .filter(
          (d) =>
            d.accountId === a.accountId &&
            d.currency === a.currency &&
            cents(d.amount) === cents(a.amount) &&
            dayDiff(d.date, a.date) <= BANK_MATCH_DAYS,
        )
        .map((d) => ({ line: a.lineNumber as number, d, diff: dayDiff(d.date, a.date) })),
    )
    .sort((x, y) => x.diff - y.diff);
  const used = new Set<string>();
  const matches = new Map<number, ActivityDetails>();
  for (const { line, d } of pairs) {
    if (matches.has(line) || used.has(d.id)) continue;
    used.add(d.id);
    matches.set(line, d);
  }
  return matches;
}

// ─── Re-linking updated transfer legs ────────────────────────────────────────
//
// Wealthfolio's activity update ignores sourceGroupId, so a transfer leg written through update() (a re-imported
// duplicate, or an existing deposit turned into a TRANSFER_IN) keeps whatever link it had before. Its other leg may
// then sit alone in the group, which Wealthfolio reports as an incomplete transfer and counts as spending/income.
// After an import, every group with an updated leg is linked explicitly through the host's linkTransfer.
export interface WrittenTransferLeg {
  groupId: string;
  activityType: string;
  activityId: string;
  updated: boolean;
}

// -> [TRANSFER_OUT id, TRANSFER_IN id] for each group that has exactly one leg of each and at least one updated leg.
export function transferPairsToLink(legs: WrittenTransferLeg[]): [string, string][] {
  const groups = new Map<string, WrittenTransferLeg[]>();
  for (const leg of legs) {
    if (leg.activityType !== "TRANSFER_OUT" && leg.activityType !== "TRANSFER_IN") continue;
    groups.set(leg.groupId, [...(groups.get(leg.groupId) ?? []), leg]);
  }
  const pairs: [string, string][] = [];
  for (const group of groups.values()) {
    const outs = group.filter((l) => l.activityType === "TRANSFER_OUT");
    const ins = group.filter((l) => l.activityType === "TRANSFER_IN");
    if (outs.length !== 1 || ins.length !== 1) continue;
    if (!outs[0].updated && !ins[0].updated) continue;
    pairs.push([outs[0].activityId, ins[0].activityId]);
  }
  return pairs;
}

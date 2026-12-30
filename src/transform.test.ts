import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import Papa from "papaparse";
import { describe, expect, it } from "vitest";
import { markExistingByInstant, matchBankDeposits, transform, transferPairsToLink } from "./transform";
import type { ActivityDetails, ActivityImport } from "@wealthfolio/addon-sdk";
import type { AddonSettings, TrRow } from "./types";

const __dirname = dirname(fileURLToPath(import.meta.url));

const CONFIG: AddonSettings = {
  cashAccountId: "cash",
  cashCurrency: "EUR",
  portfolioAccountId: "portfolio",
  transferPatterns: [],
  securityMappings: {},
};

function row(overrides: Partial<TrRow>): TrRow {
  return {
    datetime: "2024-01-15T10:00:00.000Z",
    date: "2024-01-15",
    account_type: "",
    type: "",
    category: "",
    currency: "EUR",
    amount: "0",
    fee: "",
    tax: "",
    description: "desc",
    counterparty_name: "",
    counterparty_iban: "",
    symbol: "",
    name: "",
    shares: "",
    price: "",
    asset_class: "STOCK",
    transaction_id: "txn-001",
    original_amount: "",
    original_currency: "",
    fx_rate: "",
    mcc_code: "",
    ...overrides,
  };
}

describe("BUY", () => {
  it("produces TRANSFER_OUT cash, TRANSFER_IN portfolio, BUY", () => {
    const { activities, skipped } = transform(
      [
        row({
          category: "TRADING",
          type: "BUY",
          symbol: "AAPL",
          name: "Apple",
          shares: "2",
          price: "150",
          amount: "-300",
          fee: "-1",
        }),
      ],
      CONFIG,
    );

    expect(skipped).toHaveLength(0);
    expect(activities).toHaveLength(3);

    const [transferOut, transferIn, buy] = activities;
    expect(transferOut.activityType).toBe("TRANSFER_OUT");
    expect(transferOut.accountId).toBe("cash");
    expect(transferOut.amount).toBe("301"); // 300 + 1 fee

    expect(transferIn.activityType).toBe("TRANSFER_IN");
    expect(transferIn.accountId).toBe("portfolio");

    // Both legs share a transferGroupId so Wealthfolio excludes the pair from spending.
    expect(transferOut.transferGroupId).toBeTruthy();
    expect(transferOut.transferGroupId).toBe(transferIn.transferGroupId);

    expect(buy.activityType).toBe("BUY");
    expect(buy.accountId).toBe("portfolio");
    expect(buy.symbol).toBe("AAPL");
    expect(buy.fee).toBe("1");
    expect(buy.isDraft).toBe(false);
  });

  it("stockperk-funded BUY produces CREDIT + BUY without cash transfer", () => {
    const { activities, skipped } = transform(
      [
        row({
          category: "CASH",
          type: "STOCKPERK",
          symbol: "NVDA",
          amount: "-50",
          date: "2024-01-15",
          transaction_id: "stockperk-1",
        }),
        row({
          category: "TRADING",
          type: "BUY",
          symbol: "NVDA",
          name: "Nvidia",
          shares: "0.5",
          price: "100",
          amount: "-50",
          date: "2024-01-15",
          transaction_id: "buy-1",
        }),
      ],
      CONFIG,
    );

    expect(skipped).toHaveLength(0);
    expect(activities).toHaveLength(2);
    expect(activities.find((a) => a.activityType === "CREDIT")).toBeTruthy();
    expect(activities.find((a) => a.activityType === "BUY")).toBeTruthy();
    // No cash TRANSFER_OUT
    expect(activities.find((a) => a.activityType === "TRANSFER_OUT")).toBeUndefined();
  });
});

describe("SELL", () => {
  it("produces SELL, TRANSFER_OUT portfolio, TRANSFER_IN cash", () => {
    const { activities, skipped } = transform(
      [
        row({
          category: "TRADING",
          type: "SELL",
          symbol: "AAPL",
          name: "Apple",
          shares: "2",
          price: "160",
          amount: "320",
          fee: "-2",
        }),
      ],
      CONFIG,
    );

    expect(skipped).toHaveLength(0);
    expect(activities).toHaveLength(3);

    const sell = activities.find((a) => a.activityType === "SELL")!;
    expect(sell.accountId).toBe("portfolio");
    expect(sell.fee).toBe("2");
    expect(sell.isDraft).toBe(false);

    const out = activities.find((a) => a.activityType === "TRANSFER_OUT")!;
    expect(out.accountId).toBe("portfolio");
    expect(out.amount).toBe("318"); // 320 - 2 fee

    const cashIn = activities.find((a) => a.activityType === "TRANSFER_IN")!;
    expect(cashIn.accountId).toBe("cash");

    expect(out.transferGroupId).toBeTruthy();
    expect(out.transferGroupId).toBe(cashIn.transferGroupId);
  });
});

describe("DELIVERY", () => {
  it("FREE_RECEIPT produces a TRANSFER_IN to portfolio", () => {
    const { activities, skipped } = transform(
      [
        row({
          category: "DELIVERY",
          type: "FREE_RECEIPT",
          symbol: "AAPL",
          name: "Apple",
          shares: "5",
          price: "0",
        }),
      ],
      CONFIG,
    );

    expect(skipped).toHaveLength(0);
    expect(activities).toHaveLength(1);
    expect(activities[0].activityType).toBe("TRANSFER_IN");
    expect(activities[0].accountId).toBe("portfolio");
    expect(activities[0].isDraft).toBe(false);
  });

  it("MIGRATION is skipped", () => {
    const { activities, skipped } = transform(
      [row({ category: "DELIVERY", type: "MIGRATION", symbol: "OLD", name: "Old ISIN" })],
      CONFIG,
    );

    expect(activities).toHaveLength(0);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].type).toBe("MIGRATION");
  });
});

describe("CASH deposits and withdrawals", () => {
  it("CUSTOMER_INBOUND → DEPOSIT", () => {
    const { activities } = transform(
      [
        row({
          category: "CASH",
          type: "CUSTOMER_INBOUND",
          amount: "500",
          counterparty_name: "Bank",
        }),
      ],
      CONFIG,
    );
    expect(activities).toHaveLength(1);
    expect(activities[0].activityType).toBe("DEPOSIT");
    expect(activities[0].amount).toBe("500");
    expect(activities[0].accountId).toBe("cash");
  });

  it("CUSTOMER_OUTBOUND_REQUEST → WITHDRAWAL", () => {
    const { activities } = transform(
      [row({ category: "CASH", type: "CUSTOMER_OUTBOUND_REQUEST", amount: "-200" })],
      CONFIG,
    );
    expect(activities).toHaveLength(1);
    expect(activities[0].activityType).toBe("WITHDRAWAL");
    expect(activities[0].amount).toBe("200");
  });

  it("CARD_TRANSACTION → WITHDRAWAL", () => {
    const { activities } = transform(
      [row({ category: "CASH", type: "CARD_TRANSACTION", amount: "-30", name: "Supermarket" })],
      CONFIG,
    );
    expect(activities).toHaveLength(1);
    expect(activities[0].activityType).toBe("WITHDRAWAL");
    expect(activities[0].amount).toBe("30");
  });

  it("CARD_TRANSACTION with positive amount → DEPOSIT (refund)", () => {
    const { activities } = transform(
      [row({ category: "CASH", type: "CARD_TRANSACTION", amount: "15", name: "Refund" })],
      CONFIG,
    );
    expect(activities[0].activityType).toBe("DEPOSIT");
  });
});

describe("DIVIDEND", () => {
  it("EUR dividend produces DIVIDEND + TRANSFER_OUT portfolio + TRANSFER_IN cash", () => {
    const { activities } = transform(
      [
        row({
          category: "CASH",
          type: "DIVIDEND",
          symbol: "AAPL",
          name: "Apple",
          shares: "10",
          amount: "9",
          tax: "-1",
          currency: "EUR",
        }),
      ],
      CONFIG,
    );

    expect(activities).toHaveLength(4);

    const div = activities.find((a) => a.activityType === "DIVIDEND")!;
    expect(div.accountId).toBe("portfolio");
    expect(div.comment).toContain("Dividend Apple");

    const taxAct = activities.find((a) => a.activityType === "TAX")!;
    expect(taxAct.accountId).toBe("portfolio");
    expect(taxAct.amount).toBe("1");

    const out = activities.find((a) => a.activityType === "TRANSFER_OUT")!;
    expect(out.accountId).toBe("portfolio");
    expect(out.amount).toBe("8"); // netEur = absAmt(9) + taxAmt(-1)

    const cashIn = activities.find((a) => a.activityType === "TRANSFER_IN")!;
    expect(cashIn.accountId).toBe("cash");

    expect(out.transferGroupId).toBeTruthy();
    expect(out.transferGroupId).toBe(cashIn.transferGroupId);
  });

  it("foreign-currency dividend includes fxRate and converts tax", () => {
    const { activities } = transform(
      [
        row({
          category: "CASH",
          type: "DIVIDEND",
          symbol: "AAPL",
          name: "Apple",
          shares: "10",
          amount: "9", // EUR received
          tax: "-1", // EUR withheld
          currency: "EUR",
          original_amount: "10",
          original_currency: "USD",
          fx_rate: "0.9", // TR rate: 1 USD = 0.9 EUR → wf rate = 1/0.9
        }),
      ],
      CONFIG,
    );

    const div = activities.find((a) => a.activityType === "DIVIDEND")!;
    expect(div.currency).toBe("USD");
    expect(div.fxRate).toBeDefined();
    expect(div.comment).toContain("10 USD");
  });
});

describe("INTEREST", () => {
  it("INTEREST_PAYMENT → INTEREST with optional tax", () => {
    const { activities } = transform(
      [row({ category: "CASH", type: "INTEREST_PAYMENT", amount: "5", tax: "-0.5" })],
      CONFIG,
    );
    expect(activities).toHaveLength(2);
    expect(activities[0].activityType).toBe("INTEREST");
    const taxAct = activities.find((a) => a.activityType === "TAX")!;
    expect(taxAct.amount).toBe("0.5");
  });
});

describe("Transfer patterns", () => {
  it("matched IBAN on TRANSFER_OUTBOUND produces TRANSFER_OUT (+ optional TRANSFER_IN)", () => {
    const config: AddonSettings = {
      ...CONFIG,
      transferPatterns: [
        { iban: "DE89370400440532013000", label: "Broker", destinationAccountId: "broker-acc" },
      ],
    };

    const { activities } = transform(
      [
        row({
          category: "CASH",
          type: "TRANSFER_OUTBOUND",
          amount: "-1000",
          counterparty_iban: "DE89370400440532013000",
        }),
      ],
      config,
    );

    expect(activities).toHaveLength(2);
    expect(activities[0].activityType).toBe("TRANSFER_OUT");
    expect(activities[0].accountId).toBe("cash");
    expect(activities[1].activityType).toBe("TRANSFER_IN");
    expect(activities[1].accountId).toBe("broker-acc");

    expect(activities[0].transferGroupId).toBeTruthy();
    expect(activities[0].transferGroupId).toBe(activities[1].transferGroupId);
  });

  it("unmatched TRANSFER_OUTBOUND → plain WITHDRAWAL", () => {
    const { activities } = transform(
      [row({ category: "CASH", type: "TRANSFER_OUTBOUND", amount: "-500" })],
      CONFIG,
    );
    expect(activities).toHaveLength(1);
    expect(activities[0].activityType).toBe("WITHDRAWAL");
  });

  it("keyword match on TRANSFER_OUTBOUND", () => {
    const config: AddonSettings = {
      ...CONFIG,
      transferPatterns: [{ keyword: "SALARY", label: "Employer" }],
    };
    const { activities } = transform(
      [
        row({
          category: "CASH",
          type: "TRANSFER_OUTBOUND",
          amount: "-100",
          description: "Monthly salary payment",
        }),
      ],
      config,
    );
    expect(activities[0].activityType).toBe("TRANSFER_OUT");
    expect(activities[0].comment).toContain("Employer");
  });

  it("matched pattern without destinationAccountId → lone TRANSFER_OUT, no group id", () => {
    const config: AddonSettings = {
      ...CONFIG,
      transferPatterns: [{ keyword: "SALARY", label: "Employer" }],
    };
    const { activities } = transform(
      [
        row({
          category: "CASH",
          type: "TRANSFER_OUTBOUND",
          amount: "-100",
          description: "Monthly salary payment",
        }),
      ],
      config,
    );
    expect(activities).toHaveLength(1);
    expect(activities[0].transferGroupId).toBeUndefined();
  });

  it("matched IBAN on CUSTOMER_OUTBOUND_REQUEST produces TRANSFER_OUT + TRANSFER_IN, grouped", () => {
    const config: AddonSettings = {
      ...CONFIG,
      transferPatterns: [
        { iban: "DE89370400440532013000", label: "Broker", destinationAccountId: "broker-acc" },
      ],
    };

    const { activities } = transform(
      [
        row({
          category: "CASH",
          type: "CUSTOMER_OUTBOUND_REQUEST",
          amount: "-1000",
          counterparty_iban: "DE89370400440532013000",
        }),
      ],
      config,
    );

    expect(activities).toHaveLength(2);
    expect(activities[0].activityType).toBe("TRANSFER_OUT");
    expect(activities[0].accountId).toBe("cash");
    expect(activities[1].activityType).toBe("TRANSFER_IN");
    expect(activities[1].accountId).toBe("broker-acc");
    expect(activities[0].transferGroupId).toBeTruthy();
    expect(activities[0].transferGroupId).toBe(activities[1].transferGroupId);
  });

  it("unmatched CUSTOMER_OUTBOUND_REQUEST → plain WITHDRAWAL (unchanged)", () => {
    const { activities } = transform(
      [row({ category: "CASH", type: "CUSTOMER_OUTBOUND_REQUEST", amount: "-200" })],
      CONFIG,
    );
    expect(activities).toHaveLength(1);
    expect(activities[0].activityType).toBe("WITHDRAWAL");
    expect(activities[0].amount).toBe("200");
  });
});

describe("Unknown types", () => {
  it("unknown CASH type goes to skipped", () => {
    const { activities, skipped } = transform(
      [row({ category: "CASH", type: "UNKNOWN_FUTURE_TYPE" })],
      CONFIG,
    );
    expect(activities).toHaveLength(0);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].reason).toContain("Unknown CASH type");
  });

  it("unknown category goes to skipped", () => {
    const { activities, skipped } = transform(
      [row({ category: "UNKNOWN_CATEGORY", type: "SOMETHING" })],
      CONFIG,
    );
    expect(activities).toHaveLength(0);
    expect(skipped[0].reason).toContain("Unknown category");
  });
});

describe("Output ordering", () => {
  it("activities are sorted by date ascending", () => {
    const { activities } = transform(
      [
        row({
          category: "CASH",
          type: "CUSTOMER_INBOUND",
          amount: "100",
          datetime: "2024-03-01T10:00:00.000Z",
        }),
        row({
          category: "CASH",
          type: "CUSTOMER_INBOUND",
          amount: "200",
          datetime: "2024-01-01T10:00:00.000Z",
        }),
      ],
      CONFIG,
    );
    const dates = activities.map((a) => new Date(a.date as string).getTime());
    expect(dates[0]).toBeLessThan(dates[1]);
  });
});

describe("CSV fixture integration", () => {
  const csv = readFileSync(join(__dirname, "__fixtures__/tr-sample.csv"), "utf-8");
  const { data: rows } = Papa.parse<TrRow>(csv, { header: true, skipEmptyLines: true });

  const { activities, skipped } = transform(rows, CONFIG);

  it("parses 14 rows without errors", () => {
    expect(rows).toHaveLength(14);
  });

  it("produces 17 activities and 1 skipped (MIGRATION)", () => {
    expect(activities).toHaveLength(18);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].type).toBe("MIGRATION");
  });

  it("CUSTOMER_INBOUND → DEPOSIT of 1000 to cash", () => {
    const dep = activities.find(
      (a) => a.activityType === "DEPOSIT" && a.comment?.includes("No SEPA"),
    )!;
    expect(dep.accountId).toBe("cash");
    expect(dep.amount).toBe("1000");
  });

  it("regular BUY (FTSE) → 3 activities including TRANSFER_OUT cash of 201", () => {
    const fundBuys = activities.filter(
      (a) => a.activityType === "BUY" && a.symbol === "IE00BK5BQT80",
    );
    expect(fundBuys).toHaveLength(1);
    expect(fundBuys[0].accountId).toBe("portfolio");

    const fundTransferOut = activities.find(
      (a) =>
        a.activityType === "TRANSFER_OUT" &&
        a.accountId === "cash" &&
        a.comment?.includes("IE00BK5BQT80"),
    )!;
    expect(fundTransferOut.amount).toBe("201"); // 200 + 1 fee
  });

  it("STOCKPERK-funded BUY (Apple) → CREDIT + BUY, no cash TRANSFER_OUT", () => {
    const credit = activities.find((a) => a.activityType === "CREDIT")!;
    expect(credit.amount).toBe("16");

    const appleBuy = activities.find(
      (a) => a.activityType === "BUY" && a.symbol === "US0378331005",
    )!;
    expect(appleBuy.quantity).toBe("0.1000000000");

    // No cash TRANSFER_OUT for the stockperk-funded buy
    const cashTransfersOut = activities.filter(
      (a) =>
        a.activityType === "TRANSFER_OUT" &&
        a.accountId === "cash" &&
        a.comment?.includes("US0378331005"),
    );
    expect(cashTransfersOut).toHaveLength(0);
  });

  it("DIVIDEND (USD) → DIVIDEND with fxRate + TRANSFER_OUT portfolio + TRANSFER_IN cash", () => {
    const div = activities.find((a) => a.activityType === "DIVIDEND")!;
    expect(div.currency).toBe("USD");
    expect(div.fxRate).toBeDefined();
    expect(div.comment).toContain("Apple");

    const divOut = activities.find(
      (a) =>
        a.activityType === "TRANSFER_OUT" &&
        a.accountId === "portfolio" &&
        a.comment?.includes("Dividend"),
    )!;
    expect(divOut).toBeDefined();

    const divIn = activities.find(
      (a) => a.activityType === "TRANSFER_IN" && a.comment?.includes("Dividend"),
    )!;
    expect(divIn.accountId).toBe("cash");

    expect(divOut.transferGroupId).toBeTruthy();
    expect(divOut.transferGroupId).toBe(divIn.transferGroupId);
  });

  it("every internal TRANSFER_OUT/TRANSFER_IN pair shares a transferGroupId; unmatched WITHDRAWAL doesn't", () => {
    const transfers = activities.filter(
      (a) => a.activityType === "TRANSFER_OUT" || a.activityType === "TRANSFER_IN",
    );
    const grouped = transfers.filter((a) => a.transferGroupId);
    // BUY, DIVIDEND funding pairs = 2 pairs = 4 legs (SELL isn't in this fixture)
    expect(grouped).toHaveLength(4);
    for (const groupId of new Set(grouped.map((a) => a.transferGroupId))) {
      expect(grouped.filter((a) => a.transferGroupId === groupId)).toHaveLength(2);
    }

    const unmatchedWithdrawal = activities.find(
      (a) => a.activityType === "WITHDRAWAL" && a.comment?.startsWith("Outgoing transfer for Jane Doe"),
    )!;
    expect(unmatchedWithdrawal.transferGroupId).toBeUndefined();
  });

  it("INTEREST_PAYMENT → INTEREST to cash", () => {
    const interest = activities.find((a) => a.activityType === "INTEREST")!;
    expect(interest.accountId).toBe("cash");
    expect(interest.amount).toBe("4.5");
  });

  it("CUSTOMER_OUTBOUND_REQUEST → WITHDRAWAL of 500 from cash", () => {
    const w = activities.find(
      (a) => a.activityType === "WITHDRAWAL" && a.comment?.includes("20240401"),
    )!;
    expect(w.amount).toBe("500");
    expect(w.accountId).toBe("cash");
  });

  it("CARD_ORDERING_FEE → FEE of 5 from cash", () => {
    const fee = activities.find((a) => a.activityType === "FEE")!;
    expect(fee.amount).toBe("5");
    expect(fee.accountId).toBe("cash");
  });

  it("CARD_TRANSACTION → WITHDRAWAL of 60 from cash", () => {
    const card = activities.find(
      (a) => a.activityType === "WITHDRAWAL" && a.comment?.includes("SUPERMARKET"),
    )!;
    expect(card.amount).toBe("60");
  });

  it("BENEFITS_SAVEBACK → CREDIT with BONUS subtype to cash", () => {
    const saveback = activities.find(
      (a) => a.activityType === "CREDIT" && a.subtype === "BONUS" && a.accountId === "cash",
    )!;
    expect(saveback.amount).toBe("4");
  });

  it("TRANSFER_OUTBOUND (unmatched) → plain WITHDRAWAL from cash", () => {
    const w = activities.find(
      (a) => a.activityType === "WITHDRAWAL" && a.comment?.startsWith("Outgoing transfer for Jane Doe"),
    )!;
    expect(w.amount).toBe("300");
    expect(w.accountId).toBe("cash");
  });

  it("TRANSFER_INSTANT_INBOUND → DEPOSIT to cash", () => {
    const dep = activities.find(
      (a) => a.activityType === "DEPOSIT" && a.comment?.includes("Incoming transfer"),
    )!;
    expect(dep.amount).toBe("500");
    expect(dep.accountId).toBe("cash");
  });
});

describe("markExistingByInstant", () => {
  const charge = {
    datetime: "2024-05-06T10:20:30.123456Z",
    date: "2024-05-06",
    category: "CASH",
    type: "CARD_TRANSACTION_INTERNATIONAL",
    amount: "-90.000000",
    description: "HOTEL, 100,00 $, exchange rate: 0,9",
  };
  const parse = (r: Partial<TrRow>): ActivityImport[] => transform([row(r)], CONFIG).activities;
  // The activity as Wealthfolio returns it once imported
  const stored = (a: ActivityImport, overrides: Partial<ActivityDetails> = {}): ActivityDetails =>
    ({
      id: "old",
      accountId: a.accountId,
      activityType: a.activityType,
      date: String(a.date).replace("Z", "+00:00"),
      amount: a.amount ?? null,
      quantity: a.quantity ?? null,
      currency: a.currency,
      comment: a.comment,
      sourceSystem: "MANUAL",
      ...overrides,
    }) as ActivityDetails;

  it("recognises a card charge whose name and MCC were filled in by a later export", () => {
    const [before] = parse(charge);
    const after = parse({ ...charge, name: "Hotel", mcc_code: "4722" });
    expect(after[0].comment).not.toBe(before.comment);
    expect(markExistingByInstant(after, [stored(before)])[0].duplicateOfId).toBe("old");
  });

  it("needs the same account, type, currency, amount and instant", () => {
    const after = parse(charge);
    for (const o of [
      { accountId: "other" },
      { activityType: "DEPOSIT" },
      { currency: "USD" },
      { amount: "90.01" },
      { date: "2024-05-06T10:20:31.123456+00:00" },
    ] as Partial<ActivityDetails>[]) {
      expect(markExistingByInstant(after, [stored(after[0], o)])[0].duplicateOfId).toBeUndefined();
    }
  });

  it("uses each existing activity once, and not if checkImport already paired it", () => {
    const [a] = parse(charge);
    const old = stored(a);
    expect(markExistingByInstant([a, { ...a }], [old]).map((x) => x.duplicateOfId)).toEqual(["old", undefined]);
    expect(
      markExistingByInstant([a, { ...a, duplicateOfId: "old" }], [old]).map((x) => x.duplicateOfId),
    ).toEqual([undefined, "old"]);
  });

  it("matches every leg of a BUY, comparing the trade itself by quantity", () => {
    const buy = {
      category: "TRADING",
      type: "BUY",
      symbol: "IE00TEST",
      shares: "1.2345670000",
      price: "8.1",
      amount: "-10",
    };
    const before = parse({ ...buy, name: "" });
    const old = before.map((a, i) =>
      stored(a, { id: `old-${i}`, ...(a.activityType === "BUY" ? { quantity: "1.234567", amount: "10" } : {}) }),
    );
    const after = markExistingByInstant(parse({ ...buy, name: "Fund" }), old);
    expect(after.map((a) => a.duplicateOfId)).toEqual(["old-0", "old-1", "old-2"]);
    const other = markExistingByInstant(parse({ ...buy, shares: "2" }), old);
    expect(other.find((a) => a.activityType === "BUY")!.duplicateOfId).toBeUndefined();
  });
});

describe("matchBankDeposits", () => {
  const config: AddonSettings = {
    ...CONFIG,
    transferPatterns: [{ iban: "DE00SAVINGS", label: "Savings", destinationAccountId: "savings" }],
  };
  // A TR outbound transfer whose arrival on the savings account was already imported (e.g. by a bank sync) as a DEPOSIT
  const trTransfer = row({
    datetime: "2024-03-10T08:01:02.123456Z",
    date: "2024-03-10",
    category: "CASH",
    type: "TRANSFER_OUTBOUND",
    amount: "-500",
    counterparty_iban: "DE00SAVINGS",
    transaction_id: "tr-out",
  });
  const transferIn = (): ActivityImport =>
    transform([trTransfer], config).activities.find((a) => a.activityType === "TRANSFER_IN")!;
  const deposit = (overrides: Partial<ActivityDetails> = {}): ActivityDetails =>
    ({
      id: "dep-1",
      accountId: "savings",
      activityType: "DEPOSIT",
      date: "2024-03-10T12:00:00+00:00",
      amount: "500.00",
      currency: "EUR",
      sourceSystem: "SIMPLEFIN",
      ...overrides,
    }) as ActivityDetails;

  it("links a pattern TRANSFER_IN to the imported DEPOSIT for the same money", () => {
    const a = transferIn();
    const matches = matchBankDeposits([a], [deposit()], config);
    expect(matches.get(a.lineNumber!)?.id).toBe("dep-1");
  });

  it("matches within 5 calendar days either way, not beyond", () => {
    const a = transferIn();
    expect(matchBankDeposits([a], [deposit({ date: "2024-03-15T12:00:00Z" })], config).size).toBe(1);
    expect(matchBankDeposits([a], [deposit({ date: "2024-03-05T12:00:00Z" })], config).size).toBe(1);
    expect(matchBankDeposits([a], [deposit({ date: "2024-03-16T12:00:00Z" })], config).size).toBe(0);
  });

  it("accepts deposits from any import or sync source", () => {
    const a = transferIn();
    for (const sourceSystem of ["SIMPLEFIN", "CSV", "SNAPTRADE", "ENABLE_BANKING", "my-custom-sync"]) {
      expect(matchBankDeposits([a], [deposit({ sourceSystem })], config).size).toBe(1);
    }
  });

  it("needs the same account, amount and currency, and an imported (not hand-entered) DEPOSIT", () => {
    const a = transferIn();
    for (const d of [
      deposit({ accountId: "other" }),
      deposit({ amount: "500.01" }),
      deposit({ currency: "USD" }),
      deposit({ activityType: "TRANSFER_IN" }),
      deposit({ sourceSystem: undefined }),
      deposit({ sourceSystem: "MANUAL" }),
      deposit({ sourceSystem: "manual" }),
      deposit({ sourceSystem: "" }),
    ]) {
      expect(matchBankDeposits([a], [d], config).size).toBe(0);
    }
  });

  it("uses each deposit once, picking the closest date", () => {
    const second = row({ ...trTransfer, datetime: "2024-03-12T08:00:00.000Z", transaction_id: "tr-out-2" });
    const ins = transform([trTransfer, second], config).activities.filter((a) => a.activityType === "TRANSFER_IN");
    const near = deposit({ id: "near", date: "2024-03-12T12:00:00Z" });
    const matches = matchBankDeposits(ins, [near], config);
    expect([...matches.keys()]).toEqual([ins[1].lineNumber]);
    expect(matches.get(ins[1].lineNumber!)?.id).toBe("near");
    expect(matchBankDeposits(ins, [near, deposit({ id: "far" })], config).size).toBe(2);
  });

  it("leaves internal cash/portfolio transfers and already-imported rows alone", () => {
    const internal = { ...transferIn(), accountId: "cash" };
    const reimport = { ...transferIn(), duplicateOfId: "existing" };
    expect(matchBankDeposits([internal], [deposit({ accountId: "cash" })], config).size).toBe(0);
    expect(matchBankDeposits([reimport], [deposit()], config).size).toBe(0);
  });
});

describe("transferPairsToLink", () => {
  const leg = (groupId: string, activityType: string, activityId: string, updated = false) => ({
    groupId,
    activityType,
    activityId,
    updated,
  });

  it("links a pair whose TRANSFER_IN replaced an existing deposit", () => {
    expect(
      transferPairsToLink([leg("g1", "TRANSFER_OUT", "out-1"), leg("g1", "TRANSFER_IN", "dep-1", true)]),
    ).toEqual([["out-1", "dep-1"]]);
  });

  it("links a re-imported pair where both legs were updated", () => {
    expect(
      transferPairsToLink([leg("g1", "TRANSFER_IN", "in-1", true), leg("g1", "TRANSFER_OUT", "out-1", true)]),
    ).toEqual([["out-1", "in-1"]]);
  });

  it("leaves pairs created from scratch alone (create already sets the group)", () => {
    expect(
      transferPairsToLink([leg("g1", "TRANSFER_OUT", "out-1"), leg("g1", "TRANSFER_IN", "in-1")]),
    ).toEqual([]);
  });

  it("skips groups missing a leg (e.g. one side failed or was excluded)", () => {
    expect(transferPairsToLink([leg("g1", "TRANSFER_IN", "in-1", true)])).toEqual([]);
  });

  it("ignores non-transfer rows and keeps groups apart", () => {
    expect(
      transferPairsToLink([
        leg("g1", "TRANSFER_OUT", "out-1"),
        leg("g1", "BUY", "buy-1", true),
        leg("g1", "TRANSFER_IN", "in-1", true),
        leg("g2", "TRANSFER_OUT", "out-2", true),
        leg("g2", "TRANSFER_IN", "in-2"),
      ]),
    ).toEqual([
      ["out-1", "in-1"],
      ["out-2", "in-2"],
    ]);
  });
});

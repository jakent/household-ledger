import { describe, expect, it } from "vitest";
import { renderPreview, type PreviewInput } from "../src/mcp/preview";

const A = "PARTY_A";
const B = "PARTY_B";
const C = "PARTY_C";

const base = (over: Partial<PreviewInput["entry"]> = {}): PreviewInput["entry"] => ({
  id: "DRAFT1",
  kind: "expense",
  status: "draft",
  date: "2026-12-12",
  amountCents: 14237,
  description: "Electric",
  payerPartyId: A,
  payeePartyId: null,
  paidByPersonId: "SAM",
  settlementMethod: null,
  sourceAgent: "Claude phone",
  sourceChat: "December YNAB review",
  ynabTransactionId: "8f2c",
  categoryId: "UTIL",
  scheduleId: null,
  dueDate: null,
  shares: [
    { partyId: A, rule: "remainder", owedCents: 7119 },
    { partyId: B, rule: { rule: "fraction", numerator: 1, denominator: 2 }, owedCents: 7118 },
  ],
  ...over,
});

const input = (over: Partial<PreviewInput> = {}): PreviewInput => ({
  entry: base(),
  parties: { [A]: "Riverside", [B]: "Hilltop", [C]: "Elm" },
  people: { SAM: "Sam" },
  categories: { UTIL: { name: "Utilities", shares: { [B]: { rule: "fraction", numerator: 1, denominator: 2 } } } },
  schedule: null,
  balance: { now: [{ debtorPartyId: B, creditorPartyId: A, cents: 21000 }], after: [{ debtorPartyId: B, creditorPartyId: A, cents: 28118 }] },
  nearDuplicates: [],
  ...over,
});

describe("renderPreview", () => {
  it("renders the spec's shape: summary, each Share with its rule and default, Source, Balance, warnings", () => {
    const p = renderPreview(
      input({ nearDuplicates: [{ id: "OLD1", date: "2026-12-11", amountCents: 14237, description: "Electric" }] }),
    );
    expect(p.text).toBe(
      [
        "Draft DRAFT1: Electric $142.37, paid by Riverside (Sam), Utilities, 2026-12-12",
        "  Hilltop owes $71.18 (1/2, Utilities default)",
        '  Source: Claude phone · "December YNAB review" · YNAB 8f2c',
        "  Balance: Hilltop owes Riverside $210.00 → $281.18 after confirm",
        "  ⚠ Shares come from the Utilities default",
        "  ⚠ Possible duplicate: OLD1 Electric $142.37 on 2026-12-11",
      ].join("\n"),
    );
    expect(p.warnings.map((w) => w.code)).toEqual(["category_default_used", "possible_duplicate"]);
  });

  it("shows an explicit Share without the default, and an exact amount as such", () => {
    const p = renderPreview(
      input({ entry: base({ shares: [{ partyId: A, rule: "remainder", owedCents: 9237 }, { partyId: B, rule: { rule: "amount", amountCents: 5000 }, owedCents: 5000 }] }) }),
    );
    expect(p.text).toContain("  Hilltop owes $50.00 (exact)\n");
    expect(p.warnings).toEqual([]);
    expect(p.text).not.toContain("⚠");
  });

  it("lists every non-paying Party's Share", () => {
    const p = renderPreview(
      input({
        entry: base({ shares: [{ partyId: A, rule: "remainder", owedCents: 4745 }, { partyId: B, rule: { rule: "fraction", numerator: 1, denominator: 3 }, owedCents: 4746 }, { partyId: C, rule: { rule: "fraction", numerator: 1, denominator: 3 }, owedCents: 4746 }] }),
        balance: { now: [], after: [{ debtorPartyId: B, creditorPartyId: A, cents: 4746 }, { debtorPartyId: C, creditorPartyId: A, cents: 4746 }] },
      }),
    );
    expect(p.text).toContain("  Hilltop owes $47.46 (1/3)");
    expect(p.text).toContain("  Elm owes $47.46 (1/3)");
    expect(p.text).toContain("  Balance: Hilltop and Riverside are square → Hilltop owes Riverside $47.46 after confirm");
    expect(p.text).toContain("  Balance: Elm and Riverside are square → Elm owes Riverside $47.46 after confirm");
  });

  it("says the full sentence when the Balance flips direction", () => {
    const p = renderPreview(input({ balance: { now: [{ debtorPartyId: A, creditorPartyId: B, cents: 3000 }], after: [{ debtorPartyId: B, creditorPartyId: A, cents: 4118 }] } }));
    expect(p.text).toContain("  Balance: Riverside owes Hilltop $30.00 → Hilltop owes Riverside $41.18 after confirm");
  });

  it("names a linked Schedule and its Due date", () => {
    const p = renderPreview(input({ entry: base({ scheduleId: "SCH", dueDate: "2026-12-01" }), schedule: { description: "Rent" } }));
    expect(p.text).toContain('  ⚠ Linked to Schedule "Rent", Due date 2026-12-01');
    expect(p.warnings).toContainEqual({ code: "linked_schedule", scheduleId: "SCH", description: "Rent", dueDate: "2026-12-01" });
  });

  it("omits what is missing: no Source line without a Source, no Category, no paying Person", () => {
    const p = renderPreview(input({ entry: base({ sourceAgent: null, sourceChat: null, ynabTransactionId: null, categoryId: null, paidByPersonId: null }) }));
    expect(p.text.split("\n")[0]).toBe("Draft DRAFT1: Electric $142.37, paid by Riverside, 2026-12-12");
    expect(p.text).not.toContain("Source:");
    expect(p.warnings).toEqual([]);
  });

  it("renders a Settlement with no Shares", () => {
    const p = renderPreview(
      input({
        entry: base({ kind: "settlement", description: "", amountCents: 5000, payeePartyId: A, payerPartyId: B, paidByPersonId: null, categoryId: null, settlementMethod: "venmo", shares: [], sourceChat: null, ynabTransactionId: null }),
        balance: { now: [{ debtorPartyId: B, creditorPartyId: A, cents: 21000 }], after: [{ debtorPartyId: B, creditorPartyId: A, cents: 16000 }] },
      }),
    );
    expect(p.text).toBe(
      ["Draft DRAFT1: Settlement $50.00, Hilltop paid Riverside (venmo), 2026-12-12", "  Source: Claude phone", "  Balance: Hilltop owes Riverside $210.00 → $160.00 after confirm"].join("\n"),
    );
  });

  it("a confirmed Entry is an Entry, with no Balance line", () => {
    const p = renderPreview(input({ entry: base({ status: "confirmed" }), balance: null }));
    expect(p.text.startsWith("Entry DRAFT1:")).toBe(true);
    expect(p.text).not.toContain("Balance:");
  });
});

describe("the Category default label", () => {
  const third = (ruleForC: PreviewInput["entry"]["shares"][number]["rule"]) =>
    input({
      entry: base({
        shares: [
          { partyId: A, rule: "remainder", owedCents: 4745 },
          { partyId: B, rule: { rule: "fraction", numerator: 1, denominator: 3 }, owedCents: 4746 },
          { partyId: C, rule: ruleForC, owedCents: 4746 },
        ],
      }),
      categories: { UTIL: { name: "Utilities", shares: { [B]: { rule: "fraction", numerator: 1, denominator: 3 }, [C]: { rule: "fraction", numerator: 1, denominator: 3 } } } },
      balance: null,
    });

  it("is used when every non-paying Party's Share matches", () => {
    const p = renderPreview(third({ rule: "fraction", numerator: 1, denominator: 3 }));
    expect(p.text).toContain("Hilltop owes $47.46 (1/3, Utilities default)");
    expect(p.text).toContain("Elm owes $47.46 (1/3, Utilities default)");
    expect(p.warnings.map((w) => w.code)).toEqual(["category_default_used"]);
  });

  it("is not used when only some of them match", () => {
    const p = renderPreview(third({ rule: "amount", amountCents: 4746 }));
    expect(p.text).not.toContain("default");
    expect(p.warnings).toEqual([]);
  });
});

describe("renderPreview of a Settlement", () => {
  it("includes the description when there is one", () => {
    const p = renderPreview(input({ entry: base({ kind: "settlement", description: "December rent", amountCents: 5000, payeePartyId: A, payerPartyId: B, shares: [], categoryId: null }), balance: null }));
    expect(p.text.split("\n")[0]).toBe('Draft DRAFT1: Settlement $50.00 "December rent", Hilltop paid Riverside, 2026-12-12');
  });
});

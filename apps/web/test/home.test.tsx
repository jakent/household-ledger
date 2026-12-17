import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CASEY, FakeLedger, HILLTOP, RIVERSIDE, entry, flag, gate } from "./fakeApi";
import { renderApp } from "./render";

describe("Home", () => {
  it("says what you owe the other Party when your Party is the debtor", async () => {
    const ledger = new FakeLedger();
    ledger.balance = { pairs: [{ debtorPartyId: RIVERSIDE, creditorPartyId: HILLTOP, cents: 4237 }], draftCount: 0, openFlagCount: 0 };
    renderApp("/", ledger);
    const balance = await screen.findByRole("region", { name: "Balance" });
    expect(await within(balance).findByText("You owe Hilltop")).toBeInTheDocument();
    expect(screen.getByText("$42.37")).toBeInTheDocument();
  });

  it("says what the other Party owes you when your Party is the creditor", async () => {
    const ledger = new FakeLedger();
    ledger.balance = { pairs: [{ debtorPartyId: HILLTOP, creditorPartyId: RIVERSIDE, cents: 123456 }], draftCount: 0, openFlagCount: 0 };
    renderApp("/", ledger);
    expect(await screen.findByText("Hilltop owes you")).toBeInTheDocument();
    expect(screen.getByText("$1,234.56")).toBeInTheDocument();
  });

  it("says you are square when the loaded Balance has no pairs", async () => {
    renderApp("/");
    expect(await screen.findByText("All square")).toBeInTheDocument();
  });

  it("shows a loading state, never All square, while the Balance loads", async () => {
    const ledger = new FakeLedger();
    const held = gate();
    ledger.balance = { pairs: [{ debtorPartyId: RIVERSIDE, creditorPartyId: HILLTOP, cents: 4237 }], draftCount: 0, openFlagCount: 0 };
    ledger.overrides.push((c) => (c.path === "/api/balance" ? held.promise.then(() => ledger.json(ledger.balance)) : undefined));
    renderApp("/", ledger);
    const balance = await screen.findByRole("region", { name: "Balance" });
    expect(await within(balance).findByRole("status")).toHaveTextContent(/Loading/);
    expect(screen.queryByText("All square")).toBeNull();
    held.open();
    expect(await within(balance).findByText("You owe Hilltop")).toBeInTheDocument();
    expect(screen.queryByText("All square")).toBeNull();
  });

  it("shows the error and a Retry, never All square, when the Balance fails", async () => {
    const ledger = new FakeLedger();
    let failing = true;
    ledger.overrides.push((c) => (c.path === "/api/balance" && failing ? ledger.error(500, "boom", "The ledger is down.") : undefined));
    const { user } = renderApp("/", ledger);
    const balance = await screen.findByRole("region", { name: "Balance" });
    expect(await within(balance).findByRole("alert")).toHaveTextContent("The ledger is down.");
    expect(screen.queryByText("All square")).toBeNull();
    failing = false;
    await user.click(within(balance).getByRole("button", { name: "Retry" }));
    expect(await within(balance).findByText("All square")).toBeInTheDocument();
  });

  it("names both Parties in the header", async () => {
    renderApp("/");
    const balance = await screen.findByRole("region", { name: "Balance" });
    expect(await within(balance).findByText("Riverside ⇄ Hilltop")).toBeInTheDocument();
  });

  it("offers Record Settlement, which opens the Add page on a Settlement", async () => {
    const ledger = new FakeLedger();
    ledger.balance = { pairs: [{ debtorPartyId: RIVERSIDE, creditorPartyId: HILLTOP, cents: 5000 }], draftCount: 0, openFlagCount: 0 };
    const { user, history } = renderApp("/", ledger);
    await user.click(await screen.findByRole("link", { name: "Record Settlement" }));
    expect(history.location.pathname).toBe("/add");
    expect(history.location.search).toContain("settlement");
  });

  it("lists Drafts and Entries with an open Flag under Needs a look", async () => {
    const ledger = new FakeLedger();
    ledger.entries = [
      entry({ id: "d1", status: "draft", description: "Electric bill", amountCents: 8800, sourceAgent: "claude-chat" }),
      entry({ id: "f1", description: "Plumber", amountCents: 25000, openFlag: flag({ entryId: "f1", raisedByPersonId: CASEY }) }),
      entry({ id: "ok", description: "Groceries ok" }),
    ];
    ledger.details["f1"] = { notes: [{ id: "note-flag-f1", entryId: "f1", authorPersonId: CASEY, channel: "ui", body: "Was this personal?", createdAt: "2026-12-11T09:00:00Z", editedAt: null, deletedAt: null }] };
    ledger.balance = { pairs: [], draftCount: 1, openFlagCount: 1 };
    renderApp("/", ledger);
    const section = await screen.findByRole("region", { name: "Needs a look (2)" });
    expect(within(section).getByText("Electric bill")).toBeInTheDocument();
    expect(within(section).getByText("Draft")).toBeInTheDocument();
    expect(within(section).getByText("Plumber")).toBeInTheDocument();
    expect(within(section).getByText("Flagged")).toBeInTheDocument();
    expect(within(section).queryByText("Groceries ok")).toBeNull();
  });

  it("shows the latest few confirmed Entries and a link to Activity", async () => {
    const ledger = new FakeLedger();
    ledger.entries = [entry({ id: "a", description: "Groceries", date: "2026-12-10" }), entry({ id: "b", description: "Cleaning service", date: "2026-12-09", amountCents: 12000 })];
    const { ledger: l } = renderApp("/", ledger);
    const latest = await screen.findByRole("region", { name: "Latest" });
    expect(await within(latest).findByText("Cleaning service")).toBeInTheDocument();
    expect(within(latest).getByText("$120.00")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /See all activity/ })).toHaveAttribute("href", "/activity");
    expect(l.called("GET", "/api/entries").at(-1)!.query.get("status")).toBe("confirmed");
  });

  it("says Nothing needs a look when nothing does", async () => {
    renderApp("/");
    const section = await screen.findByRole("region", { name: "Needs a look (0)" });
    expect(await within(section).findByText("Nothing needs a look.")).toBeInTheDocument();
  });

  it("leaves Entries pinned under Needs a look out of Latest, and still shows five", async () => {
    const ledger = new FakeLedger();
    const days = ["10", "09", "08", "07", "06", "05"];
    ledger.entries = [
      entry({ id: "f1", description: "Plumber", date: "2026-12-11", openFlag: flag({ entryId: "f1" }) }),
      ...days.map((d) => entry({ id: `e${d}`, description: `Shop ${d}`, date: `2026-12-${d}` })),
    ];
    ledger.balance = { pairs: [], draftCount: 0, openFlagCount: 1 };
    renderApp("/", ledger);
    const latest = await screen.findByRole("region", { name: "Latest" });
    expect(await within(latest).findByText("Shop 10")).toBeInTheDocument();
    expect(within(latest).queryByText("Plumber")).toBeNull();
    expect(within(latest).getAllByRole("link", { name: /Shop/ })).toHaveLength(5);
    expect(within(await screen.findByRole("region", { name: "Needs a look (1)" })).getByText("Plumber")).toBeInTheDocument();
  });

  it("shows on each Entry what you owe or are owed", async () => {
    const ledger = new FakeLedger();
    ledger.entries = [
      entry({ id: "mine", description: "I paid", date: "2026-12-10", amountCents: 10000 }),
      entry({ id: "theirs", description: "They paid", date: "2026-12-09", amountCents: 6000, payerPartyId: HILLTOP, paidByPersonId: CASEY, shares: [{ partyId: RIVERSIDE, rule: { rule: "fraction", numerator: 1, denominator: 2 }, owedCents: 3000 }, { partyId: HILLTOP, rule: "remainder", owedCents: 3000 }] }),
    ];
    renderApp("/", ledger);
    const latest = await screen.findByRole("region", { name: "Latest" });
    const mine = (await within(latest).findByText("I paid")).closest("a")!;
    const theirs = within(latest).getByText("They paid").closest("a")!;
    expect(within(mine).getByText("owed to you $50.00")).toHaveClass("owed");
    expect(within(theirs).getByText("you owe $30.00")).toHaveClass("owe");
  });
});

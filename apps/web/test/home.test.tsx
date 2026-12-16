import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CASEY, FakeLedger, HILLTOP, RIVERSIDE, entry, flag } from "./fakeApi";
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

  it("says you are square when there is no Balance", async () => {
    renderApp("/");
    expect(await screen.findByText("All square")).toBeInTheDocument();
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
    const section = (await screen.findByRole("region", { name: "Needs a look" }));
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
    expect(l.called("GET", "/api/entries")[0]!.query.get("limit")).toBe("5");
    expect(l.called("GET", "/api/entries")[0]!.query.get("status")).toBe("confirmed");
  });
});

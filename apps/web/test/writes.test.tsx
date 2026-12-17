import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FakeLedger, HILLTOP, RIVERSIDE, entry, gate } from "./fakeApi";
import { renderApp } from "./render";

const tabs = async () => within(await screen.findByRole("navigation", { name: "Tabs" }));

describe("a write to the ledger refreshes what the ledger derives", () => {
  function world() {
    const ledger = new FakeLedger();
    ledger.entries = [
      entry({ id: "d1", status: "draft", description: "Electric", sourceAgent: "claude-chat", amountCents: 6000 }),
      entry({ id: "c1", description: "Groceries", date: "2026-12-09", amountCents: 10000 }),
    ];
    ledger.balance = { pairs: [], draftCount: 1, openFlagCount: 0 };
    // Confirming the Draft is what moves the Balance and clears the badge; the fake only does it when asked.
    ledger.overrides.push((c) => {
      if (c.method === "POST" && c.path === "/api/entries/d1/confirm") ledger.balance = { pairs: [{ debtorPartyId: HILLTOP, creditorPartyId: RIVERSIDE, cents: 3000 }], draftCount: 0, openFlagCount: 0 };
      return undefined;
    });
    return ledger;
  }

  async function confirmThenGoHome() {
    const { user, ledger } = renderApp("/", world());
    const balance = await screen.findByRole("region", { name: "Balance" });
    expect(await within(balance).findByText("All square")).toBeInTheDocument();
    expect(await (await tabs()).findByRole("link", { name: "Home, 1 to look at" })).toBeInTheDocument();
    const needs = await screen.findByRole("region", { name: "Needs a look (1)" });
    await user.click(within(needs).getByText("Electric"));
    await user.click(await screen.findByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull());
    await user.click((await tabs()).getByRole("link", { name: /Home/ }));
    return { ledger };
  }

  it("refreshes the Balance", async () => {
    await confirmThenGoHome();
    const balance = await screen.findByRole("region", { name: "Balance" });
    expect(await within(balance).findByText("Hilltop owes you")).toBeInTheDocument();
    expect(within(balance).getByText("$30.00")).toBeInTheDocument();
  });

  it("refreshes the badge on Home", async () => {
    await confirmThenGoHome();
    await screen.findByRole("region", { name: "Balance" });
    expect(await (await tabs()).findByRole("link", { name: "Home" })).toBeInTheDocument();
  });

  it("refreshes Needs a look", async () => {
    await confirmThenGoHome();
    expect(await screen.findByRole("region", { name: "Needs a look (0)" })).toBeInTheDocument();
  });

  it("refreshes the Entries Latest lists", async () => {
    await confirmThenGoHome();
    const latest = await screen.findByRole("region", { name: "Latest" });
    expect(await within(latest).findByText("Electric")).toBeInTheDocument();
  });

  it("refreshes a Category's name where Entries show it, after a Category write", async () => {
    const ledger = new FakeLedger();
    ledger.entries = [entry({ id: "c1", description: "Weekly shop" })];
    const { user } = renderApp("/activity", ledger);
    expect(await screen.findByText(/Groceries · Riverside paid/)).toBeInTheDocument();
    await user.click((await tabs()).getByRole("link", { name: /Settings/ }));
    const h = within(await screen.findByRole("region", { name: "Household" }));
    await user.click(await h.findByRole("button", { name: "Edit Groceries" }));
    const name = h.getByLabelText("Category name");
    await user.clear(name);
    await user.type(name, "Food");
    await user.click(h.getByRole("button", { name: "Save Category" }));
    await h.findByText("Food");
    await user.click((await tabs()).getByRole("link", { name: /Activity/ }));
    expect(await screen.findByText(/Food · Riverside paid/)).toBeInTheDocument();
    expect(screen.queryByText(/Groceries · Riverside paid/)).toBeNull();
  });
});

describe("reads stay fresh for a while", () => {
  it("does not read Home's Balance again on every visit", async () => {
    const { user, ledger } = renderApp("/");
    await screen.findByText("All square");
    await user.click((await tabs()).getByRole("link", { name: /Activity/ }));
    await screen.findByRole("heading", { level: 1, name: "Activity" });
    await user.click((await tabs()).getByRole("link", { name: /Home/ }));
    await screen.findByText("All square");
    expect(ledger.called("GET", "/api/balance")).toHaveLength(1);
  });

  it("holds a slow read without a flash of stale data", async () => {
    const held = gate();
    const ledger = new FakeLedger();
    ledger.overrides.push((c) => (c.path === "/api/balance" ? held.promise.then(() => ledger.json(ledger.balance)) : undefined));
    renderApp("/", ledger);
    expect(screen.queryByText("All square")).toBeNull();
    held.open();
    expect(await screen.findByText("All square")).toBeInTheDocument();
  });
});

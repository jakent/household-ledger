import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeLedger, entry, flag } from "./fakeApi";
import { renderApp } from "./render";

/** jsdom has no IntersectionObserver: a stub the test can fire. */
let observers: { cb: IntersectionObserverCallback; el: Element }[] = [];
beforeEach(() => {
  observers = [];
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private cb: IntersectionObserverCallback) {}
    observe(el: Element) { observers.push({ cb: this.cb, el }); }
    unobserve() {}
    disconnect() { observers = observers.filter((o) => o.cb !== this.cb); }
    takeRecords() { return []; }
  });
});
afterEach(() => vi.unstubAllGlobals());
const scrollToEnd = () => act(() => observers.forEach((o) => o.cb([{ isIntersecting: true, target: o.el } as IntersectionObserverEntry], {} as IntersectionObserver)));

function world() {
  const ledger = new FakeLedger();
  ledger.entries = [
    entry({ id: "e1", description: "Groceries", date: "2026-12-10" }),
    entry({ id: "e2", description: "Venmo", kind: "settlement", payeePartyId: "party-hilltop", payerPartyId: "party-riverside", date: "2026-12-02", amountCents: 5000, categoryId: null }),
    entry({ id: "e3", description: "Old cleaning", date: "2026-11-20", amountCents: 12000 }),
    entry({ id: "e4", description: "Plumber", date: "2026-11-15", openFlag: flag({ entryId: "e4" }) }),
    entry({ id: "e5", description: "Electric", date: "2026-11-01", status: "draft", sourceAgent: "claude-chat" }),
  ];
  return ledger;
}

describe("Activity", () => {
  it("groups Entries by month, newest first", async () => {
    renderApp("/activity", world());
    const dec = await screen.findByRole("heading", { name: "December 2026" });
    expect(dec).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "November 2026" })).toBeInTheDocument();
    const rows = screen.getAllByRole("link", { name: /Groceries|Venmo|Old cleaning|Plumber|Electric/ }).map((r) => r.textContent);
    expect(rows[0]).toContain("Groceries");
    expect(rows[1]).toContain("Venmo");
  });

  it.each([
    ["Expenses", "kind", "expense"],
    ["Settlements", "kind", "settlement"],
    ["Flagged", "hasOpenFlag", "true"],
    ["Drafts", "status", "draft"],
    ["From agents", "hasSourceAgent", "true"],
    ["With Notes", "hasNotes", "true"],
  ])("the %s chip filters by %s", async (chip, param, value) => {
    const { user, ledger } = renderApp("/activity", world());
    await screen.findByText("Groceries");
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: chip }));
    await waitFor(() => expect(ledger.calls.at(-1)!.query.get(param)).toBe(value));
    expect(screen.getByRole("button", { name: chip })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows only the Flagged Entries under the Flagged chip", async () => {
    const { user } = renderApp("/activity", world());
    await screen.findByText("Groceries");
    await user.click(screen.getByRole("button", { name: "Flagged" }));
    await waitFor(() => expect(screen.queryByText("Groceries")).toBeNull());
    expect(screen.getByText("Plumber")).toBeInTheDocument();
  });

  it("searches as you type", async () => {
    const { user, ledger } = renderApp("/activity", world());
    await screen.findByText("Groceries");
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "plumber");
    await waitFor(() => expect(screen.queryByText("Groceries")).toBeNull());
    expect(screen.getByText("Plumber")).toBeInTheDocument();
    expect(ledger.calls.at(-1)!.query.get("text")).toBe("plumber");
  });

  it("says so when nothing matches", async () => {
    const { user } = renderApp("/activity", world());
    await screen.findByText("Groceries");
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "zzz");
    expect(await screen.findByText("Nothing matches.")).toBeInTheDocument();
  });

  it("loads the next page by cursor when the end of the list comes into view", async () => {
    const ledger = world();
    ledger.pageSize = 2;
    renderApp("/activity", ledger);
    await screen.findByText("Groceries");
    expect(screen.queryByText("Electric")).toBeNull();
    await scrollToEnd();
    expect(await screen.findByText("Plumber")).toBeInTheDocument();
    expect(screen.queryByText("Electric")).toBeNull();
    await scrollToEnd();
    expect(await screen.findByText("Electric")).toBeInTheDocument();
    expect(ledger.calls.filter((c) => c.path === "/api/entries").map((c) => c.query.get("cursor"))).toEqual([null, "2", "4"]);
  });

  it("opens an Entry's detail from its row", async () => {
    const { user, history } = renderApp("/activity", world());
    await user.click((await screen.findAllByRole("link", { name: /Groceries/ }))[0]!);
    expect(history.location.pathname).toBe("/entries/e1");
  });
});

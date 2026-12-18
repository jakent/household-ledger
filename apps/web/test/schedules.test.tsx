import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fullDate, money } from "../src/lib/format";
import { FakeLedger, schedule } from "./fakeApi";
import { renderApp } from "./render";

function ledgerWith(...s: Parameters<typeof schedule>[0][]) {
  const ledger = new FakeLedger();
  ledger.schedules = s.map(schedule);
  return ledger;
}

describe("Schedules tab", () => {
  it("says there are none, and offers a new one", async () => {
    renderApp("/schedules");
    expect(await screen.findByText("No Schedules yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New Schedule" })).toHaveAttribute("href", "/schedules/new");
  });

  it("shows a card with the amount, who owes whom and the next Due date", async () => {
    renderApp("/schedules", ledgerWith({ id: "s1", description: "Internet", amountCents: 8000, next: { dueDate: "2027-01-10", amountCents: 8000 } }));
    const card = (await screen.findByRole("link", { name: /Internet/ }));
    expect(card).toHaveAttribute("href", "/schedules/s1");
    expect(within(card).getByText("$80.00")).toBeInTheDocument();
    expect(within(card).getByText("Hilltop owes Riverside $40.00")).toBeInTheDocument();
    expect(within(card).getByText("Next: Jan 10 · $80.00")).toBeInTheDocument();
  });

  it("shows a repayment's progress: paid of the total, and what is left", async () => {
    renderApp("/schedules", ledgerWith({ id: "s2", description: "Roof repayment", end: { kind: "total", totalCents: 100000 }, paidSoFarCents: 25000, remaining: { kind: "total", amountCents: 75000, postings: 3 } }));
    const card = await screen.findByRole("link", { name: /Roof repayment/ });
    expect(within(card).getByText("$250.00 of $1,000.00 · $750.00 left")).toBeInTheDocument();
    expect(within(card).getByRole("progressbar", { name: "Paid so far" })).toHaveAttribute("aria-valuenow", "25");
  });

  it("shows the postings left for a count and the end date for a date end", async () => {
    renderApp("/schedules", ledgerWith(
      { id: "a", description: "Counted", end: { kind: "count", count: 6 }, remaining: { kind: "count", postings: 4 } },
      { id: "b", description: "Dated", end: { kind: "date", date: "2027-06-10" }, remaining: { kind: "date", endDate: "2027-06-10" } },
    ));
    expect(await within(await screen.findByRole("link", { name: /Counted/ })).findByText("4 postings left")).toBeInTheDocument();
    expect(within(screen.getByRole("link", { name: /Dated/ })).getByText("Ends Jun 10, 2027")).toBeInTheDocument();
  });

  it("shows paid so far on a Schedule with no end, and on count and date ends", async () => {
    renderApp("/schedules", ledgerWith(
      { id: "n", description: "Open", paidSoFarCents: 123456 },
      { id: "a", description: "Counted", paidSoFarCents: 20000, end: { kind: "count", count: 6 }, remaining: { kind: "count", postings: 4 } },
      { id: "b", description: "Dated", paidSoFarCents: 5000, end: { kind: "date", date: "2027-06-10" }, remaining: { kind: "date", endDate: "2027-06-10" } },
    ));
    expect(within(await screen.findByRole("link", { name: /Open/ })).getByText("$1,234.56 paid so far")).toBeInTheDocument();
    expect(within(screen.getByRole("link", { name: /Counted/ })).getByText("$200.00 paid so far")).toBeInTheDocument();
    expect(within(screen.getByRole("link", { name: /Dated/ })).getByText("$50.00 paid so far")).toBeInTheDocument();
  });

  it("marks Paused and Ended Schedules, which have no next Due date", async () => {
    renderApp("/schedules", ledgerWith(
      { id: "a", description: "Held", pausedAt: "2026-12-01T00:00:00Z", next: null },
      { id: "b", description: "Done", ended: true, next: null },
    ));
    const held = await screen.findByRole("link", { name: /Held/ });
    expect(within(held).getByText("Paused")).toBeInTheDocument();
    expect(within(held).queryByText(/Next:/)).toBeNull();
    expect(within(screen.getByRole("link", { name: /Done/ })).getByText("Ended")).toBeInTheDocument();
  });

  it("says plainly why the next posting is blocked", async () => {
    renderApp("/schedules", ledgerWith({ id: "a", description: "Stuck", blockedReason: "invalid_shares" }));
    expect(await screen.findByText(/can’t post: its Shares no longer fit the amount/i)).toBeInTheDocument();
  });
});

describe("Schedule detail", () => {
  // Only the clock is faked, so the Due dates shown do not drift with the real date.
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-16T12:00:00Z")); });
  afterEach(() => vi.useRealTimers());
  const detail = (over: Partial<Parameters<typeof schedule>[0]> = {}) =>
    ledgerWith({ id: "s1", description: "Internet", firstDueDate: "2027-01-10", postFrom: "2027-01-10", next: { dueDate: "2027-01-10", amountCents: 8000 }, ...over });

  it("shows the facts, the next Due dates, linked Expenses and History", async () => {
    const ledger = detail({
      upcoming: [{ dueDate: "2027-01-10", amountCents: 8000 }, { dueDate: "2027-02-10", amountCents: 8000 }],
      expenses: [{ id: "e1", kind: "expense", status: "confirmed", date: "2026-12-10", amountCents: 8000, description: "Internet Dec" }],
      history: [{ id: "h1", subjectKind: "schedule", subjectId: "s1", action: "create", actorPersonId: "person-avery", channel: "ui", at: "2026-12-01T10:00:00Z", before: null, after: {}, reason: null }],
    });
    renderApp("/schedules/s1", ledger);
    expect(await screen.findByRole("heading", { name: "Internet" })).toBeInTheDocument();
    expect(screen.getByText("Hilltop owes Riverside $40.00")).toBeInTheDocument();
    const dates = screen.getByRole("region", { name: "Due dates" });
    expect(within(dates).getAllByRole("listitem").map((li) => li.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("Jan 10"), expect.stringContaining("Feb 10")]));
    expect(within(screen.getByRole("region", { name: "Expenses" })).getByRole("link", { name: /Internet Dec/ })).toHaveAttribute("href", "/entries/e1");
    expect(within(screen.getByRole("region", { name: "History" })).getByText(/Avery/)).toBeInTheDocument();
  });

  it("lists many linked Expenses newest first, each with its date and amount", async () => {
    const expenses = Array.from({ length: 100 }, (_, i) => {
      const month = String((i % 12) + 1).padStart(2, "0");
      return { id: `e${i}`, kind: "expense" as const, status: "confirmed" as const, date: `${2018 + Math.floor(i / 12)}-${month}-05`, amountCents: 1000 + i, description: `Bill ${i}` };
    }).sort((a, b) => a.date.localeCompare(b.date));
    renderApp("/schedules/s1", detail({ expenses }));
    const items = within(await screen.findByRole("region", { name: "Expenses" })).getAllByRole("listitem");
    expect(items).toHaveLength(100);
    expect(items[0]).toHaveTextContent(`${expenses[99]!.description}`);
    expect(items[0]).toHaveTextContent(fullDate(expenses[99]!.date));
    expect(items[0]).toHaveTextContent(money(expenses[99]!.amountCents));
    expect(items[99]).toHaveTextContent(expenses[0]!.description);
  });

  it("lists the server's upcoming postings with amounts, so a month held elsewhere is absent", async () => {
    // Dec 20 is held by a Draft: the server's list starts at Jan 20, and the page must not invent Dec 20.
    const ledger = detail({
      dayOfMonth: 20, next: { dueDate: "2027-01-20", amountCents: 8000 },
      upcoming: [{ dueDate: "2027-01-20", amountCents: 8000 }, { dueDate: "2027-02-20", amountCents: 5000 }],
    });
    renderApp("/schedules/s1", ledger);
    const items = within(await screen.findByRole("region", { name: "Due dates" })).getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toHaveLength(2);
    expect(items[0]).toContain("Jan 20");
    expect(items[0]).toContain("$80.00");
    expect(items[1]).toContain("Feb 20");
    expect(items[1]).toContain("$50.00");
    expect(items.join()).not.toContain("Dec 20");
  });

  it("shows upcoming skips from today on as Skipped rows, in date order, and not past ones", async () => {
    const ledger = detail({
      skips: ["2026-11-10", "2027-02-10"],
      upcoming: [{ dueDate: "2027-01-10", amountCents: 8000 }, { dueDate: "2027-03-10", amountCents: 8000 }],
    });
    renderApp("/schedules/s1", ledger);
    const items = within(await screen.findByRole("region", { name: "Due dates" })).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([expect.stringContaining("Jan 10"), expect.stringMatching(/Feb 10.*Skipped/), expect.stringContaining("Mar 10")]);
    expect(within(items[1]!).getByRole("button", { name: "Unskip Feb 10" })).toBeInTheDocument();
  });

  it("says nothing will post while paused, with no list", async () => {
    renderApp("/schedules/s1", detail({ pausedAt: "2026-12-01T00:00:00Z", next: null, upcoming: [] }));
    expect(await screen.findByText("Paused: nothing will post until resumed")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: /due/i })).toBeNull();
    expect(within(screen.getByRole("region", { name: "Due dates" })).queryAllByRole("listitem")).toHaveLength(0);
  });

  it("pauses, and then offers Resume", async () => {
    const ledger = detail();
    const { user } = renderApp("/schedules/s1", ledger);
    await user.click(await screen.findByRole("button", { name: "Pause" }));
    expect(ledger.called("POST", "/api/schedules/s1/pause")).toHaveLength(1);
    await user.click(await screen.findByRole("button", { name: "Resume" }));
    expect(ledger.called("POST", "/api/schedules/s1/resume")).toHaveLength(1);
  });

  it("skips the next Due date, and unskips a skipped one", async () => {
    const ledger = detail();
    const { user } = renderApp("/schedules/s1", ledger);
    await user.click(await screen.findByRole("button", { name: "Skip Jan 10" }));
    expect(ledger.called("POST", "/api/schedules/s1/skip")[0]!.body).toEqual({ dueDate: "2027-01-10" });
    await user.click(await screen.findByRole("button", { name: "Unskip Jan 10" }));
    expect(ledger.called("POST", "/api/schedules/s1/unskip")[0]!.body).toEqual({ dueDate: "2027-01-10" });
  });

  it("shows a refusal", async () => {
    const ledger = detail();
    ledger.overrides.push((c) => (c.path === "/api/schedules/s1/pause" ? ledger.error(404, "not_found", "No such Schedule.") : undefined));
    const { user } = renderApp("/schedules/s1", ledger);
    await user.click(await screen.findByRole("button", { name: "Pause" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No such Schedule.");
  });

  it("deletes only after an inline confirm, then returns to the list", async () => {
    const ledger = detail();
    const { user } = renderApp("/schedules/s1", ledger);
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    expect(ledger.called("DELETE", "/api/schedules/s1")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Yes, delete" }));
    expect(ledger.called("DELETE", "/api/schedules/s1")).toHaveLength(1);
    expect(await screen.findByText("No Schedules yet.")).toBeInTheDocument();
  });

  it("has no Skip, Pause or Resume to offer once Ended, and says No such Schedule for a missing one", async () => {
    renderApp("/schedules/s1", detail({ ended: true, next: null }));
    await screen.findByRole("heading", { name: "Internet" });
    expect(screen.queryByRole("button", { name: /Skip|Pause|Resume/ })).toBeNull();
    expect(screen.getByText("Ended")).toBeInTheDocument();
  });

  it("says when there is no such Schedule", async () => {
    renderApp("/schedules/nope", new FakeLedger());
    expect(await screen.findByText("No such Schedule.")).toBeInTheDocument();
  });
});

describe("Home: Coming up", () => {
  it("lists the next postings soonest first, a repayment with its progress and amount left", async () => {
    const ledger = ledgerWith(
      { id: "a", description: "Roof repayment", next: { dueDate: "2027-01-20", amountCents: 25000 }, end: { kind: "total", totalCents: 100000 }, paidSoFarCents: 25000, remaining: { kind: "total", amountCents: 75000, postings: 3 } },
      { id: "b", description: "Internet", next: { dueDate: "2027-01-10", amountCents: 8000 } },
      { id: "c", description: "Held", pausedAt: "2026-12-01T00:00:00Z", next: null },
    );
    renderApp("/", ledger);
    const region = await screen.findByRole("region", { name: "Coming up" });
    const cards = await within(region).findAllByRole("link", { name: /\$/ });
    expect(cards.map((c) => c.textContent)).toEqual([expect.stringContaining("Internet"), expect.stringContaining("Roof repayment")]);
    expect(cards[0]).toHaveAttribute("href", "/schedules/b");
    expect(within(cards[1]!).getByText("$250.00 of $1,000.00 · $750.00 left")).toBeInTheDocument();
    expect(within(cards[1]!).getByText("Next: Jan 20 · $250.00")).toBeInTheDocument();
  });

  it("says when nothing is coming up", async () => {
    renderApp("/");
    expect(await screen.findByText("Nothing coming up.")).toBeInTheDocument();
  });

  it("shows at most three and links to them all", async () => {
    const ledger = ledgerWith(...[1, 2, 3, 4].map((n) => ({ id: `s${n}`, description: `Bill ${n}`, next: { dueDate: `2027-01-0${n}`, amountCents: 100 } })));
    renderApp("/", ledger);
    const region = await screen.findByRole("region", { name: "Coming up" });
    await within(region).findByText("Bill 1");
    expect(within(region).queryByText("Bill 4")).toBeNull();
    expect(within(region).getByRole("link", { name: "All Schedules →" })).toHaveAttribute("href", "/schedules");
  });
});

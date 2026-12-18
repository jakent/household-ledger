import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeLedger, HILLTOP, RIVERSIDE, schedule } from "./fakeApi";
import { renderApp } from "./render";

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-16T12:00:00Z")); });
afterEach(() => vi.useRealTimers());

describe("New Schedule", () => {
  it("creates a Schedule with the Category's Shares, starting at the next 10th", async () => {
    const { ledger, user } = renderApp("/schedules/new");
    await user.type(await screen.findByLabelText("Description"), "Internet");
    await user.type(screen.getByLabelText("Amount"), "80");
    await user.selectOptions(screen.getByLabelText("Category"), "Groceries");
    await user.clear(screen.getByLabelText("Day of the month"));
    await user.type(screen.getByLabelText("Day of the month"), "10");
    expect(screen.getByLabelText("First Due date")).toHaveValue("2027-01-10");
    expect(screen.getByText("Hilltop will owe $40.00 each time")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Create Schedule" }));
    await waitFor(() => expect(ledger.called("POST", "/api/schedules")).toHaveLength(1));
    expect(ledger.called("POST", "/api/schedules")[0]!.body).toEqual({ description: "Internet", amountCents: 8000, payerPartyId: RIVERSIDE, categoryId: "cat-groceries", dayOfMonth: 10, firstDueDate: "2027-01-10" });
    expect(await screen.findByRole("heading", { name: "Internet" })).toBeInTheDocument();
  });

  it("says to choose a Category until one is chosen", async () => {
    const { user } = renderApp("/schedules/new");
    expect(await screen.findByText("Choose a Category.")).toBeInTheDocument();
    expect(screen.queryByText(/Add a Category in Settings first/)).toBeNull();
    await user.selectOptions(screen.getByLabelText("Category"), "Groceries");
    expect(screen.queryByText("Choose a Category.")).toBeNull();
  });

  it("points to Settings when the Household has no Categories", async () => {
    const ledger = new FakeLedger();
    ledger.categories = [];
    renderApp("/schedules/new", ledger);
    const line = await screen.findByText(/Add a Category in/);
    expect(line).toHaveTextContent("Add a Category in Settings first.");
    expect(within(line).getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");
    expect(screen.queryByText("Choose a Category.")).toBeNull();
  });

  it("will not create one whose first Due date is not on its day", async () => {
    const { user } = renderApp("/schedules/new");
    await user.type(await screen.findByLabelText("Description"), "Internet");
    await user.type(screen.getByLabelText("Amount"), "80");
    await user.selectOptions(screen.getByLabelText("Category"), "Groceries");
    await user.clear(screen.getByLabelText("Day of the month"));
    await user.type(screen.getByLabelText("Day of the month"), "10");
    await user.clear(screen.getByLabelText("First Due date"));
    await user.type(screen.getByLabelText("First Due date"), "2027-01-11");
    expect(screen.getByText("The first Due date must fall on day 10.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create Schedule" })).toBeDisabled();
  });

  it("sends the end condition, any Person's choice of payer, and shows a refusal", async () => {
    const ledger = new FakeLedger();
    ledger.overrides.push((c) => (c.method === "POST" && c.path === "/api/schedules" ? ledger.error(409, "category_archived", "That Category is archived.") : undefined));
    const { user } = renderApp("/schedules/new", ledger);
    await user.type(await screen.findByLabelText("Description"), "Roof repayment");
    await user.type(screen.getByLabelText("Amount"), "250");
    await user.selectOptions(screen.getByLabelText("Paid by"), "Hilltop");
    await user.selectOptions(screen.getByLabelText("Category"), "Cleaning");
    await user.selectOptions(screen.getByLabelText("Ends"), "At a total");
    await user.type(screen.getByLabelText("Total"), "1000");
    await user.click(screen.getByRole("button", { name: "Create Schedule" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That Category is archived.");
    expect(ledger.called("POST", "/api/schedules")[0]!.body).toMatchObject({ payerPartyId: HILLTOP, categoryId: "cat-cleaning", end: { kind: "total", totalCents: 100000 } });
  });
});

describe("Edit Schedule", () => {
  it("starts from the Schedule and sends only what changed", async () => {
    const ledger = new FakeLedger();
    ledger.schedules = [schedule({ id: "s1", description: "Internet", amountCents: 8000, categoryId: "cat-groceries" })];
    const { user } = renderApp("/schedules/s1/edit", ledger);
    const amount = await screen.findByLabelText("Amount");
    expect(amount).toHaveValue("80.00");
    expect(screen.getByLabelText("Description")).toHaveValue("Internet");
    expect(screen.queryByLabelText("First Due date")).toBeNull();
    await user.clear(amount);
    await user.type(amount, "90");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(ledger.called("PATCH", "/api/schedules/s1")).toHaveLength(1));
    expect(ledger.called("PATCH", "/api/schedules/s1")[0]!.body).toEqual({ amountCents: 9000 });
  });

  it("can remove an end condition", async () => {
    const ledger = new FakeLedger();
    ledger.schedules = [schedule({ id: "s1", end: { kind: "count", count: 6 }, remaining: { kind: "count", postings: 4 } })];
    const { user } = renderApp("/schedules/s1/edit", ledger);
    await user.selectOptions(await screen.findByLabelText("Ends"), "Never");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(ledger.called("PATCH", "/api/schedules/s1")[0]?.body).toEqual({ end: { kind: "none" } }));
  });
});

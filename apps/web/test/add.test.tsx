import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AVERY, CLEANING, FakeLedger, GROCERIES, HILLTOP, RIVERSIDE, entry, schedule } from "./fakeApi";
import { renderApp } from "./render";

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-14T15:00:00Z") }));
afterEach(() => vi.useRealTimers());

const fill = async (user: ReturnType<typeof renderApp>["user"], label: string, text: string) => {
  const box = await screen.findByLabelText(label);
  await user.clear(box);
  await user.type(box, text);
};

describe("Add an Expense", () => {
  it("starts with today's date, the caller's Party as payer and the caller as paying Person", async () => {
    renderApp("/add");
    expect(await screen.findByLabelText("Date")).toHaveValue("2026-12-14");
    expect(screen.getByLabelText("Paid by")).toHaveValue(RIVERSIDE);
    expect(screen.getByLabelText("Paying Person")).toHaveValue(AVERY);
  });

  it("fills the Category's default Share and shows who will owe what, live", async () => {
    const { user } = renderApp("/add");
    await fill(user, "Amount", "84.37");
    await user.selectOptions(screen.getByLabelText("Category"), GROCERIES);
    expect(screen.getByText("Hilltop will owe $42.18")).toBeInTheDocument();
    await fill(user, "Amount", "100");
    expect(screen.getByText("Hilltop will owe $50.00")).toBeInTheDocument();
  });

  it("fills an exact-amount default as an amount", async () => {
    const { user } = renderApp("/add");
    await fill(user, "Amount", "90");
    await user.selectOptions(screen.getByLabelText("Category"), CLEANING);
    expect(screen.getByLabelText("Hilltop amount")).toHaveValue("40.00");
    expect(screen.getByText("Hilltop will owe $40.00")).toBeInTheDocument();
  });

  it("overrides the Share as a fraction", async () => {
    const { user } = renderApp("/add");
    await fill(user, "Amount", "90");
    await user.selectOptions(screen.getByLabelText("Category"), GROCERIES);
    await fill(user, "Hilltop numerator", "1");
    await fill(user, "Hilltop denominator", "3");
    expect(screen.getByText("Hilltop will owe $30.00")).toBeInTheDocument();
  });

  it("overrides the Share as an exact amount", async () => {
    const { user } = renderApp("/add");
    await fill(user, "Amount", "90");
    await user.selectOptions(screen.getByLabelText("Category"), GROCERIES);
    await user.click(screen.getByRole("button", { name: "Exact amount" }));
    await fill(user, "Hilltop amount", "12.50");
    expect(screen.getByText("Hilltop will owe $12.50")).toBeInTheDocument();
  });

  it("refuses Shares that add up to more than the amount", async () => {
    const { user } = renderApp("/add");
    await fill(user, "Amount", "10");
    await user.selectOptions(screen.getByLabelText("Category"), GROCERIES);
    await user.click(screen.getByRole("button", { name: "Exact amount" }));
    await fill(user, "Hilltop amount", "25");
    expect(screen.getByText(/more than the amount/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Expense" })).toBeDisabled();
  });

  it("needs an amount, and a Category or a Share", async () => {
    const { user } = renderApp("/add");
    expect(await screen.findByRole("button", { name: "Add Expense" })).toBeDisabled();
    await fill(user, "Amount", "10");
    expect(screen.getByRole("button", { name: "Add Expense" })).toBeDisabled();
    await user.selectOptions(screen.getByLabelText("Category"), GROCERIES);
    expect(screen.getByRole("button", { name: "Add Expense" })).toBeEnabled();
  });

  it("adds the Expense with the Category's default Shares and a first Note, then opens it", async () => {
    const { user, ledger, history } = renderApp("/add");
    await fill(user, "Description", "Weekly shop");
    await fill(user, "Amount", "84.37");
    await user.selectOptions(screen.getByLabelText("Category"), GROCERIES);
    await user.type(screen.getByLabelText("Note (optional)"), "Split the farmers market too");
    await user.click(screen.getByRole("button", { name: "Add Expense" }));
    await waitFor(() => expect(history.location.pathname).toBe("/entries/new-1"));
    expect(ledger.called("POST", "/api/entries")[0]!.body).toEqual({
      kind: "expense", date: "2026-12-14", amountCents: 8437, description: "Weekly shop", payerPartyId: RIVERSIDE, paidByPersonId: AVERY, categoryId: GROCERIES,
    });
    expect(ledger.called("POST", "/api/entries/new-1/notes")[0]!.body).toEqual({ body: "Split the farmers market too" });
  });

  it("sends the Shares only when the Person overrode them", async () => {
    const { user, ledger } = renderApp("/add");
    await fill(user, "Description", "Garden");
    await fill(user, "Amount", "90");
    await user.selectOptions(screen.getByLabelText("Category"), GROCERIES);
    await fill(user, "Hilltop numerator", "1");
    await fill(user, "Hilltop denominator", "3");
    await user.click(screen.getByRole("button", { name: "Add Expense" }));
    await waitFor(() => expect(ledger.called("POST", "/api/entries")).toHaveLength(1));
    expect((ledger.called("POST", "/api/entries")[0]!.body as { shares: unknown }).shares).toEqual({ [HILLTOP]: { rule: "fraction", numerator: 1, denominator: 3 } });
  });

  it("lets the other Party be the payer, and then Riverside owes", async () => {
    const { user } = renderApp("/add");
    await fill(user, "Amount", "60");
    await user.selectOptions(screen.getByLabelText("Category"), GROCERIES);
    await user.selectOptions(screen.getByLabelText("Paid by"), HILLTOP);
    expect(screen.getByText("Riverside will owe $30.00")).toBeInTheDocument();
    expect(within(screen.getByLabelText("Paying Person")).getByRole("option", { name: "Casey" })).toBeInTheDocument();
  });

  it("shows a refusal from the server and stays on the form", async () => {
    const { user, ledger } = renderApp("/add");
    ledger.overrides.push((c) => (c.method === "POST" && c.path === "/api/entries" ? ledger.error(409, "category_archived", "That Category is archived.") : undefined));
    await fill(user, "Amount", "10");
    await user.selectOptions(screen.getByLabelText("Category"), GROCERIES);
    await user.click(screen.getByRole("button", { name: "Add Expense" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That Category is archived.");
  });
});

describe("Record a Settlement", () => {
  const owing = () => {
    const l = new FakeLedger();
    l.balance = { pairs: [{ debtorPartyId: RIVERSIDE, creditorPartyId: HILLTOP, cents: 4237 }], draftCount: 0, openFlagCount: 0 };
    return l;
  };

  it("is pre-filled with the full Balance and its direction", async () => {
    renderApp("/add?kind=settlement", owing());
    await waitFor(() => expect(screen.getByLabelText("Amount sent")).toHaveValue("42.37"));
    expect(screen.getByLabelText("From")).toHaveValue(RIVERSIDE);
    expect(screen.getByText("to Hilltop")).toBeInTheDocument();
  });

  it("is pre-filled the other way when the other Party owes", async () => {
    const l = new FakeLedger();
    l.balance = { pairs: [{ debtorPartyId: HILLTOP, creditorPartyId: RIVERSIDE, cents: 1000 }], draftCount: 0, openFlagCount: 0 };
    renderApp("/add?kind=settlement", l);
    await waitFor(() => expect(screen.getByLabelText("From")).toHaveValue(HILLTOP));
    expect(screen.getByLabelText("Amount sent")).toHaveValue("10.00");
  });

  it("records an edited, partial amount with its method and goes Home", async () => {
    const { user, ledger, history } = renderApp("/add?kind=settlement", owing());
    await waitFor(() => expect(screen.getByLabelText("Amount sent")).toHaveValue("42.37"));
    await fill(user, "Amount sent", "20");
    await user.selectOptions(screen.getByLabelText("Via"), "zelle");
    await user.click(screen.getByRole("button", { name: "Record Settlement" }));
    await waitFor(() => expect(history.location.pathname).toBe("/"));
    expect(ledger.called("POST", "/api/entries")[0]!.body).toEqual({ kind: "settlement", date: "2026-12-14", amountCents: 2000, payerPartyId: RIVERSIDE, payeePartyId: HILLTOP, method: "zelle" });
  });

  it("switches between Expense and Settlement", async () => {
    const { user } = renderApp("/add", owing());
    await user.click(await screen.findByRole("button", { name: "Settlement" }));
    expect(await screen.findByLabelText("Amount sent")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Expense" }));
    expect(await screen.findByLabelText("Category")).toBeInTheDocument();
  });
});

describe("Edit an Entry", () => {
  it("starts from the Entry and sends only what changed", async () => {
    const ledger = new FakeLedger();
    ledger.entries = [entry({ id: "e1", description: "Groceries", amountCents: 8437, paidByPersonId: AVERY })];
    const { user, history } = renderApp("/entries/e1/edit", ledger);
    expect(await screen.findByLabelText("Description")).toHaveValue("Groceries");
    expect(screen.getByLabelText("Amount")).toHaveValue("84.37");
    expect(screen.getByLabelText("Category")).toHaveValue(GROCERIES);
    await fill(user, "Amount", "90");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(history.location.pathname).toBe("/entries/e1"));
    expect(ledger.called("PATCH", "/api/entries/e1")[0]!.body).toEqual({ amountCents: 9000 });
  });

  it("sends the Shares again when the payer changes", async () => {
    const ledger = new FakeLedger();
    ledger.entries = [entry({ id: "e1", amountCents: 6000 })];
    const { user } = renderApp("/entries/e1/edit", ledger);
    await user.selectOptions(await screen.findByLabelText("Paid by"), HILLTOP);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(ledger.called("PATCH", "/api/entries/e1")).toHaveLength(1));
    const body = ledger.called("PATCH", "/api/entries/e1")[0]!.body as Record<string, unknown>;
    expect(body.payerPartyId).toBe(HILLTOP);
    expect(body.shares).toEqual({ [RIVERSIDE]: { rule: "fraction", numerator: 1, denominator: 2 } });
  });
});

describe("Add an Expense: the first Note", () => {
  it("opens the new Expense and shows the Note's refusal there, with the Note ready to send again", async () => {
    const { user, ledger, history } = renderApp("/add");
    ledger.overrides.push((c) => (c.path === "/api/entries/new-1/notes" ? ledger.error(400, "invalid_input", "That Note is too long.") : undefined));
    await fill(user, "Amount", "10");
    await user.selectOptions(screen.getByLabelText("Category"), GROCERIES);
    await user.type(screen.getByLabelText("Note (optional)"), "My first Note");
    await user.click(screen.getByRole("button", { name: "Add Expense" }));
    await waitFor(() => expect(history.location.pathname).toBe("/entries/new-1"));
    expect(await screen.findByRole("alert")).toHaveTextContent("That Note is too long.");
    expect(screen.getByRole("textbox", { name: "Add a Note" })).toHaveValue("My first Note");
    expect(ledger.called("POST", "/api/entries")).toHaveLength(1);
    // Sending it again adds the Note to the same Expense, never a second Expense.
    ledger.overrides.length = 0;
    await user.click(screen.getByRole("button", { name: "Add Note" }));
    await waitFor(() => expect(ledger.called("POST", "/api/entries/new-1/notes")).toHaveLength(2));
    expect(ledger.called("POST", "/api/entries")).toHaveLength(1);
  });
});

describe("Shares of zero and denominators of zero", () => {
  it("refuses a fraction with denominator 0", async () => {
    const { user } = renderApp("/add");
    await fill(user, "Amount", "10");
    await user.selectOptions(screen.getByLabelText("Category"), GROCERIES);
    await fill(user, "Hilltop denominator", "0");
    expect(screen.getByRole("button", { name: "Add Expense" })).toBeDisabled();
  });

  it("accepts an exact amount Share of 0 and sends it", async () => {
    const { user, ledger } = renderApp("/add");
    await fill(user, "Amount", "10");
    await user.selectOptions(screen.getByLabelText("Category"), GROCERIES);
    await user.click(screen.getByRole("button", { name: "Exact amount" }));
    await fill(user, "Hilltop amount", "0");
    expect(screen.getByText("Hilltop will owe $0.00")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add Expense" }));
    await waitFor(() => expect(ledger.called("POST", "/api/entries")).toHaveLength(1));
    expect((ledger.called("POST", "/api/entries")[0]!.body as { shares: unknown }).shares).toEqual({ [HILLTOP]: { rule: "amount", amountCents: 0 } });
  });
});

describe("Edit a Settlement", () => {
  const settlement = (method: "zelle" | null) =>
    entry({ id: "s1", kind: "settlement", description: "", payerPartyId: HILLTOP, payeePartyId: RIVERSIDE, settlementMethod: method, amountCents: 5000, shares: [], categoryId: null, date: "2026-12-05" });

  it("keeps its method, date and direction when only the amount changes", async () => {
    const ledger = new FakeLedger();
    ledger.entries = [settlement("zelle")];
    const { user, history } = renderApp("/entries/s1/edit", ledger);
    await waitFor(() => expect(screen.getByLabelText("Via")).toHaveValue("zelle"));
    expect(screen.getByLabelText("Date")).toHaveValue("2026-12-05");
    await fill(user, "Amount sent", "40");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(history.location.pathname).toBe("/entries/s1"));
    expect(ledger.called("PATCH", "/api/entries/s1")[0]!.body).toEqual({ amountCents: 4000 });
  });

  it("leaves a Settlement with no method without one", async () => {
    const ledger = new FakeLedger();
    ledger.entries = [settlement(null)];
    const { user, history } = renderApp("/entries/s1/edit", ledger);
    await waitFor(() => expect(screen.getByLabelText("Via")).toHaveValue(""));
    await fill(user, "Amount sent", "40");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(history.location.pathname).toBe("/entries/s1"));
    expect(ledger.called("PATCH", "/api/entries/s1")[0]!.body).toEqual({ amountCents: 4000 });
  });

  it("changes the method when the Person does", async () => {
    const ledger = new FakeLedger();
    ledger.entries = [settlement("zelle")];
    const { user } = renderApp("/entries/s1/edit", ledger);
    await waitFor(() => expect(screen.getByLabelText("Via")).toHaveValue("zelle"));
    await user.selectOptions(screen.getByLabelText("Via"), "cash");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(ledger.called("PATCH", "/api/entries/s1")).toHaveLength(1));
    expect(ledger.called("PATCH", "/api/entries/s1")[0]!.body).toEqual({ settlementMethod: "cash" });
  });

  it("shows a refusal and stays on the form", async () => {
    const ledger = new FakeLedger();
    ledger.entries = [settlement("zelle")];
    ledger.overrides.push((c) => (c.method === "PATCH" ? ledger.error(400, "invalid_input", "Nope.") : undefined));
    const { user, history } = renderApp("/entries/s1/edit", ledger);
    await waitFor(() => expect(screen.getByLabelText("Via")).toHaveValue("zelle"));
    await fill(user, "Amount sent", "40");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Nope.");
    expect(history.location.pathname).toBe("/entries/s1/edit");
  });
});

describe("Add an Expense linked to a Schedule", () => {
  const withSchedule = () => {
    const ledger = new FakeLedger();
    ledger.schedules = [schedule({ id: "s1", description: "Internet", firstDueDate: "2026-09-10", next: { dueDate: "2027-01-10", amountCents: 8000 } })];
    return ledger;
  };

  it("offers no Schedule choice when there are none", async () => {
    renderApp("/add");
    await screen.findByLabelText("Amount");
    expect(screen.queryByLabelText("Schedule")).toBeNull();
  });

  it("limits the Due date to the Schedule's own Due dates, starting at its next one", async () => {
    const { user } = renderApp("/add", withSchedule());
    await user.selectOptions(await screen.findByLabelText("Schedule"), "Internet");
    const due = screen.getByLabelText("Due date");
    expect(due).toHaveValue("2027-01-10");
    const options = within(due).getAllByRole("option").map((o) => (o as HTMLOptionElement).value);
    expect(options).toEqual(["", "2026-09-10", "2026-10-10", "2026-11-10", "2026-12-10", "2027-01-10", "2027-02-10", "2027-03-10"]);
  });

  it("sends the link and the Due date with the Expense", async () => {
    const ledger = withSchedule();
    const { user } = renderApp("/add", ledger);
    await fill(user, "Amount", "80");
    await user.selectOptions(await screen.findByLabelText("Category"), GROCERIES);
    await user.selectOptions(screen.getByLabelText("Schedule"), "Internet");
    await user.selectOptions(screen.getByLabelText("Due date"), "2026-12-10");
    await user.click(screen.getByRole("button", { name: "Add Expense" }));
    await waitFor(() => expect(ledger.called("POST", "/api/entries")).toHaveLength(1));
    expect(ledger.called("POST", "/api/entries")[0]!.body).toMatchObject({ scheduleId: "s1", dueDate: "2026-12-10" });
  });

  it("sends neither when no Schedule is chosen", async () => {
    const ledger = withSchedule();
    const { user } = renderApp("/add", ledger);
    await fill(user, "Amount", "80");
    await user.selectOptions(await screen.findByLabelText("Category"), GROCERIES);
    await user.click(screen.getByRole("button", { name: "Add Expense" }));
    await waitFor(() => expect(ledger.called("POST", "/api/entries")).toHaveLength(1));
    expect(ledger.called("POST", "/api/entries")[0]!.body).not.toHaveProperty("scheduleId");
    expect(ledger.called("POST", "/api/entries")[0]!.body).not.toHaveProperty("dueDate");
  });
});

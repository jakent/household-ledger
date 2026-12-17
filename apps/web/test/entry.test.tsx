import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AVERY, BLAKE, CASEY, FakeLedger, HILLTOP, RIVERSIDE, entry, flag, note, schedule } from "./fakeApi";
import { renderApp } from "./render";

function open(e = entry({ id: "e1", description: "Groceries", amountCents: 8437 }), tweak?: (l: FakeLedger) => void) {
  const ledger = new FakeLedger();
  ledger.entries = [e];
  tweak?.(ledger);
  return renderApp(`/entries/${e.id}`, ledger);
}

describe("Entry detail", () => {
  it("shows the amount, payer, Category, Shares and that it was entered by hand", async () => {
    open();
    expect(await screen.findByRole("heading", { name: "Groceries" })).toBeInTheDocument();
    expect(screen.getByText("$84.37")).toBeInTheDocument();
    expect(screen.getByText("Paid by")).toBeInTheDocument();
    expect(screen.getByText("Riverside (Avery)")).toBeInTheDocument();
    expect(screen.getByText("Groceries", { selector: "dd" })).toBeInTheDocument();
    expect(screen.getByText("Hilltop owes")).toBeInTheDocument();
    expect(screen.getByText("$42.18")).toBeInTheDocument();
    expect(screen.getByText("Entered by hand")).toBeInTheDocument();
  });

  it("shows the Source of an Entry an agent drafted", async () => {
    open(entry({ id: "e1", status: "draft", sourceAgent: "claude-chat", sourceChat: "Receipt photo", ynabTransactionId: "ynab-123" }));
    await screen.findByRole("heading", { name: "Groceries" });
    expect(screen.getByText("claude-chat")).toBeInTheDocument();
    expect(screen.getByText("Receipt photo")).toBeInTheDocument();
    expect(screen.getByText("ynab-123")).toBeInTheDocument();
    expect(screen.queryByText("Entered by hand")).toBeNull();
  });

  it("shows the Schedule an Entry is linked to, as a link", async () => {
    open(entry({ id: "e1", scheduleId: "s1", dueDate: "2026-12-01" }), (l) => (l.schedules = [schedule({ id: "s1", description: "Internet" })]));
    await screen.findByRole("heading", { name: "Groceries" });
    expect(await screen.findByRole("link", { name: "Internet" })).toHaveAttribute("href", "/schedules/s1");
    expect(screen.getByText(/due Dec 1/)).toBeInTheDocument();
  });

  it("shows a Settlement as from one Party to another", async () => {
    open(entry({ id: "s1", kind: "settlement", description: "Venmo", payerPartyId: HILLTOP, payeePartyId: RIVERSIDE, shares: [], categoryId: null, settlementMethod: "venmo", amountCents: 5000 }));
    await screen.findByRole("heading", { name: "Venmo" });
    expect(screen.getByText("From")).toBeInTheDocument();
    expect(screen.getByText("Hilltop", { selector: "dd" })).toBeInTheDocument();
    expect(screen.getByText("Riverside", { selector: "dd" })).toBeInTheDocument();
    expect(screen.getByText("Venmo", { selector: "dd" })).toBeInTheDocument();
  });

  describe("Notes", () => {
    const withNotes = (l: FakeLedger) => {
      l.details["e1"] = { notes: [
        note({ id: "n1", entryId: "e1", authorPersonId: AVERY, body: "Mine" }),
        note({ id: "n2", entryId: "e1", authorPersonId: CASEY, body: "Theirs" }),
        note({ id: "n3", entryId: "e1", authorPersonId: CASEY, body: null, deletedAt: "2026-12-11T00:00:00Z" }),
      ] };
    };

    it("lists the thread with authors, and only my own Notes can be edited or deleted", async () => {
      open(undefined, withNotes);
      const mine = (await screen.findByText("Mine")).closest("li")!;
      const theirs = screen.getByText("Theirs").closest("li")!;
      expect(within(mine).getByText("Avery")).toBeInTheDocument();
      expect(within(mine).getByRole("button", { name: "Edit Note “Mine”" })).toBeInTheDocument();
      expect(within(mine).getByRole("button", { name: "Delete Note “Mine”" })).toBeInTheDocument();
      expect(within(theirs).getByText("Casey")).toBeInTheDocument();
      expect(within(theirs).queryByRole("button", { name: /Edit Note/ })).toBeNull();
      expect(screen.getByText("Note deleted")).toBeInTheDocument();
    });

    it("adds a Note", async () => {
      const { user, ledger } = open();
      await user.type(await screen.findByRole("textbox", { name: "Add a Note" }), "Receipt is in the drawer");
      await user.click(screen.getByRole("button", { name: "Add Note" }));
      expect(await screen.findByText("Receipt is in the drawer")).toBeInTheDocument();
      expect(ledger.called("POST", "/api/entries/e1/notes")[0]!.body).toEqual({ body: "Receipt is in the drawer" });
    });

    it("edits my own Note", async () => {
      const { user, ledger } = open(undefined, withNotes);
      const mine = (await screen.findByText("Mine")).closest("li")!;
      await user.click(within(mine).getByRole("button", { name: "Edit Note “Mine”" }));
      const box = within(mine).getByRole("textbox", { name: "Edit Note" });
      await user.clear(box);
      await user.type(box, "Mine, fixed");
      await user.click(within(mine).getByRole("button", { name: "Save" }));
      expect(await screen.findByText("Mine, fixed")).toBeInTheDocument();
      expect(ledger.called("PATCH", "/api/notes/n1")[0]!.body).toEqual({ body: "Mine, fixed" });
    });

    it("deletes my own Note, leaving a marker", async () => {
      const { user, ledger } = open(undefined, withNotes);
      const mine = (await screen.findByText("Mine")).closest("li")!;
      await user.click(within(mine).getByRole("button", { name: "Delete Note “Mine”" }));
      await waitFor(() => expect(screen.getAllByText("Note deleted")).toHaveLength(2));
      expect(ledger.called("DELETE", "/api/notes/n1")).toHaveLength(1);
    });
  });

  it("lists History: who did what", async () => {
    open(undefined, (l) => {
      l.details["e1"] = { history: [{ id: "h1", subjectKind: "entry", subjectId: "e1", action: "create", actorPersonId: BLAKE, channel: "ui", at: "2026-12-10T12:00:00Z", before: null, after: {}, reason: null }] };
    });
    const hist = await screen.findByRole("region", { name: "History" });
    expect(within(hist).getByText(/Blake/)).toBeInTheDocument();
    expect(within(hist).getByText(/created/)).toBeInTheDocument();
  });

  describe("a Draft", () => {
    const draft = () => entry({ id: "d1", status: "draft", description: "Electric", sourceAgent: "claude-chat" });

    it("shows Confirm and Discard on top and leaves out Flag, Edit and Delete", async () => {
      open(draft());
      await screen.findByRole("heading", { name: "Electric" });
      expect(screen.getByRole("button", { name: "Confirm" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Discard" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Flag" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    });

    it("confirms the Draft", async () => {
      const { user, ledger } = open(draft());
      await user.click(await screen.findByRole("button", { name: "Confirm" }));
      await waitFor(() => expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull());
      expect(ledger.called("POST", "/api/entries/d1/confirm")).toHaveLength(1);
      expect(screen.getByRole("button", { name: "Flag" })).toBeInTheDocument();
    });

    it("discards the Draft and goes back to Home", async () => {
      const { user, ledger, history } = open(draft());
      await user.click(await screen.findByRole("button", { name: "Discard" }));
      await waitFor(() => expect(history.location.pathname).toBe("/"));
      expect(ledger.called("POST", "/api/entries/d1/discard")).toHaveLength(1);
    });
  });

  describe("Flags", () => {
    it("raises a Flag with a Note", async () => {
      const { user, ledger } = open();
      await user.click(await screen.findByRole("button", { name: "Flag" }));
      await user.type(screen.getByRole("textbox", { name: "What looks wrong?" }), "This was personal");
      await user.click(screen.getByRole("button", { name: "Flag it" }));
      expect(await screen.findByText(/Flagged by Avery/)).toBeInTheDocument();
      expect(ledger.called("POST", "/api/entries/e1/flag")[0]!.body).toEqual({ note: "This was personal" });
    });

    const flagged = (l: FakeLedger) => {
      const f = flag({ entryId: "e1", raisedByPersonId: CASEY, noteId: "nf" });
      l.entries = [entry({ id: "e1", openFlag: f })];
      l.details["e1"] = { notes: [note({ id: "nf", entryId: "e1", authorPersonId: CASEY, body: "Was this personal?" })] };
    };

    it("shows an open Flag's Note and lets anyone but the flagger resolve it", async () => {
      const { user, ledger } = open(undefined, flagged);
      expect(await screen.findByText(/Flagged by Casey/)).toBeInTheDocument();
      expect(within(screen.getByRole("region", { name: "Open Flag" })).getByText("Was this personal?")).toBeInTheDocument();
      await user.type(screen.getByRole("textbox", { name: "Resolution Note" }), "It was shared");
      await user.click(screen.getByRole("button", { name: "Resolve Flag" }));
      await waitFor(() => expect(screen.queryByText(/Flagged by Casey/)).toBeNull());
      expect(ledger.called("POST", "/api/entries/e1/flag/resolve")[0]!.body).toEqual({ note: "It was shared" });
    });

    it("gives the flagger no Resolve", async () => {
      open(undefined, (l) => {
        flagged(l);
        l.me = { ...l.me, person: { ...l.me.person, id: CASEY, partyId: HILLTOP, displayName: "Casey" } };
      });
      expect(await screen.findByText(/Flagged by Casey/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Resolve Flag" })).toBeNull();
      expect(screen.getByText(/Another Person has to resolve it/)).toBeInTheDocument();
    });
  });

  describe("Delete and Restore", () => {
    it("deletes after a confirmation, then offers Restore", async () => {
      const { user, ledger } = open();
      await user.click(await screen.findByRole("button", { name: "Delete" }));
      expect(ledger.called("DELETE", "/api/entries/e1")).toHaveLength(0);
      await user.click(screen.getByRole("button", { name: "Yes, delete" }));
      expect(await screen.findByRole("button", { name: "Restore" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
      expect(ledger.called("DELETE", "/api/entries/e1")).toHaveLength(1);
    });

    it("restores a deleted Entry", async () => {
      const { user, ledger } = open(entry({ id: "e1", deletedAt: "2026-12-11T00:00:00Z" }));
      await user.click(await screen.findByRole("button", { name: "Restore" }));
      await waitFor(() => expect(screen.queryByRole("button", { name: "Restore" })).toBeNull());
      expect(ledger.called("POST", "/api/entries/e1/restore")[0]!.body).toBeUndefined();
    });

    it("shows the Entry holding the YNAB transaction and asks for a reason before restoring anyway", async () => {
      const { user, ledger } = open(entry({ id: "e1", deletedAt: "2026-12-11T00:00:00Z", ynabTransactionId: "y1" }), (l) => {
        l.overrides.push((c) =>
          c.path === "/api/entries/e1/restore" && !(c.body as { duplicateReason?: string } | undefined)?.duplicateReason
            ? l.error(409, "duplicate_ynab_transaction", "Held.", { entry: { id: "e9", kind: "expense", status: "draft", date: "2026-12-09", amountCents: 8437, description: "Groceries draft" } })
            : undefined,
        );
      });
      await user.click(await screen.findByRole("button", { name: "Restore" }));
      const dup = await screen.findByRole("alert");
      expect(within(dup).getByText(/Groceries draft/)).toBeInTheDocument();
      expect(within(dup).getByText(/\$84\.37/)).toBeInTheDocument();
      expect(within(dup).getByRole("link", { name: /Groceries draft/ })).toHaveAttribute("href", "/entries/e9");
      await user.type(screen.getByRole("textbox", { name: "Reason for restoring anyway" }), "Two real purchases");
      await user.click(screen.getByRole("button", { name: "Restore anyway" }));
      await waitFor(() => expect(screen.queryByRole("button", { name: "Restore anyway" })).toBeNull());
      expect(ledger.called("POST", "/api/entries/e1/restore").at(-1)!.body).toEqual({ duplicateReason: "Two real purchases" });
    });
  });
});

describe("Entry detail: more", () => {
  it("shows a discarded Draft as Discarded, with no Confirm, Discard or Restore", async () => {
    open(entry({ id: "d1", status: "draft", description: "Electric", sourceAgent: "claude-chat", deletedAt: "2026-12-12T00:00:00Z" }));
    await screen.findByRole("heading", { name: "Electric" });
    expect(screen.getByText(/Discarded/)).toBeInTheDocument();
    for (const name of ["Confirm", "Discard", "Restore", "Delete", "Edit", "Flag"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("hides Note Edit, Delete and Add on a deleted Entry, even my own Notes", async () => {
    open(entry({ id: "e1", deletedAt: "2026-12-11T00:00:00Z" }), (l) => {
      l.details["e1"] = { notes: [note({ id: "n1", entryId: "e1", authorPersonId: AVERY, body: "Mine" })] };
    });
    await screen.findByText("Mine");
    expect(screen.queryByRole("button", { name: /Edit Note/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Delete Note/ })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Add a Note" })).toBeNull();
  });

  it("offers no Flag while a Flag is open", async () => {
    open(entry({ id: "e1", openFlag: flag({ entryId: "e1", raisedByPersonId: CASEY, noteId: "nf" }) }));
    await screen.findByRole("region", { name: "Open Flag" });
    expect(screen.queryByRole("button", { name: "Flag" })).toBeNull();
  });

  it("starts clean when you follow the YNAB holder link: no old alert, no duplicate card", async () => {
    const { user, history } = open(entry({ id: "e1", deletedAt: "2026-12-11T00:00:00Z", ynabTransactionId: "y1" }), (l) => {
      l.entries.push(entry({ id: "e9", status: "draft", description: "Groceries draft", sourceAgent: "claude-chat" }));
      l.overrides.push((c) =>
        c.path === "/api/entries/e1/restore"
          ? l.error(409, "duplicate_ynab_transaction", "Held.", { entry: { id: "e9", kind: "expense", status: "draft", date: "2026-12-09", amountCents: 8437, description: "Groceries draft" } })
          : undefined,
      );
    });
    await user.click(await screen.findByRole("button", { name: "Restore" }));
    await user.click(within(await screen.findByRole("alert")).getByRole("link", { name: /Groceries draft/ }));
    await waitFor(() => expect(history.location.pathname).toBe("/entries/e9"));
    expect(await screen.findByRole("button", { name: "Confirm" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Reason for restoring anyway" })).toBeNull();
    expect(screen.queryByText(/already holds this YNAB transaction/)).toBeNull();
  });

  it("does not keep Delete armed when you move to another Entry", async () => {
    const { user, history } = open(undefined, (l) => l.entries.push(entry({ id: "e2", description: "Other" })));
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    expect(screen.getByRole("button", { name: "Yes, delete" })).toBeInTheDocument();
    act(() => history.push("/entries/e2"));
    await screen.findByRole("heading", { name: "Other" });
    expect(screen.queryByRole("button", { name: "Yes, delete" })).toBeNull();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("does not leave Delete armed after Delete then Restore", async () => {
    const { user } = open();
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "Yes, delete" }));
    await user.click(await screen.findByRole("button", { name: "Restore" }));
    expect(await screen.findByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Yes, delete" })).toBeNull();
  });

  it("names the agent in History: Avery via claude-chat, and the Schedule", async () => {
    open(entry({ id: "e1", sourceAgent: "claude-chat" }), (l) => {
      l.details["e1"] = { history: [
        { id: "h1", subjectKind: "entry", subjectId: "e1", action: "create", actorPersonId: AVERY, channel: "mcp", at: "2026-12-10T12:00:00Z", before: null, after: { sourceAgent: "claude-chat" }, reason: null },
        { id: "h2", subjectKind: "entry", subjectId: "e1", action: "confirm", actorPersonId: null, channel: "schedule", at: "2026-12-10T13:00:00Z", before: null, after: {}, reason: null },
      ] };
    });
    const hist = await screen.findByRole("region", { name: "History" });
    expect(within(hist).getByText("Avery via claude-chat")).toBeInTheDocument();
    expect(within(hist).getByText("The Schedule")).toBeInTheDocument();
  });

  it("goes back to where you came from, not always Activity", async () => {
    const ledger = new FakeLedger();
    ledger.entries = [entry({ id: "e1", description: "Groceries" })];
    const { user, history } = renderApp("/", ledger);
    await user.click(await screen.findByRole("link", { name: /Groceries/ }));
    await user.click(await screen.findByRole("button", { name: "← Back" }));
    await waitFor(() => expect(history.location.pathname).toBe("/"));
  });

  it("goes to Activity when the page was opened directly", async () => {
    const { user, history } = open();
    await user.click(await screen.findByRole("button", { name: "← Back" }));
    await waitFor(() => expect(history.location.pathname).toBe("/activity"));
  });

  it("moves focus to the page heading when the page changes", async () => {
    const { user } = renderApp("/");
    await screen.findByRole("heading", { level: 1, name: "Home" });
    expect(screen.getByRole("heading", { level: 1, name: "Home" })).toHaveFocus();
    await user.click(within(await screen.findByRole("navigation", { name: "Tabs" })).getByRole("link", { name: /Activity/ }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Activity" })).toHaveFocus());
  });
});

describe("Entry detail: refusals are shown, never thrown", () => {
  const refuse = (l: FakeLedger, test: (c: { method: string; path: string }) => boolean) => l.overrides.push((c) => (test(c) ? l.error(400, "invalid_input", "The server said no.") : undefined));

  it("shows a refused Note, keeping what was typed", async () => {
    const { user } = open(undefined, (l) => refuse(l, (c) => c.method === "POST" && c.path.endsWith("/notes")));
    await user.type(await screen.findByRole("textbox", { name: "Add a Note" }), "Too much");
    await user.click(screen.getByRole("button", { name: "Add Note" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The server said no.");
    expect(screen.getByRole("textbox", { name: "Add a Note" })).toHaveValue("Too much");
  });

  it("shows a refused Note edit and delete", async () => {
    const { user } = open(undefined, (l) => {
      l.details["e1"] = { notes: [note({ id: "n1", entryId: "e1", authorPersonId: AVERY, body: "Mine" })] };
      refuse(l, (c) => c.path === "/api/notes/n1");
    });
    await user.click(await screen.findByRole("button", { name: "Delete Note “Mine”" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The server said no.");
    await user.click(screen.getByRole("button", { name: "Edit Note “Mine”" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1));
    expect(screen.getByRole("textbox", { name: "Edit Note" })).toBeInTheDocument();
  });

  it("shows a refused Flag and a refused Resolve", async () => {
    const { user } = open(undefined, (l) => refuse(l, (c) => c.path.endsWith("/flag")));
    await user.click(await screen.findByRole("button", { name: "Flag" }));
    await user.type(screen.getByRole("textbox", { name: "What looks wrong?" }), "Odd");
    await user.click(screen.getByRole("button", { name: "Flag it" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The server said no.");
  });

  it("shows a refused Resolve", async () => {
    const f = flag({ entryId: "e1", raisedByPersonId: CASEY, noteId: "nf" });
    const { user } = open(entry({ id: "e1", openFlag: f }), (l) => refuse(l, (c) => c.path.endsWith("/resolve")));
    await user.click(await screen.findByRole("button", { name: "Resolve Flag" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The server said no.");
  });

  it("shows a refused Delete", async () => {
    const { user } = open(undefined, (l) => refuse(l, (c) => c.method === "DELETE"));
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "Yes, delete" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The server said no.");
  });
});

describe("Entry detail: Schedule link", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-14T15:00:00Z") }));
  afterEach(() => vi.useRealTimers());
  const internet = () => schedule({ id: "s1", description: "Internet", firstDueDate: "2026-09-10", next: { dueDate: "2027-01-10", amountCents: 8000 } });

  it("unlinks an Expense from its Schedule", async () => {
    const { user, ledger } = open(entry({ id: "e1", scheduleId: "s1", dueDate: "2026-12-10" }), (l) => (l.schedules = [internet()]));
    await user.click(await screen.findByRole("button", { name: "Unlink from Schedule" }));
    expect(ledger.called("DELETE", "/api/entries/e1/schedule")).toHaveLength(1);
    expect(await screen.findByRole("button", { name: "Link to Schedule" })).toBeInTheDocument();
  });

  it("links an Expense to a Schedule at one of its Due dates", async () => {
    const { user, ledger } = open(undefined, (l) => (l.schedules = [internet()]));
    await user.selectOptions(await screen.findByLabelText("Schedule"), "Internet");
    await user.selectOptions(screen.getByLabelText("Due date"), "2026-12-10");
    await user.click(screen.getByRole("button", { name: "Link to Schedule" }));
    await waitFor(() => expect(ledger.called("PUT", "/api/entries/e1/schedule")[0]?.body).toEqual({ scheduleId: "s1", dueDate: "2026-12-10" }));
    expect(await screen.findByRole("link", { name: "Internet" })).toBeInTheDocument();
  });

  it("shows why a link was refused", async () => {
    const { user } = open(undefined, (l) => {
      l.schedules = [internet()];
      l.overrides.push((c) => (c.method === "PUT" ? l.error(409, "schedule_due_taken", "That month already has an Expense.") : undefined));
    });
    await user.selectOptions(await screen.findByLabelText("Schedule"), "Internet");
    await user.click(screen.getByRole("button", { name: "Link to Schedule" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That month already has an Expense.");
  });

  it("offers no Schedule link for a Settlement", async () => {
    open(entry({ id: "e1", kind: "settlement", payeePartyId: HILLTOP, shares: [], categoryId: null }), (l) => (l.schedules = [internet()]));
    await screen.findByRole("heading", { name: "Groceries" });
    await screen.findByRole("button", { name: "Flag" });
    expect(screen.queryByLabelText("Schedule")).toBeNull();
  });
});

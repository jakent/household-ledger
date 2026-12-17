import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CASEY, FakeLedger, entry, gate } from "./fakeApi";
import { renderApp } from "./render";

vi.mock("@simplewebauthn/browser", () => ({ startAuthentication: async () => ({ id: "cred-1" }), startRegistration: async () => ({ id: "cred-2" }) }));

beforeEach(() => history.replaceState(null, "", "/"));

/** A fake server whose passkey sign-in works, so a second Person can follow the first. */
function twoPeople() {
  const ledger = new FakeLedger();
  ledger.entries = [entry({ id: "a1", description: "Avery's groceries" })];
  ledger.preferences = { textSize: 2, bold: true, highContrast: true };
  ledger.overrides.push((c) => {
    if (c.path === "/api/auth/login/options") return ledger.json({ challenge: "x" });
    if (c.path === "/api/auth/login/verify") {
      ledger.signedIn = true;
      // The next Person sees their own Household.
      ledger.me = { ...ledger.me, person: { ...ledger.me.person, id: CASEY, displayName: "Casey" } };
      ledger.entries = [entry({ id: "c1", description: "Casey's rent" })];
      ledger.preferences = { textSize: 0, bold: false, highContrast: false };
      return ledger.json({ ok: true });
    }
    return undefined;
  });
  return ledger;
}

async function signOut(user: ReturnType<typeof renderApp>["user"]) {
  await user.click(within(await screen.findByRole("navigation", { name: "Tabs" })).getByRole("link", { name: /Settings/ }));
  await user.click(await screen.findByRole("button", { name: "Sign out of this device" }));
  await screen.findByText("Not signed in");
}

describe("signing out", () => {
  it("forgets everything read, so the next Person never sees the last one's Entries", async () => {
    const ledger = twoPeople();
    const { user } = renderApp("/", ledger);
    await screen.findByText("Avery's groceries");
    await signOut(user);
    // The next Person's Entries are slow to arrive: until they do, none of Avery's may be on screen.
    const held = gate();
    ledger.overrides.unshift((c) => (c.path === "/api/entries" ? held.promise.then(() => ledger.json({ entries: ledger.entries, nextCursor: null })) : undefined));
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByRole("navigation", { name: "Tabs" });
    expect(screen.queryByText("Avery's groceries")).toBeNull();
    held.open();
    expect(await screen.findByText("Casey's rent")).toBeInTheDocument();
  });

  it("takes the Display settings off the page", async () => {
    const ledger = twoPeople();
    const { user } = renderApp("/", ledger);
    await waitFor(() => expect(document.documentElement.dataset.textSize).toBe("2"));
    await signOut(user);
    expect(document.documentElement.dataset.textSize).toBeUndefined();
    expect(document.documentElement.dataset.bold).toBeUndefined();
    expect(document.documentElement.dataset.contrast).toBeUndefined();
  });
});

describe("a session that ends mid-use", () => {
  it("returns to sign-in when a read is refused with 401", async () => {
    const ledger = twoPeople();
    const { user } = renderApp("/", ledger);
    await screen.findByText("Avery's groceries");
    ledger.signedIn = false;
    await user.click(within(await screen.findByRole("navigation", { name: "Tabs" })).getByRole("link", { name: /Activity/ }));
    expect(await screen.findByText("Not signed in")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Tabs" })).toBeNull();
  });

  it("returns to sign-in when a write is refused with 401", async () => {
    const ledger = twoPeople();
    ledger.entries = [entry({ id: "e1", description: "Groceries" })];
    const { user } = renderApp("/entries/e1", ledger);
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    ledger.signedIn = false;
    await user.click(screen.getByRole("button", { name: "Yes, delete" }));
    expect(await screen.findByText("Not signed in")).toBeInTheDocument();
  });
});

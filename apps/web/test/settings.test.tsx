import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BLAKE, CLEANING, FakeLedger, GROCERIES, HILLTOP, RIVERSIDE, gate } from "./fakeApi";
import { renderApp } from "./render";

const section = async (name: string) => within(await screen.findByRole("region", { name }));

describe("Settings → Display", () => {
  it("shows the saved text size and changes it for the Person, applying it at once", async () => {
    const ledger = new FakeLedger();
    ledger.preferences = { textSize: 1, bold: false, highContrast: false };
    const { user } = renderApp("/settings", ledger);
    const display = await section("Display");
    await waitFor(() => expect(display.getByRole("radio", { name: "Large" })).toBeChecked());
    expect(document.documentElement.dataset.textSize).toBe("1");
    await user.click(display.getByRole("radio", { name: "Largest" }));
    await waitFor(() => expect(document.documentElement.dataset.textSize).toBe("3"));
    expect(ledger.called("PATCH", "/api/me/preferences")[0]!.body).toEqual({ textSize: 3 });
  });

  it("switches bold and higher contrast", async () => {
    const ledger = new FakeLedger();
    const { user } = renderApp("/settings", ledger);
    const display = await section("Display");
    await user.click(await display.findByRole("switch", { name: "Bold text" }));
    await user.click(display.getByRole("switch", { name: "Higher contrast" }));
    await waitFor(() => expect(document.documentElement.dataset.bold).toBe("true"));
    expect(document.documentElement.dataset.contrast).toBe("true");
    expect(ledger.calls.filter((c) => c.method === "PATCH").map((c) => c.body)).toEqual([{ bold: true }, { highContrast: true }]);
  });
});

describe("Settings → Household", () => {
  it("lists Parties and their People, read-only", async () => {
    renderApp("/settings");
    const h = await section("Household");
    expect(await h.findByText("Riverside")).toBeInTheDocument();
    expect(h.getByText("Avery, Blake")).toBeInTheDocument();
    expect(h.getByText("Casey")).toBeInTheDocument();
    expect(h.queryByRole("button", { name: /remove/i })).toBeNull();
  });

  it("edits a Category's name and default Share", async () => {
    const { user, ledger } = renderApp("/settings");
    const h = await section("Household");
    await user.click(await h.findByRole("button", { name: "Edit Groceries" }));
    const name = h.getByLabelText("Category name");
    await user.clear(name);
    await user.type(name, "Food");
    const den = h.getByLabelText("Hilltop denominator");
    await user.clear(den);
    await user.type(den, "3");
    await user.click(h.getByRole("button", { name: "Save Category" }));
    await waitFor(() => expect(ledger.called("PATCH", `/api/categories/${GROCERIES}`)).toHaveLength(1));
    expect(ledger.called("PATCH", `/api/categories/${GROCERIES}`)[0]!.body).toEqual({
      name: "Food",
      shares: { [HILLTOP]: { rule: "fraction", numerator: 1, denominator: 3 }, [RIVERSIDE]: { rule: "fraction", numerator: 1, denominator: 2 } },
    });
    expect(await h.findByText("Food")).toBeInTheDocument();
  });

  it("adds a Category with a default Share for every Party", async () => {
    const { user, ledger } = renderApp("/settings");
    const h = await section("Household");
    await user.click(await h.findByRole("button", { name: "Add a Category" }));
    await user.type(h.getByLabelText("Category name"), "Garden");
    await user.type(h.getByLabelText("Hilltop numerator"), "1");
    await user.type(h.getByLabelText("Hilltop denominator"), "3");
    await user.type(h.getByLabelText("Riverside numerator"), "1");
    await user.type(h.getByLabelText("Riverside denominator"), "3");
    await user.click(h.getByRole("button", { name: "Save Category" }));
    await waitFor(() => expect(ledger.called("POST", "/api/categories")).toHaveLength(1));
    expect(ledger.called("POST", "/api/categories")[0]!.body).toEqual({
      name: "Garden",
      shares: { [HILLTOP]: { rule: "fraction", numerator: 1, denominator: 3 }, [RIVERSIDE]: { rule: "fraction", numerator: 1, denominator: 3 } },
    });
  });

  it("archives and unarchives a Category", async () => {
    const { user, ledger } = renderApp("/settings");
    const h = await section("Household");
    await user.click(await h.findByRole("button", { name: "Archive Cleaning" }));
    await waitFor(() => expect(h.queryByRole("button", { name: "Archive Cleaning" })).toBeNull());
    expect(ledger.called("POST", `/api/categories/${CLEANING}/archive`)).toHaveLength(1);
    await user.click(h.getByRole("checkbox", { name: "Show archived" }));
    await user.click(await h.findByRole("button", { name: "Unarchive Cleaning" }));
    expect(await h.findByRole("button", { name: "Archive Cleaning" })).toBeInTheDocument();
  });

  it("explains a Category a Schedule still uses can't be archived", async () => {
    const { user, ledger } = renderApp("/settings");
    ledger.overrides.push((c) => (c.path.endsWith("/archive") ? ledger.error(409, "category_in_use", "A Schedule uses Cleaning.") : undefined));
    const h = await section("Household");
    await user.click(await h.findByRole("button", { name: "Archive Cleaning" }));
    expect(await h.findByRole("alert")).toHaveTextContent("A Schedule uses Cleaning.");
  });
});

describe("Settings → Account", () => {
  it("signs out this device", async () => {
    const { user } = renderApp("/settings");
    const a = await section("Account");
    expect(await a.findByText(/Signed in as Avery/)).toBeInTheDocument();
    await user.click(a.getByRole("button", { name: "Sign out of this device" }));
    expect(await screen.findByText("Not signed in")).toBeInTheDocument();
  });

  it("lists devices and signs out another one", async () => {
    const { user, ledger } = renderApp("/settings");
    const a = await section("Account");
    const laptop = (await a.findByText("Laptop · Chrome on macOS")).closest("li")!;
    expect(within(laptop.parentElement!).getByText("This device")).toBeInTheDocument();
    await user.click(within(laptop).getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(a.queryByText("Laptop · Chrome on macOS")).toBeNull());
    expect(ledger.called("DELETE", "/api/account/devices/dev-2")).toHaveLength(1);
  });

  it("lists passkeys, saying which were added via recovery", async () => {
    renderApp("/settings");
    const a = await section("Account");
    expect(await a.findByText("Added by Blake via recovery")).toBeInTheDocument();
    expect(a.getByText("Phone")).toBeInTheDocument();
  });

  it("renames and removes a passkey", async () => {
    const { user, ledger } = renderApp("/settings");
    const a = await section("Account");
    const spare = (await a.findByText("Spare key")).closest("li")!;
    await user.click(within(spare).getByRole("button", { name: "Rename" }));
    const box = within(spare).getByLabelText("Passkey name");
    await user.clear(box);
    await user.type(box, "Backup");
    await user.click(within(spare).getByRole("button", { name: "Save" }));
    expect(await a.findByText("Backup")).toBeInTheDocument();
    expect(ledger.called("PATCH", "/api/account/passkeys/pk-2")[0]!.body).toEqual({ name: "Backup" });
    await user.click(within((await a.findByText("Backup")).closest("li")!).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(a.queryByText("Backup")).toBeNull());
  });

  it("creates an agent token, shows it once, and revokes it", async () => {
    const { user, ledger } = renderApp("/settings");
    const a = await section("Account");
    await user.type(await a.findByLabelText("Agent name"), "claude-chat");
    await user.click(a.getByRole("button", { name: "Create token" }));
    expect(await a.findByText("tok_secret_123")).toBeInTheDocument();
    expect(a.getByText(/only time/i)).toBeInTheDocument();
    expect(ledger.called("POST", "/api/account/agent-tokens")[0]!.body).toEqual({ name: "claude-chat" });
    await user.click(a.getByRole("button", { name: "Done" }));
    expect(a.queryByText("tok_secret_123")).toBeNull();
    await user.click(a.getByRole("button", { name: "Revoke claude-chat" }));
    expect(await a.findByText("Revoked")).toBeInTheDocument();
  });

  it("creates an Invite, shows its link, and cancels it", async () => {
    const { user, ledger } = renderApp("/settings");
    const a = await section("Account");
    await user.type(await a.findByLabelText("New Person’s name"), "Dana");
    await user.selectOptions(a.getByLabelText("Their Party"), HILLTOP);
    await user.click(a.getByRole("button", { name: "Create Invite" }));
    expect(await a.findByText("http://localhost/join#token=abc")).toBeInTheDocument();
    expect(ledger.called("POST", "/api/account/invites")[0]!.body).toEqual({ displayName: "Dana", partyId: HILLTOP });
    await user.click(await a.findByRole("button", { name: "Cancel Invite for Dana" }));
    await waitFor(() => expect(a.queryByRole("button", { name: "Cancel Invite for Dana" })).toBeNull());
  });

  it("issues a recovery link for another Person, never yourself", async () => {
    const { user, ledger } = renderApp("/settings");
    const a = await section("Account");
    const pick = await a.findByLabelText("Person to recover");
    expect(within(pick).queryByRole("option", { name: "Avery" })).toBeNull();
    await user.selectOptions(pick, BLAKE);
    await user.click(a.getByRole("button", { name: "Create recovery link" }));
    expect(await a.findByText("http://localhost/recover#token=xyz")).toBeInTheDocument();
    expect(ledger.called("POST", "/api/account/recovery-links")[0]!.body).toEqual({ personId: BLAKE });
  });
});

describe("Settings → Display: a failed save", () => {
  it("puts the old value back, on screen and on the page", async () => {
    const ledger = new FakeLedger();
    ledger.preferences = { textSize: 1, bold: false, highContrast: false };
    ledger.overrides.push((c) => (c.method === "PATCH" && c.path === "/api/me/preferences" ? ledger.error(500, "boom", "Could not save.") : undefined));
    const { user } = renderApp("/settings", ledger);
    const display = await section("Display");
    await waitFor(() => expect(display.getByRole("radio", { name: "Large" })).toBeChecked());
    // Hold the re-read so only the rollback can restore the old value.
    const held = gate();
    ledger.overrides.unshift((c) => (c.method === "GET" && c.path === "/api/me/preferences" ? held.promise.then(() => ledger.json(ledger.preferences)) : undefined));
    await user.click(display.getByRole("radio", { name: "Largest" }));
    await waitFor(() => expect(ledger.called("PATCH", "/api/me/preferences")).toHaveLength(1));
    await waitFor(() => expect(display.getByRole("radio", { name: "Large" })).toBeChecked());
    expect(document.documentElement.dataset.textSize).toBe("1");
    held.open();
  });
});

describe("Settings → Account: a refused write is shown", () => {
  const refuse = (ledger: FakeLedger, method: string, path: RegExp) =>
    ledger.overrides.push((c) => (c.method === method && path.test(c.path) ? ledger.error(500, "boom", "The server said no.") : undefined));

  it("on creating an agent token, and shows no token", async () => {
    const ledger = new FakeLedger();
    refuse(ledger, "POST", /agent-tokens/);
    const { user } = renderApp("/settings", ledger);
    const a = await section("Account");
    await user.type(await a.findByLabelText("Agent name"), "claude-chat");
    await user.click(a.getByRole("button", { name: "Create token" }));
    expect(await a.findByRole("alert")).toHaveTextContent("The server said no.");
    expect(a.queryByText(/only time/)).toBeNull();
  });

  it("on revoking an agent token", async () => {
    const ledger = new FakeLedger();
    ledger.agentTokens = [{ id: "t1", name: "claude-chat", createdAt: "2026-12-01T00:00:00Z", lastUsedAt: null, revokedAt: null }];
    refuse(ledger, "DELETE", /agent-tokens/);
    const { user } = renderApp("/settings", ledger);
    const a = await section("Account");
    await user.click(await a.findByRole("button", { name: "Revoke claude-chat" }));
    expect(await a.findByRole("alert")).toHaveTextContent("The server said no.");
  });

  it("on creating and cancelling an Invite", async () => {
    const ledger = new FakeLedger();
    ledger.invites = [{ id: "i1", displayName: "Dana", partyId: HILLTOP, expiresAt: "2026-12-19T00:00:00Z" }];
    refuse(ledger, "POST", /invites/);
    refuse(ledger, "DELETE", /invites/);
    const { user } = renderApp("/settings", ledger);
    const a = await section("Account");
    await user.click(await a.findByRole("button", { name: "Cancel Invite for Dana" }));
    expect(await a.findByRole("alert")).toHaveTextContent("The server said no.");
    await user.type(a.getByLabelText("New Person’s name"), "Eli");
    await user.click(a.getByRole("button", { name: "Create Invite" }));
    await waitFor(() => expect(ledger.called("POST", "/api/account/invites")).toHaveLength(1));
    expect(await a.findByRole("alert")).toHaveTextContent("The server said no.");
    expect(a.queryByText(/only time/)).toBeNull();
  });

  it("on creating and cancelling a recovery link", async () => {
    const ledger = new FakeLedger();
    ledger.recoveryLinks = [{ id: "r1", personId: BLAKE, displayName: "Blake", issuedBy: null, expiresAt: "2026-12-19T00:00:00Z" }];
    refuse(ledger, "POST", /recovery-links/);
    refuse(ledger, "DELETE", /recovery-links/);
    const { user } = renderApp("/settings", ledger);
    const a = await section("Account");
    await user.click(await a.findByRole("button", { name: "Cancel recovery link for Blake" }));
    expect(await a.findByRole("alert")).toHaveTextContent("The server said no.");
    await user.click(a.getByRole("button", { name: "Create recovery link" }));
    await waitFor(() => expect(ledger.called("POST", "/api/account/recovery-links")).toHaveLength(1));
    expect(await a.findByRole("alert")).toHaveTextContent("The server said no.");
  });

  it("on signing out another device, renaming and removing a passkey", async () => {
    const ledger = new FakeLedger();
    refuse(ledger, "DELETE", /devices|passkeys/);
    refuse(ledger, "PATCH", /passkeys/);
    const { user } = renderApp("/settings", ledger);
    const a = await section("Account");
    const laptop = (await a.findByText("Laptop · Chrome on macOS")).closest("li")!;
    await user.click(within(laptop).getByRole("button", { name: "Sign out" }));
    expect(await a.findByRole("alert")).toHaveTextContent("The server said no.");
    const spare = (await a.findByText("Spare key")).closest("li")!;
    await user.click(within(spare).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(ledger.called("DELETE", "/api/account/passkeys/pk-2")).toHaveLength(1));
    await user.click(within(spare).getByRole("button", { name: "Rename" }));
    await user.click(within(spare).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(ledger.called("PATCH", "/api/account/passkeys/pk-2")).toHaveLength(1));
    expect(await a.findAllByRole("alert")).not.toHaveLength(0);
  });

  it("on signing out this device, staying signed in", async () => {
    const ledger = new FakeLedger();
    ledger.overrides.push((c) => (c.path === "/api/auth/logout" ? ledger.error(500, "boom", "The server said no.") : undefined));
    const { user } = renderApp("/settings", ledger);
    const a = await section("Account");
    await user.click(await a.findByRole("button", { name: "Sign out of this device" }));
    expect(await a.findByRole("alert")).toHaveTextContent("The server said no.");
    expect(screen.getByRole("navigation", { name: "Tabs" })).toBeInTheDocument();
  });

  it("never keeps a shown-once token: Done removes it for good", async () => {
    const { user } = renderApp("/settings");
    const a = await section("Account");
    await user.type(await a.findByLabelText("Agent name"), "claude-chat");
    await user.click(a.getByRole("button", { name: "Create token" }));
    await a.findByText("tok_secret_123");
    await user.click(a.getByRole("button", { name: "Done" }));
    expect(a.queryByText("tok_secret_123")).toBeNull();
    // Another write (a revoke refreshes the lists) must not bring it back.
    await user.click(await a.findByRole("button", { name: "Revoke claude-chat" }));
    await a.findByText("Revoked");
    expect(a.queryByText("tok_secret_123")).toBeNull();
  });
});

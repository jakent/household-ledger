import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeLedger } from "./fakeApi";
import { renderApp } from "./render";

const startAuthentication = vi.fn(async () => ({ id: "cred-1" }));
const startRegistration = vi.fn(async () => ({ id: "cred-2" }));
vi.mock("@simplewebauthn/browser", () => ({ startAuthentication: (...a: unknown[]) => (startAuthentication as (...x: unknown[]) => unknown)(...a), startRegistration: (...a: unknown[]) => (startRegistration as (...x: unknown[]) => unknown)(...a) }));

beforeEach(() => {
  startAuthentication.mockClear();
  startRegistration.mockClear();
  history.replaceState(null, "", "/");
});

function signedOut() {
  const ledger = new FakeLedger();
  ledger.signedIn = false;
  ledger.overrides.push((c) => {
    if (c.path === "/api/auth/login/options" || c.path === "/api/auth/register/options") return new Response(JSON.stringify({ challenge: "x" }), { status: 200 });
    if (c.path === "/api/auth/login/verify" || c.path === "/api/auth/register/verify") { ledger.signedIn = true; return new Response(JSON.stringify({ ok: true }), { status: 200 }); }
    return undefined;
  });
  return ledger;
}

describe("signed out", () => {
  it("signs in with a passkey and lands in the app", async () => {
    const ledger = signedOut();
    const { user } = renderApp("/", ledger);
    await user.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("navigation", { name: "Tabs" })).toBeInTheDocument();
    expect(startAuthentication).toHaveBeenCalledOnce();
    expect(ledger.called("POST", "/api/auth/login/verify")[0]!.body).toEqual({ response: { id: "cred-1" } });
  });

  it("joins by an Invite link, removing the token from the address bar", async () => {
    history.replaceState(null, "", "/join#token=abc123");
    const ledger = signedOut();
    const { user } = renderApp("/join", ledger);
    expect(await screen.findByRole("heading", { name: "Join the Household" })).toBeInTheDocument();
    expect(location.hash).toBe("");
    await user.click(screen.getByRole("button", { name: "Join" }));
    await waitFor(() => expect(screen.getByRole("navigation", { name: "Tabs" })).toBeInTheDocument());
    expect(ledger.called("POST", "/api/auth/register/options")[0]!.body).toEqual({ intent: "invite", token: "abc123" });
  });

  it("recovers by a recovery link", async () => {
    history.replaceState(null, "", "/recover#token=zzz");
    const ledger = signedOut();
    const { user } = renderApp("/recover", ledger);
    expect(await screen.findByRole("heading", { name: "Get back in" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Recover" }));
    await waitFor(() => expect(ledger.called("POST", "/api/auth/register/options")[0]!.body).toEqual({ intent: "recovery", token: "zzz" }));
  });

  it("registers the first Person: the Party names appear only after Continue sends the setup token", async () => {
    const ledger = signedOut();
    ledger.overrides.unshift((c) => {
      if (c.path !== "/api/auth/status") return undefined;
      const token = c.headers?.["x-setup-token"];
      return new Response(JSON.stringify(token === "right" ? { needsSetup: true, parties: [{ id: "p1", name: "Riverside" }] } : { needsSetup: true }), { status: 200 });
    });
    const { user } = renderApp("/", ledger);
    await user.type(await screen.findByLabelText("Setup token"), "right");
    expect(screen.queryByLabelText("Party")).toBeNull();
    // Typing sends nothing: only Continue sends the token.
    expect(ledger.called("GET", "/api/auth/status").map((c) => c.headers?.["x-setup-token"])).toEqual([undefined]);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByLabelText("Your name");
    expect(ledger.called("GET", "/api/auth/status").map((c) => c.headers?.["x-setup-token"])).toEqual([undefined, "right"]);
    await user.type(await screen.findByLabelText("Your name"), "Avery");
    await user.click(screen.getByRole("button", { name: "Register" }));
    await waitFor(() => expect(ledger.called("POST", "/api/auth/register/options")[0]!.body).toMatchObject({ intent: "setup", setupToken: "right", displayName: "Avery", partyId: "p1" }));
  });

  it("shows a refusal", async () => {
    const ledger = signedOut();
    ledger.overrides.unshift((c) => (c.path === "/api/auth/login/options" ? ledger.error(401, "unauthenticated", "No passkey found.") : undefined));
    const { user } = renderApp("/", ledger);
    await user.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No passkey found.");
  });
});

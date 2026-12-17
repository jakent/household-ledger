import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FakeLedger } from "./fakeApi";
import { renderApp } from "./render";

describe("the app shell", () => {
  it("shows the five tabs, Schedules as a placeholder for now", async () => {
    const { user } = renderApp("/");
    const nav = await screen.findByRole("navigation", { name: "Tabs" });
    for (const name of ["Home", "Activity", "Schedules", "Add", "Settings"]) expect(within(nav).getByRole("link", { name: new RegExp(name) })).toBeInTheDocument();
    await user.click(within(nav).getByRole("link", { name: /Schedules/ }));
    expect(await screen.findByText(/coming soon/i)).toBeInTheDocument();
  });

  it("badges Home with the Drafts and open Flags to look at", async () => {
    const ledger = new FakeLedger();
    ledger.balance = { pairs: [], draftCount: 2, openFlagCount: 1 };
    renderApp("/activity", ledger);
    const home = await screen.findByRole("link", { name: "Home, 3 to look at" });
    expect(await within(home).findByText("3")).toBeInTheDocument();
  });

  it("shows no badge when there is nothing to look at", async () => {
    renderApp("/");
    const home = await screen.findByRole("link", { name: /Home/ });
    expect(within(home).queryByText("0")).toBeNull();
  });

  it("shows the sign-in page, not the tabs, when nobody is signed in", async () => {
    const ledger = new FakeLedger();
    ledger.signedIn = false;
    renderApp("/", ledger);
    expect(await screen.findByText("Not signed in")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Tabs" })).toBeNull();
  });
});


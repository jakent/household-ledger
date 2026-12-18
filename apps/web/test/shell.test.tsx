import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FakeLedger } from "./fakeApi";
import { renderApp } from "./render";

describe("the app shell", () => {
  it("shows the five tabs, and Schedules opens its list", async () => {
    const { user } = renderApp("/");
    const nav = await screen.findByRole("navigation", { name: "Tabs" });
    for (const name of ["Home", "Activity", "Schedules", "Add", "Settings"]) expect(within(nav).getByRole("link", { name: new RegExp(name) })).toBeInTheDocument();
    await user.click(within(nav).getByRole("link", { name: /Schedules/ }));
    expect(await screen.findByText("No Schedules yet.")).toBeInTheDocument();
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

  it("draws every tab icon the same way: a line drawing in the tab's colour, never a text symbol the phone may draw as an emoji", async () => {
    renderApp("/");
    const nav = await screen.findByRole("navigation", { name: "Tabs" });
    const icons = nav.querySelectorAll(".tab-icon");
    expect(icons).toHaveLength(5);
    for (const icon of icons) {
      expect(icon.textContent).toBe("");
      const svg = icon.querySelector("svg")!;
      expect(svg).toHaveAttribute("viewBox", "0 0 24 24");
      expect(svg).toHaveAttribute("fill", "none");
      expect(svg).toHaveAttribute("stroke", "currentColor");
      expect(svg).toHaveAttribute("stroke-width", "2");
    }
  });

  it("shows the sign-in page, not the tabs, when nobody is signed in", async () => {
    const ledger = new FakeLedger();
    ledger.signedIn = false;
    renderApp("/", ledger);
    expect(await screen.findByText("Not signed in")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Tabs" })).toBeNull();
  });
});


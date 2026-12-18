import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeLedger } from "./fakeApi";
import { renderApp } from "./render";

/** The app as opened from the home screen, or in a browser tab (which has its own pull to refresh). */
function openedFrom(where: "home screen" | "browser") {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: where === "home screen" && query === "(display-mode: standalone)", media: query, addEventListener() {}, removeEventListener() {} }));
}

const pull = (from: number, to: number) => {
  fireEvent.touchStart(document.body, { touches: [{ clientX: 100, clientY: from }] });
  fireEvent.touchMove(document.body, { touches: [{ clientX: 100, clientY: (from + to) / 2 }] });
  fireEvent.touchMove(document.body, { touches: [{ clientX: 100, clientY: to }] });
  fireEvent.touchEnd(document.body, { touches: [] });
};

async function onHome(where: "home screen" | "browser") {
  openedFrom(where);
  const ledger = new FakeLedger();
  renderApp("/", ledger);
  await screen.findByText("All square");
  return { ledger, balanceReads: () => ledger.called("GET", "/api/balance").length };
}

afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
});

describe("pull to refresh, in the app opened from the home screen", () => {
  it("pulling down from the top shows the spinner and reads everything on the page again", async () => {
    const { ledger, balanceReads } = await onHome("home screen");
    const before = balanceReads();
    ledger.balance = { pairs: [], draftCount: 2, openFlagCount: 0 };
    pull(20, 300);
    expect(await screen.findByRole("status", { name: "Refreshing" })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Home, 2 to look at" })).toBeInTheDocument();
    expect(balanceReads()).toBeGreaterThan(before);
    await vi.waitFor(() => expect(screen.queryByRole("status", { name: "Refreshing" })).toBeNull());
  });

  it("a short pull lets go without refreshing", async () => {
    const { balanceReads } = await onHome("home screen");
    const before = balanceReads();
    pull(20, 60);
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.queryByRole("status", { name: "Refreshing" })).toBeNull();
    expect(balanceReads()).toBe(before);
  });

  it("does nothing when the page is scrolled down: the finger is scrolling up the page", async () => {
    const { balanceReads } = await onHome("home screen");
    const before = balanceReads();
    Object.defineProperty(window, "scrollY", { value: 400, configurable: true });
    pull(20, 300);
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.queryByRole("status", { name: "Refreshing" })).toBeNull();
    expect(balanceReads()).toBe(before);
  });

  it("is left to the browser in a browser tab, which reloads the page itself", async () => {
    const { balanceReads } = await onHome("browser");
    const before = balanceReads();
    pull(20, 300);
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.queryByRole("status", { name: "Refreshing" })).toBeNull();
    expect(balanceReads()).toBe(before);
  });
});

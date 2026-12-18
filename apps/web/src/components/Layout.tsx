import type { ReactNode } from "react";
import { useBalance } from "../api/hooks";
import { useApplyDisplay } from "../lib/display";
import { PullToRefresh } from "./PullToRefresh";
import { TabBar } from "./TabBar";

/** The signed-in frame: page content over the tab bar, with the Person's Display settings applied. */
export function Layout({ children }: { children: ReactNode }) {
  useApplyDisplay();
  const balance = useBalance().data;
  return (
    <div className="app">
      <PullToRefresh />
      <main className="page">{children}</main>
      <TabBar needsALook={(balance?.draftCount ?? 0) + (balance?.openFlagCount ?? 0)} />
    </div>
  );
}

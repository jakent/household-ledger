import type { ReactNode } from "react";

/** A row of buttons that wraps rather than clips at large text sizes. */
export function ActionBar({ children }: { children: ReactNode }) {
  return <div className="actions">{children}</div>;
}

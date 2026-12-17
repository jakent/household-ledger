import { Link } from "@tanstack/react-router";

const TABS = [
  { to: "/", label: "Home", icon: "⌂", exact: true },
  { to: "/activity", label: "Activity", icon: "☰" },
  { to: "/schedules", label: "Schedules", icon: "↻" },
  { to: "/add", label: "Add", icon: "＋" },
  { to: "/settings", label: "Settings", icon: "⚙" },
] as const;

/** The five tabs; Home carries the count of Drafts and open Flags to look at, beside its label. */
export function TabBar({ needsALook }: { needsALook: number }) {
  return (
    <nav className="tabs" aria-label="Tabs">
      {TABS.map((t) => {
        const count = t.label === "Home" ? needsALook : 0;
        return (
          <Link key={t.to} to={t.to} className="tab" activeProps={{ className: "tab on" }} activeOptions={{ exact: "exact" in t }} {...(count > 0 ? { "aria-label": `${t.label}, ${count} to look at` } : {})}>
            <span className="tab-icon" aria-hidden="true">{t.icon}</span>
            <span className="tab-text">
              <span className="tab-label">{t.label}</span>
              {count > 0 && <span className="badge" aria-hidden="true">{count}</span>}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

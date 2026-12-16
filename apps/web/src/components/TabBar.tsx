import { Link } from "@tanstack/react-router";

const TABS = [
  { to: "/", label: "Home", icon: "⌂", exact: true },
  { to: "/activity", label: "Activity", icon: "☰" },
  { to: "/schedules", label: "Schedules", icon: "↻" },
  { to: "/add", label: "Add", icon: "＋" },
  { to: "/settings", label: "Settings", icon: "⚙" },
] as const;

/** The five tabs; Home carries the count of Drafts and open Flags to look at. */
export function TabBar({ needsALook }: { needsALook: number }) {
  return (
    <nav className="tabs" aria-label="Tabs">
      {TABS.map((t) => (
        <Link key={t.to} to={t.to} className="tab" activeProps={{ className: "tab on" }} activeOptions={{ exact: "exact" in t }}>
          <span className="tab-icon" aria-hidden="true">{t.icon}</span>
          <span className="tab-label">{t.label}</span>
          {t.label === "Home" && needsALook > 0 && <span className="badge">{needsALook}</span>}
        </Link>
      ))}
    </nav>
  );
}

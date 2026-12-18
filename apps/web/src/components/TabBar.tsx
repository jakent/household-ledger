import { Link } from "@tanstack/react-router";
import { ActivityIcon, AddIcon, HomeIcon, SchedulesIcon, SettingsIcon } from "./TabIcons";

const TABS = [
  { to: "/", label: "Home", Icon: HomeIcon, exact: true },
  { to: "/activity", label: "Activity", Icon: ActivityIcon },
  { to: "/schedules", label: "Schedules", Icon: SchedulesIcon },
  { to: "/add", label: "Add", Icon: AddIcon },
  { to: "/settings", label: "Settings", Icon: SettingsIcon },
] as const;

/** The five tabs; Home carries the count of Drafts and open Flags to look at, beside its label. */
export function TabBar({ needsALook }: { needsALook: number }) {
  return (
    <nav className="tabs" aria-label="Tabs">
      {TABS.map((t) => {
        const count = t.label === "Home" ? needsALook : 0;
        return (
          <Link key={t.to} to={t.to} className="tab" activeProps={{ className: "tab on" }} activeOptions={{ exact: "exact" in t }} {...(count > 0 ? { "aria-label": `${t.label}, ${count} to look at` } : {})}>
            <span className="tab-icon" aria-hidden="true"><t.Icon /></span>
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
